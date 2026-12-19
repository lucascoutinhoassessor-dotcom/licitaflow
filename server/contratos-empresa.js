// Contratos de uma empresa publicados no PNCP, pela busca pública do portal (a mesma de pncp.gov.br/app/contratos).
// Complementa a base de resultados do Compras.gov, que não traz as homologações de muitas prefeituras e estados
// que usam outras plataformas de pregão. Nada é guardado no banco.

import { fetchPncpResiliente } from './pncpHost.js'
const BUSCA = 'https://pncp.gov.br/api/search/'
const POR_PAGINA = 100
const MAX_PAGINAS = 5
const LISTA = 30

const digitos = (v) => String(v ?? '').replace(/\D/g, '')
const dataDo = (c) => String(c.data_assinatura || c.data_publicacao_pncp || '').slice(0, 10)
const numero = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** Só contratos deste CNPJ (a busca é por texto), não cancelados, assinados no período; um por número de controle. */
export function contratosDoPeriodo(itens, cnpj, de, ate) {
  const vistos = new Map()
  for (const c of itens ?? []) {
    if (!c || digitos(c.fornecedor_ni) !== cnpj || c.cancelado === true) continue
    const data = dataDo(c)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || data < de || data > ate) continue
    const controle = String(c.numero_controle_pncp ?? c.id ?? '')
    if (!controle || vistos.has(controle)) continue
    vistos.set(controle, c)
  }
  return [...vistos.values()].sort((a, b) => dataDo(b).localeCompare(dataDo(a)))
}

export function resumirContratosPncp(contratos) {
  const somar = (m, chave, extra, valor) => {
    const atual = m.get(chave) ?? { ...extra, contratos: 0, valor: 0 }
    atual.contratos++
    atual.valor += valor ?? 0
    m.set(chave, atual)
  }
  const porUf = new Map(), porOrgao = new Map(), porMes = new Map()
  let valor = 0, semValor = 0
  for (const c of contratos) {
    const v = numero(c.valor_global)
    if (v === null) semValor++
    else valor += v
    if (c.uf) somar(porUf, c.uf, { uf: c.uf }, v)
    somar(porOrgao, digitos(c.orgao_cnpj) || c.orgao_nome, { nome: c.orgao_nome ?? null, uf: c.uf ?? null }, v)
    somar(porMes, dataDo(c).slice(0, 7), { mes: dataDo(c).slice(0, 7) }, v)
  }
  const ordenar = (m) => [...m.values()].sort((a, b) => b.valor - a.valor || b.contratos - a.contratos)
  return {
    contratos: contratos.length, valor, semValor,
    porUf: ordenar(porUf),
    orgaos: ordenar(porOrgao).slice(0, 8),
    porMes: [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes)),
    lista: contratos.slice(0, LISTA).map((c) => ({
      controle: String(c.numero_controle_pncp ?? ''),
      titulo: String(c.title ?? '').slice(0, 120),
      objeto: String(c.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 240),
      orgao: c.orgao_nome ?? null, municipio: c.municipio_nome ?? null, uf: c.uf ?? null,
      modalidade: c.modalidade_licitacao_nome ?? null, data: dataDo(c), valor: numero(c.valor_global),
      url: /^\/contratos\/\d{14}\/\d{4}\/\d+$/.test(c.item_url ?? '') ? `https://pncp.gov.br/app${c.item_url}` : null,
    })),
  }
}

/** Lê as páginas da busca (mais recentes primeiro) até sair do período, acabar ou chegar ao limite. */
export async function contratosEmpresaPncp(cnpj, de, ate, { fetcher = fetchPncpResiliente, prazo = Date.now() + 20_000 } = {}) {
  const itens = []
  let incompleto = false
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    if (Date.now() > prazo) { incompleto = true; break }
    const url = `${BUSCA}?tipos_documento=contrato&q=${cnpj}&pagina=${pagina}&tam_pagina=${POR_PAGINA}&ordenacao=-data`
    // A busca do PNCP às vezes fecha a conexão sem responder: novas tentativas curtas costumam passar.
    let r = null
    for (let tentativa = 0; tentativa < 4 && !r?.ok && Date.now() < prazo; tentativa++) {
      if (tentativa) await new Promise((ok) => setTimeout(ok, 300 * tentativa))
      r = await fetcher(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(Math.max(3000, Math.min(15_000, prazo - Date.now()))) }).catch(() => null)
    }
    if (!r?.ok) {
      if (pagina === 1) throw Object.assign(new Error('O PNCP não respondeu à busca de contratos. Tente novamente em instantes.'), { status: 502 })
      incompleto = true
      break
    }
    const corpo = await r.json().catch(() => null)
    const lista = Array.isArray(corpo?.items) ? corpo.items : null
    if (!lista) { if (pagina === 1) throw Object.assign(new Error('A busca de contratos do PNCP respondeu num formato inesperado.'), { status: 502 }); incompleto = true; break }
    itens.push(...lista)
    const total = Number(corpo.total) || 0
    // A busca ordena pela data mais recente: quando a página inteira já é anterior ao período, para.
    const maisRecente = lista.map(dataDo).filter(Boolean).sort().at(-1)
    if (lista.length < POR_PAGINA || pagina * POR_PAGINA >= total || (maisRecente && maisRecente < de)) break
    if (pagina === MAX_PAGINAS) incompleto = true
  }
  return { ...resumirContratosPncp(contratosDoPeriodo(itens, cnpj, de, ate)), incompleto }
}
