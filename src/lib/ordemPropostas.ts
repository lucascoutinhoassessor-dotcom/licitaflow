import type { Concorrente } from '@/lib/concorrentesItem'

/** Um homologado ou orçamento do órgão não substitui preço de proposta. */
export function precoOfertado(concorrente: Pick<Concorrente, 'valorOfertado'>): number | null {
  const valor = concorrente.valorOfertado
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 ? valor : null
}

/** Ordena visualmente sem preencher posições ou modificar a lista original. */
export function ordenarPorPrecoOfertado<T extends Pick<Concorrente, 'valorOfertado'>>(lista: T[]): T[] {
  return lista.map((proposta, i) => ({ proposta, i, preco: precoOfertado(proposta) })).sort((a, b) => {
    if (a.preco === null) return b.preco === null ? a.i - b.i : 1
    if (b.preco === null) return -1
    return a.preco - b.preco || a.i - b.i
  }).map(({ proposta }) => proposta)
}
