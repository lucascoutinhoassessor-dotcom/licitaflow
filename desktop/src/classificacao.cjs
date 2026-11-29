// Classificação de cada item: os melhores lances (posição, origem, valor e hora).
// Duas fontes: a lista que o próprio portal manda para a sala (quando reconhecida) e, se ela não vier, os lances
// que o programa viu durante a disputa (cada novo melhor lance e cada lance seu).
'use strict'

const MAX = 200
const chaveDe = (chave, item) => `${chave ?? '?'}|${item}`

/** Guarda um lance visto. origem: 'voce' | 'concorrente' | rótulo do portal. */
function registrarLance(ctx, chave, item, { valor, quando, origem }) {
  if (!(valor > 0) || !item) return
  if (!ctx.lances) ctx.lances = new Map()
  const k = chaveDe(chave, item)
  const lista = ctx.lances.get(k) ?? []
  const quandoIso = new Date(quando ?? Date.now()).toISOString()
  // O mesmo valor da mesma origem não se repete (a sala manda o estado várias vezes).
  if (lista.some((l) => Math.abs(l.valor - valor) < 1e-9 && l.origem === origem)) return
  lista.push({ valor, quando: quandoIso, origem })
  if (lista.length > MAX) lista.splice(0, lista.length - MAX)
  ctx.lances.set(k, lista)
}

/** Guarda a classificação mandada pelo portal (substitui a anterior do item). */
function registrarRanking(ctx, chave, item, linhas) {
  if (!item || !Array.isArray(linhas) || !linhas.length) return
  if (!ctx.ranking) ctx.ranking = new Map()
  ctx.ranking.set(chaveDe(chave, item), { linhas: linhas.slice(0, 100), em: new Date().toISOString() })
}

const rotulo = (origem) => (origem === 'voce' ? 'Você' : origem === 'concorrente' ? 'Concorrente' : String(origem ?? 'Concorrente'))

/**
 * Classificação de um item. maiorDesconto inverte a ordem (critério de maior desconto/maior oferta).
 * Devolve { fonte: 'portal' | 'acompanhamento' | 'vazio', linhas: [{ posicao, origem, valor, quando, meu }] }.
 */
function classificacao(ctx, chave, item, { maiorDesconto = false } = {}) {
  const ord = (a, b) => (maiorDesconto ? b.valor - a.valor : a.valor - b.valor) || String(a.quando).localeCompare(String(b.quando))
  const portal = ctx.ranking?.get(chaveDe(chave, item))
  if (portal?.linhas?.length) {
    const linhas = [...portal.linhas].sort((a, b) => (a.posicao && b.posicao ? a.posicao - b.posicao : ord(a, b)))
      .map((l, i) => ({ posicao: l.posicao ?? i + 1, origem: l.meu ? 'Você' : rotulo(l.origem), valor: l.valor, quando: l.quando ?? null, meu: !!l.meu }))
    return { fonte: 'portal', linhas, atualizadoEm: portal.em }
  }
  const vistos = ctx.lances?.get(chaveDe(chave, item)) ?? []
  if (!vistos.length) return { fonte: 'vazio', linhas: [] }
  // Quem é identificado (você ou um concorrente com nome) aparece uma vez, com o melhor lance; lances de
  // concorrentes sem identificação ficam todos, porque podem ser de empresas diferentes.
  const melhorPorOrigem = new Map()
  const soltos = []
  for (const l of [...vistos].sort(ord)) {
    if (l.origem === 'concorrente') soltos.push(l)
    else if (!melhorPorOrigem.has(l.origem)) melhorPorOrigem.set(l.origem, l)
  }
  const linhas = [...melhorPorOrigem.values(), ...soltos].sort(ord).slice(0, 50)
    .map((l, i) => ({ posicao: i + 1, origem: rotulo(l.origem), valor: l.valor, quando: l.quando, meu: l.origem === 'voce' }))
  return { fonte: 'acompanhamento', linhas }
}

module.exports = { registrarLance, registrarRanking, classificacao }
