import type { CompraPNCP } from './pncp'
import type { ItemCompra } from './filtrosOportunidades'
import { identificacaoGrupo } from './itensEdital'
import type { ProcessoItem } from '@/types/db'
import type { DadosDocumento, ItemProposta } from './documentosPadronizados'

export interface OportunidadeDocumento {
  dados: Pick<DadosDocumento, 'orgao' | 'processo' | 'objeto'>
  itens: ItemEditavel[]
  controle: string
  empresaId?: string
  falhouItens?: boolean
  parcialItens?: boolean
}

export interface ItemEditavel extends ItemProposta {
  origemId?: string
  grupoEdital?: string
  loteEdital?: string
}
const numeroLocal = (n: number | null | undefined) => n == null ? '' : String(n).replace('.', ',')

/** Cruza itens importados pelo número PNCP, que pode diferir do número do portal. */
export function itensParaProposta(oficiais: readonly ItemEditavel[], processo: readonly ProcessoItem[]): ItemEditavel[] {
  const importados = new Map(processo.filter(p=>p.origem==='edital' && p.numero_item!=null).map(p=>[`edital:${p.numero_item}`,p]))
  const base = oficiais.map(i=>{
    const p=importados.get(i.origemId??'')
    return p?{...i,valor:numeroLocal(p.preco_proposto_unit??p.lance_final_unit),marca:p.marca_modelo??''}:i
  })
  const ids=new Set(base.map(i=>i.origemId))
  for(const p of processo){
    const id=p.origem==='edital'&&p.numero_item!=null?`edital:${p.numero_item}`:`processo:${p.id}`
    if(ids.has(id))continue
    ids.add(id)
    base.push({origemId:id,numero:[p.numero_item,p.lote&&`Lote ${p.lote}`].filter(v=>v!=null&&v!=='').join(' / '),
      descricao:p.descricao,unidade:p.unidade??'',marca:p.marca_modelo??'',quantidade:numeroLocal(p.quantidade),
      valor:numeroLocal(p.preco_proposto_unit??p.lance_final_unit),incluir:true,...(p.lote?{loteEdital:p.lote}:{})})
  }
  return base
}

/** Uma atualização acrescenta o que faltava, sem apagar preços nem mudar a seleção já feita. */
export function juntarItensDaProposta(rascunho: readonly ItemEditavel[] | null, fontes: readonly ItemEditavel[], vazio: () => ItemEditavel): ItemEditavel[] {
  if(rascunho===null)return fontes.length?[...fontes]:[vazio()]
  const ids = new Set(rascunho.map(i=>i.origemId))
  return [...rascunho,...fontes.filter(i=>!ids.has(i.origemId)).map(i=>({...i,incluir:false}))]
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
      const grupo = identificacaoGrupo(item, 'grupo')
      const lote = identificacaoGrupo(item, 'lote')
      return {
        origemId: `edital:${item.numeroItem}`,
        ...(grupo ? { grupoEdital: grupo } : {}),
        ...(lote ? { loteEdital: lote } : {}),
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
