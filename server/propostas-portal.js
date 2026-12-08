import { createHash } from 'node:crypto'
// Propostas capturadas pelo botão favorito no Compras.gov.br ficam em atas_enviadas, numa linha por compra
// com este hash fixo (a coluna pede 64 hex). Usado pelas atas (gravação) e pelo histórico de preços (leitura).
export const HASH_PORTAL = createHash('sha256').update('compras.gov.br/propostas').digest('hex')

/** Propostas do portal e de atas guardadas, agrupadas por compra e em ordem de preferência. */
export async function propostasGuardadas(base, apikey, token, idsCompra) {
  const ids = [...new Set(idsCompra.filter((id) => /^\d{15,20}$/.test(id)))].slice(0, 400)
  if (!ids.length) return {}
  const consultar = async (operador) => {
    try {
      const r = await fetch(`${base}/rest/v1/atas_enviadas?hash=${operador}.${HASH_PORTAL}&id_compra=in.(${ids.join(',')})&select=id_compra,itens:resultado->itens&order=created_at.desc`, { headers: { apikey, Authorization: token }, signal: AbortSignal.timeout(10000) })
      const registros = r.ok ? await r.json() : []
      return Array.isArray(registros) ? registros : []
    } catch { return [] }
  }
  const fontes = await Promise.all([consultar('eq'), consultar('neq')])
  const porCompra = {}
  for (const registros of fontes) for (const { id_compra, itens } of registros) {
    if (!Array.isArray(itens) || !itens.length) continue
    ;(porCompra[id_compra] ??= []).push(...itens)
  }
  return porCompra
}

/** Junta a cada compra do histórico as propostas do mesmo item (todas as colocações, com marca e situação). */
export function comPropostas(compras, guardadas) {
  return compras.map((c) => {
    const porEmpresa = new Map()
    for (const item of guardadas[c.idCompra] ?? []) {
      if (item?.tipo !== 'item' || item.numero !== c.numeroItem || !Array.isArray(item.empresas)) continue
      for (const e of item.empresas) {
        if (!e?.cnpj) continue
        const anterior = porEmpresa.get(e.cnpj)
        const situacao = e.adjudicada ? 'vencedora' : e.situacao
        porEmpresa.set(e.cnpj, {
          cnpj: e.cnpj, colocacao: anterior?.colocacao ?? e.colocacao ?? null, fornecedor: anterior?.fornecedor ?? e.nome,
          marca: anterior?.marca ?? e.marca ?? null, modelo: anterior?.modelo ?? e.modelo ?? null, quantidade: anterior?.quantidade ?? e.quantidade ?? null,
          preco: anterior?.preco ?? e.valor, precoInicial: anterior?.precoInicial ?? e.valorInicial ?? null, situacao: anterior?.situacao ?? situacao,
          motivo: anterior && anterior.situacao !== situacao ? anterior.motivo : anterior?.motivo ?? e.motivo,
        })
      }
    }
    if (!porEmpresa.size) return c
    const propostas = [...porEmpresa.values()].sort((a, b) => (a.colocacao ?? Infinity) - (b.colocacao ?? Infinity) || (a.preco ?? Infinity) - (b.preco ?? Infinity) || a.cnpj.localeCompare(b.cnpj))
    return { ...c, propostas }
  })
}
