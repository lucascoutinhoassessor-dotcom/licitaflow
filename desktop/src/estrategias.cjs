// Estratégia de cada item (lance mínimo, desconto, opções) e o modo simulação, guardados no computador
// do cliente (userData/estrategias.json). Ficam aqui porque o lance sai daqui: sem depender da internet
// com o LicitaForce no meio da disputa.
const fs = require('node:fs')
const path = require('node:path')
const { PADRAO } = require('./motor.cjs')

function numeroOuNulo(v, max = 1e12) {
  if (v === '' || v == null) return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 && n < max ? n : null
}

/** Valida o que veio da tela: só os campos conhecidos, com tipos certos. */
function limparEstrategia(p = {}) {
  const s = {}
  if ('ligado' in p) s.ligado = p.ligado === true
  if ('minimo' in p) s.minimo = numeroOuNulo(p.minimo)
  if ('desconto' in p) s.desconto = numeroOuNulo(p.desconto, 1e9)
  if ('tipoDesconto' in p) s.tipoDesconto = p.tipoDesconto === 'percentual' ? 'percentual' : 'valor'
  if ('casas4' in p) s.casas4 = p.casas4 === true
  if ('soNoFim' in p) s.soNoFim = p.soNoFim === true
  // Reação e intervalo entre lances são do master (ajuste fino por conta): a tela do cliente não muda mais.
  if ('faltandoMs' in p) s.faltandoMs = milissegundos(p.faltandoMs)
  return s
}

/** Ajuste fino definido pelo master (pav_meus_ajustes). */
function limparAjuste(a = {}) {
  return { reacaoMs: milissegundos(a.reacao_ms ?? a.reacaoMs), intervaloMs: milissegundos(a.intervalo_ms ?? a.intervaloMs) }
}

/** Tempo em milissegundos digitado na tela: inteiro de 0 a 10 minutos (vazio = 0, desligado). */
function milissegundos(v) {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\./g, '').replace(',', '.').trim() || 0)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 600_000) : 0
}

function criarEstrategias(pasta) {
  const arq = path.join(pasta, 'estrategias.json')
  let dados = { simulacao: true, itens: {} }
  try { dados = { ...dados, ...JSON.parse(fs.readFileSync(arq, 'utf8')) } } catch { /* primeira vez */ }
  const salvar = () => { try { fs.mkdirSync(pasta, { recursive: true }); fs.writeFileSync(arq, JSON.stringify(dados, null, 1)) } catch { /* sem disco */ } }
  const chave = (portal, compra, item) => `${portal}:${compra}:${item}`
  let conta = null
  const ajusteAtual = () => dados.ajustesPorConta?.[conta ?? '_sem_conta']
  return {
    get conta() { return conta },
    get temAjuste() { return !!ajusteAtual() },
    definirConta(id) {
      if (conta === id) return
      for (const item of Object.values(dados.itens)) item.ligado = false
      dados.itensPorConta ??= {}
      if (conta) dados.itensPorConta[conta] = dados.itens
      conta = id || null
      dados.itens = dados.itensPorConta[conta] ?? {}
      if (conta) dados.itensPorConta[conta] = dados.itens
      for (const item of Object.values(dados.itens)) item.ligado = false
      dados.simulacao = true
      salvar()
    },
    get simulacao() { return dados.simulacao !== false },
    definirSimulacao(v) { dados.simulacao = v !== false; salvar() },
    /** Esconder a janela do portal depois do login (padrão: sim). */
    get ocultarPortal() { return dados.ocultarPortal !== false },
    definirOcultarPortal(v) { dados.ocultarPortal = v !== false; salvar() },
    /** Ajuste fino do master; a última cópia fica no disco para disputar mesmo sem internet. */
    get ajuste() { return limparAjuste(ajusteAtual()) },
    /** Grava o ajuste recebido. Devolve true se mudou. */
    definirAjuste(a) {
      const novo = limparAjuste(a), atual = limparAjuste(ajusteAtual())
      if (ajusteAtual() && novo.reacaoMs === atual.reacaoMs && novo.intervaloMs === atual.intervaloMs) return false
      dados.ajustesPorConta ??= {}
      dados.ajustesPorConta[conta ?? '_sem_conta'] = novo
      salvar()
      return true
    },
    de(portal, compra, item) { return { ...PADRAO, ...(dados.itens[chave(portal, compra, item)] ?? {}), ...limparAjuste(ajusteAtual()) } },
    mudar(portal, compra, item, parcial) {
      const k = chave(portal, compra, item)
      dados.itens[k] = { ...(dados.itens[k] ?? {}), ...limparEstrategia(parcial) }
      salvar()
      return { ...PADRAO, ...dados.itens[k], ...limparAjuste(ajusteAtual()) }
    },
    /** Botão "Parar tudo": desliga todos os itens na hora. */
    pararTudo() { for (const k of Object.keys(dados.itens)) dados.itens[k].ligado = false; salvar() },
    ligados() { return Object.entries(dados.itens).filter(([, v]) => v.ligado).map(([k]) => k) },
  }
}

module.exports = { criarEstrategias, limparEstrategia, limparAjuste }
