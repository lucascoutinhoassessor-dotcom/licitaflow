import { supabase } from '@/lib/supabase'
import type { PanoramaAmostra } from './mercadoPanorama'
import type { IndicadoresPanorama } from './mercadoPanoramaIndicadores'

/**
 * Histórico verificado das compras homologadas (carga diária pela API do Compras.gov, desde jan/2024).
 * Fica no servidor (server/dados-mercado-historico): a tela recebe só o resumo do período e da UF pedidos.
 * A "coleta atual" é outro conjunto, com identificadores próprios: nunca somar os dois.
 */
export type FontePanoramaMercado = 'historico' | 'coleta'
export interface HistoricoMercado {
  geral: PanoramaAmostra; recorte: PanoramaAmostra; indicadores: IndicadoresPanorama | null
  ultimoDia: string | null; primeiroMes: string | null
  /** Compras com valor homologado acima de R$ 1 bi, fora das somas por serem quase sempre erro de digitação. */
  descartadas?: { compras: number; valor: number }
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
