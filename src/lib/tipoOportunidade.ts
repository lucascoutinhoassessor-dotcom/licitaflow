import type { CompraPNCP } from './pncp'

/** Sinaliza objetos de serviço explícitos sem alterar a classificação dos itens da fonte. */
export function tipoOportunidade(compra: Pick<CompraPNCP, 'materialOuServico' | 'tipoEstimado' | 'objetoCompra'>) {
  const tipoOficial = compra.tipoEstimado ? undefined : compra.materialOuServico
  const objeto = compra.objetoCompra.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const objetoDeServico = /\b(?:prestacao de servicos?|credenciamento (?:de|para) profissiona(?:l|is)|exames de ultrassonografia)\b/.test(objeto)
  const divergente = tipoOficial === 'M' && objetoDeServico
  const rotulo = compra.materialOuServico === 'M' ? 'Material' : compra.materialOuServico === 'S' ? 'Serviço' : 'Material e serviço'
  if (divergente) return { rotulo: 'Serviço no objeto · material no PNCP', detalhe: 'O objeto descreve serviço. O filtro por tipo usa a classificação dos itens publicada no PNCP.' }
  if (compra.materialOuServico) return {
    rotulo: compra.tipoEstimado ? `${rotulo} (estimado)` : rotulo,
    detalhe: compra.tipoEstimado ? 'Deduzido pelo objeto do edital. Confira a classificação dos itens na fonte.' : undefined,
  }
  return undefined
}
