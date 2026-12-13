import type { CompraPreco } from './precos'
import { rotaPorControle } from './analiseEmpresa'

/** A fonte de preços publica a descrição do item e, quando disponível, a família PDM. */
export function nomeCurtoPreco(c: Pick<CompraPreco, 'descricao' | 'nomePdm'>) {
  const limpar = (s: string | null | undefined) => s?.trim().replace(/\s+/g, ' ') ?? ''
  const descricao = limpar(c.descricao)
  const pdm = limpar(c.nomePdm)
  const nome = descricao && descricao.length <= 72 ? descricao : pdm || descricao.split(/[:,;]|\s[—–]\s/, 1)[0]
  if (!nome) return 'Nome não informado'
  return nome.length > 72 ? (nome.slice(0, 72).replace(/\s+\S*$/, '').trim() || nome.slice(0, 72)) + '…' : nome
}

/** Só aceita controle de compra; atas e contratos possuem outro tipo de controle. */
export function rotaEditalHistorico(controle: string | null | undefined) {
  return controle && /^\d{14}-1-\d{1,6}\/\d{4}$/.test(controle) && Number(controle.split('-')[2].split('/')[0]) > 0 ? rotaPorControle(controle) : null
}

export function rotaCompraCompleta(c: Pick<CompraPreco, 'idCompra' | 'numeroItem'>) {
  if (!/^\d{15,20}$/.test(c.idCompra)) return null
  return `/app/compras/${c.idCompra}${Number.isSafeInteger(c.numeroItem) && (c.numeroItem ?? 0) > 0 ? `?itemPortal=${c.numeroItem}` : ''}`
}
