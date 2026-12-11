import { textoPedido, usePedidoPropostasApp } from '@/lib/pedidoPropostas'

/**
 * Ao abrir a compra, pede ao app Pregão ao Vivo da empresa (se houver um computador ligado) que traga
 * as propostas do Compras.gov.br, e mostra em uma linha o andamento desse pedido.
 */
export function PedidoConcorrentesApp({ idCompra, itens, temPropostas }: { idCompra: string | null; itens: number[]; temPropostas: boolean }) {
  const texto = textoPedido(usePedidoPropostasApp(idCompra, itens, temPropostas))
  return texto ? <p role="status" className="mb-3 text-sm text-muted-foreground">{texto}</p> : null
}
