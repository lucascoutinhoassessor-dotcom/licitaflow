import { supabase } from '@/lib/supabase'
import type { PanoramaAmostra } from './mercadoPanorama'
import type { IndicadoresPanorama } from './mercadoPanoramaIndicadores'

/**
 * Histórico verificado das compras homologadas (carga diária pela API do Compras.gov, desde jan/2024).
 * Fica no servidor (server/dados-mercado-historico): a tela recebe só o resumo do período e da UF pedidos.
 * A "coleta atual" é outro conjunto, com identificadores próprios: nunca somar os dois.
 */
export type FontePanoramaMercado = 'historico' | 'coleta'
/**
 * Marcas do recorte, da carga do Painel de Preços (scripts/mercado_marcas.py). Só compras feitas pelo Compras.gov.br
 * em que o fornecedor informou a marca. `total` nulo: nenhum mês do recorte tem marcas publicadas ainda.
 */
export interface MarcasHistorico {
  total: number | null; itens: number; mesesSemMarcas: number
  lista: { marca: string; valor: number; itens: number }[]
  carga: { pdms: number; consultados: number; completa: boolean; publicado: string | null } | null
}
export interface HistoricoMercado {
  geral: PanoramaAmostra; recorte: PanoramaAmostra; indicadores: IndicadoresPanorama | null
  ultimoDia: string | null; primeiroMes: string | null
  /** Compras com valor homologado acima de R$ 1 bi, fora das somas por serem quase sempre erro de digitação. */
  descartadas?: { compras: number; valor: number }
  marcas?: MarcasHistorico
}

export async function buscarHistoricoMercado({ de, ate, uf }: { de: string; ate: string; uf: string }, signal?: AbortSignal): Promise<HistoricoMercado> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta.')
  const q = new URLSearchParams({ acao: 'historico', de, ate, ...(uf ? { uf } : {}) })
  const r = await fetch(`/api/mercado?${q}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j?.geral || !j?.recorte) throw new Error(j?.error ?? 'Não foi possível carregar o histórico agora.')
  return j as HistoricoMercado
}

/** Legenda do cartão de marcas: contagem publicada, carga em andamento ou o caminho pela busca por produto. */
export function legendaMarcas(total: number | null, marcas?: MarcasHistorico) {
  if (total != null) return marcas?.mesesSemMarcas ? 'Marcas informadas no Compras.gov.br (parte dos meses)' : 'Marcas informadas no Compras.gov.br'
  const c = marcas?.carga
  if (c && !c.completa && c.pdms > 0) return `Levantamento das marcas em andamento: ${Math.floor(c.consultados / c.pdms * 100)}% dos produtos consultados`
  return 'Busque um produto para ver as marcas'
}
