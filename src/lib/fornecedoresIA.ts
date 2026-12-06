import type { ItemCompra } from './filtrosOportunidades'
import type { ProcessoItem } from '@/types/db'
import { unidadeCurta } from './cotador'

/** Item enviado à busca de fornecedores: precisa do código do catálogo (CATMAT/CATSER ou família PDM). */
export interface ItemBusca { tipo: 'M' | 'S'; codigo: number; exato: boolean; descricao: string; unidade: string | null; quantidade: number | null; numero: number | null }
export interface ItemSemCodigo { descricao: string; numero: number | null }

export interface Receita { situacao: string | null; porte: string | null; nome_fantasia: string | null; uf: string | null; municipio: string | null; cnae: string | null; atividade: string | null; telefone: string | null; email: string | null; abertura: string | null }
export interface FornecedorEncontrado {
  cnpj: string; nome: string; nota: number; aderencia: number; avaliado_pela_ia: boolean
  papel: 'fabricante' | 'distribuidor' | 'revenda' | 'prestador' | 'indefinido'
  itens: number[]; vendas: number; valor: number; ultima_venda: string | null; ufs: { uf: string; n: number }[]; marcas: string[]
  preco_relativo: number | null; vendeu_na_uf: boolean | null; receita: Receita | null; motivos: string[]; cuidados: string[]
}
export interface ResultadoBusca {
  versao: number; gerado_em: string; periodo: { de: string; ate: string }
  itens: (ItemBusca & { vendas: number; fornecedores: number })[]
  fornecedores: FornecedorEncontrado[]; resumo: string; marcas_sugeridas: { marca: string; motivo: string }[]
  estrategia: string[]; mensagem_cotacao: string; avisos: string[]; com_ia: boolean
}
export interface BuscaFornecedores { id?: string; titulo: string; pedido: string; uf: string | null; processo_id?: string | null; controle?: string | null; itens: ItemBusca[]; resultado: ResultadoBusca; created_at: string }

export const MAX_ITENS_BUSCA = 15
export const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
/** Chave única do item na seleção (tipo + código + exato). */
export const chaveItem = (i: ItemBusca) => `${i.tipo}${i.codigo}${i.exato ? 'x' : ''}`
export const NOME_PAPEL: Record<FornecedorEncontrado['papel'], string> = { fabricante: 'Fabricante', distribuidor: 'Distribuidor', revenda: 'Revenda', prestador: 'Prestador de serviço', indefinido: 'Atividade não identificada' }

/** Código exato do item no catálogo do Compras.gov.br, como o edital informa no PNCP. */
export function codigoDoEdital(i: ItemCompra): { tipo: 'M' | 'S'; codigo: number } | null {
  const codigo = Number(i.catalogoCodigoItem)
  const doComprasGov = !i.catalogo || i.catalogo.id === 1 || /compras\.gov/i.test(i.catalogo.nome ?? '')
  if (!doComprasGov || !Number.isInteger(codigo) || codigo <= 0) return null
  return i.materialOuServico === 'S' ? { tipo: 'S', codigo } : i.materialOuServico === 'M' ? { tipo: 'M', codigo } : null
}

/** Itens de uma oportunidade (edital do PNCP) para a busca. */
export function itensDaOportunidade(itens: ItemCompra[]): { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] } {
  const saida: ItemBusca[] = [], semCodigo: ItemSemCodigo[] = []
  for (const i of itens) {
    const descricao = String(i.descricao ?? `Item ${i.numeroItem}`).replace(/\s+/g, ' ').trim().slice(0, 300)
    const c = codigoDoEdital(i)
    if (!c) { semCodigo.push({ descricao, numero: i.numeroItem }); continue }
    saida.push({ ...c, exato: true, descricao, unidade: i.unidadeMedida ? unidadeCurta(i.unidadeMedida) : null, quantidade: Number(i.quantidade) > 0 ? Number(i.quantidade) : null, numero: i.numeroItem })
  }
  return { itens: saida, semCodigo }
}

/**
 * Itens de um processo para a busca, do código mais preciso ao mais amplo: o código exato do edital (PNCP),
 * o código exato usado no estudo do Cotador e, por fim, a família do catálogo escolhida no Cotador.
 */
export function itensDoProcesso(itens: ProcessoItem[], doEdital: Map<number, { tipo: 'M' | 'S'; codigo: number }> = new Map()): { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] } {
  const saida: ItemBusca[] = [], semCodigo: ItemSemCodigo[] = []
  for (const i of itens) {
    const base = { descricao: i.descricao.replace(/\s+/g, ' ').trim().slice(0, 300), unidade: i.unidade, quantidade: Number(i.quantidade) > 0 ? Number(i.quantidade) : null, numero: i.numero_item }
    const edital = i.numero_item != null ? doEdital.get(i.numero_item) : undefined
    if (edital) { saida.push({ ...base, ...edital, exato: true }); continue }
    if (i.mercado?.base === 'item_exato' && i.mercado.codigo_item) { saida.push({ ...base, tipo: i.catalogo_tipo === 'S' ? 'S' : 'M', codigo: i.mercado.codigo_item, exato: true }); continue }
    if (i.catalogo_codigo && i.catalogo_tipo) { saida.push({ ...base, tipo: i.catalogo_tipo, codigo: i.catalogo_codigo, exato: i.catalogo_tipo === 'S' }); continue }
    semCodigo.push({ descricao: base.descricao, numero: i.numero_item })
  }
  return { itens: saida, semCodigo }
}

/** Telefone da Receita em formato de leitura: (11) 3333-4444. */
export function formatarTelefone(t: string | null | undefined): string | null {
  const d = String(t ?? '').replace(/\D/g, '')
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  return d || null
}

/** Link do WhatsApp só para celular (9 dígitos depois do DDD). */
export function linkWhatsapp(t: string | null | undefined, mensagem = ''): string | null {
  const d = String(t ?? '').replace(/\D/g, '')
  if (d.length !== 11 || d[2] !== '9') return null
  return `https://wa.me/55${d}${mensagem ? `?text=${encodeURIComponent(mensagem.slice(0, 1500))}` : ''}`
}
