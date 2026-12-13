import type { ItemCompra } from '@/lib/filtrosOportunidades'

type ItemVinculado = Pick<ItemCompra, 'numeroItem' | 'numeroPortal'>

/** Não usa o número PNCP como se fosse o número do item no portal. */
export function fonteOficialDoItem(
  idCompra: string | null | undefined,
  item: ItemVinculado,
  itens: ItemVinculado[],
  autorizado: boolean,
): string | null {
  if (!autorizado || !idCompra || !/^\d{17}$/.test(idCompra)) return null
  const numero = item.numeroPortal
  if (typeof numero !== 'number' || !Number.isSafeInteger(numero) || numero < 1) return null
  const vinculos = itens.filter(i => i.numeroPortal === numero)
  if (vinculos.length !== 1 || vinculos[0].numeroItem !== item.numeroItem) return null
  return `https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra/item/${numero}?compra=${idCompra}`
}
