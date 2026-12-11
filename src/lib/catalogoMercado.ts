import { buscarCatalogo, type ItemCatalogo } from './precos'
import { normalizar } from './portais'
import { supabase } from './supabase'

export type TipoCatalogoMercado = '' | 'M' | 'S'
export const PAGINAS_CATALOGO_MERCADO = 200
const ITENS_POR_PAGINA = 20
export const SUGESTOES_MERCADO = [
  { texto: 'papel A4', tipo: 'M' },
  { texto: 'celular', tipo: 'M' },
  { texto: 'limpeza predial', tipo: 'S' },
] as const

export const chaveCatalogoMercado = (c: Pick<ItemCatalogo, 'tipo' | 'codigo'>) => `${c.tipo}${c.codigo}`
export const tipoCatalogoMercado = (v: string | null): TipoCatalogoMercado => v === 'M' || v === 'S' ? v : ''
export const paginaCatalogoMercado = (v: string | null): number => /^\d{1,3}$/.test(v ?? '')
  ? Math.min(PAGINAS_CATALOGO_MERCADO, Math.max(1, Number(v))) : 1

// O apelido abre apenas a família atestada do CATSER; não é uma busca sem filtro.
const LIMPEZA_PREDIAL: ItemCatalogo = {
  tipo: 'S', codigo: 24023, nome: 'PRESTAÇÃO DE SERVIÇO DE LIMPEZA E CONSERVAÇÃO – OUTRAS NECESSIDADES',
  classe: 'LIMPEZA E CONSERVAÇÃO PREDIAL', sinonimo: true,
}
export function sinonimoMercado(termo: string, tipo: TipoCatalogoMercado): ItemCatalogo | null {
  const t = normalizar(termo).trim().replace(/\s+/g, ' ')
  return tipo !== 'M' && /^(?:limpeza(?: e conservacao)? predial|limpeza de predios)$/.test(t) ? LIMPEZA_PREDIAL : null
}

export async function buscarCatalogoMercado(termo: string, tipo: TipoCatalogoMercado, signal?: AbortSignal) {
  const resposta = await buscarCatalogo(termo.trim(), tipo, signal)
  const item = sinonimoMercado(termo, tipo)
  return item
    ? { ...resposta, data: [item, ...resposta.data.filter(x => chaveCatalogoMercado(x) !== chaveCatalogoMercado(item))] }
    : resposta
}

/** Quando os dois tipos estão ativos, cada tipo tem sua fatia na mesma página.
 * O filtro é aplicado no banco, antes do corte. Lemos um a mais para saber se há próxima página.
 */
export async function navegarCatalogoMercado(tipo: TipoCatalogoMercado, pagina: number, signal?: AbortSignal) {
  if (!Number.isInteger(pagina) || pagina < 1 || pagina > PAGINAS_CATALOGO_MERCADO) throw new Error('Página inválida no catálogo.')
  const tipos = tipo ? [tipo] : ['M', 'S'] as const
  const limite = ITENS_POR_PAGINA / tipos.length
  const inicio = (pagina - 1) * limite
  const grupos = await Promise.all(tipos.map(async (t) => {
    const q = supabase.from('catalogo_compras').select('tipo,codigo,nome,classe').eq('tipo', t).order('codigo').range(inicio, inicio + limite)
    const { data, error } = await (signal ? q.abortSignal(signal) : q)
    if (signal?.aborted) throw signal.reason
    if (error || !Array.isArray(data)) throw new Error('Não foi possível consultar o catálogo agora.')
    return { itens: data.slice(0, limite) as ItemCatalogo[], mais: data.length > limite }
  }))
  return { data: grupos.flatMap(g => g.itens), mais: grupos.some(g => g.mais) }
}
