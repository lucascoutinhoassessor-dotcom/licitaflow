import type { CompraPNCP } from './pncp'
import type { ItemCompra } from './filtrosOportunidades'
import type { DadosDocumento, ItemProposta } from './documentosPadronizados'

export interface OportunidadeDocumento {
  dados: Pick<DadosDocumento, 'orgao' | 'processo' | 'objeto'>
  itens: ItemProposta[]
  controle: string
  empresaId?: string
  falhouItens?: boolean
}

const texto = (valor: unknown) => typeof valor === 'string' ? valor.trim() : ''
const identificador = (valor: unknown) => {
  const id = typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0 ? String(valor) : texto(valor)
  return id && !/^0+$/.test(id) ? id : ''
}
const quantidade = (valor: unknown) => {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) return ''
  const valorFormatado = valor.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 4 })
  // Se a fonte informou mais precisão do que o editor aceita, não arredonde silenciosamente.
  return Number(valorFormatado.replace(',', '.')) === valor ? valorFormatado : ''
}

/** Traz fatos do edital, nunca o valor estimado como se fosse um preço ofertado. */
export function oportunidadeParaDocumento(
  compra: Pick<CompraPNCP, 'numeroCompra' | 'numeroControlePNCP' | 'modalidadeNome' | 'orgaoEntidade' | 'objetoCompra'>,
  itens: readonly ItemCompra[],
  numeroPortal?: string | number | null,
): OportunidadeDocumento {
  const numero = identificador(numeroPortal) || texto(compra.numeroCompra) || texto(compra.numeroControlePNCP)
  const modalidade = texto(compra.modalidadeNome)
  return {
    controle: texto(compra.numeroControlePNCP),
    dados: {
      orgao: texto(compra.orgaoEntidade?.razaoSocial),
      processo: modalidade && numero ? `${modalidade} Nº ${numero}` : numero,
      objeto: texto(compra.objetoCompra),
    },
    itens: itens.map(item => {
      const descricao = texto(item.descricao)
      const complemento = texto(item.informacaoComplementar)
      const grupo = identificador(item.numeroGrupo ?? item.grupo)
      const lote = identificador(item.numeroLote ?? item.lote)
      return {
        numero: identificador(item.numeroPortal) || identificador(item.numeroItem),
        descricao: descricao ? [
          descricao,
          complemento && complemento !== descricao ? complemento : '',
          [grupo && `Grupo ${grupo}`, lote && `Lote ${lote}`].filter(Boolean).join(' · '),
        ].filter(Boolean).join('\n') : complemento,
        unidade: texto(item.unidadeMedida),
        quantidade: quantidade(item.quantidade),
        marca: '',
        valor: '',
        incluir: true,
      }
    }),
  }
}
