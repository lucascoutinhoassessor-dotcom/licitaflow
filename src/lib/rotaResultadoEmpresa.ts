import { rotaPorControle, type ResultadoItem } from './analiseEmpresa'
import { estadoDe, type Estados } from './modulos'

export function rotasResultadoEmpresa(resultado: Pick<ResultadoItem, 'idCompra' | 'controle' | 'item'>, estados: Estados) {
  const pncp = rotaPorControle(resultado.controle)
  // /app/compras segue o módulo Histórico de preços; não publique CTA para rota bloqueada.
  const id = resultado.idCompra
  const caminho = id && /^\d{17}$/.test(id) && estados?.['historico-precos'] === 'liberado' ? `/app/compras/${id}` : null
  const federal = caminho && estadoDe(estados, caminho) === 'liberado'
    ? caminho + (Number.isSafeInteger(resultado.item) && resultado.item > 0 ? `?item=${resultado.item}` : '') : null
  return { federal, pncp, principal: federal ?? pncp }
}
