import { supabase } from '@/lib/supabase'
import type { ItemCatalogo } from '@/lib/precos'

/** Cotador com IA: casa descrições difíceis com o catálogo (server/cotadorIA.js). Até 10 itens por chamada. */
export const MAX_ITENS_IA = 10
export interface ItemParaIA { id: string; descricao: string; unidade?: string | null; tipo?: 'M' | 'S' | null }
export interface ResultadoIA { id: string; escolha: ItemCatalogo | null; confianca: number; motivo: string; candidatos: number; termos: string[] }
export interface RespostaCotadorIA { resultados: ResultadoIA[]; avisos: string[]; uso: { limite: number | null; usadas: number } | null }

export async function casarComIA(org: string, itens: ItemParaIA[], signal?: AbortSignal): Promise<RespostaCotadorIA> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para usar o Cotador com IA.')
  const qs = new URLSearchParams({ agente: 'cotador-ia', org })
  const r = await fetch(`/api/agentes?${qs}`, {
    method: 'POST', signal,
    headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ itens: itens.slice(0, MAX_ITENS_IA).map((i) => ({ id: i.id, descricao: i.descricao, unidade: i.unidade ?? null, tipo: i.tipo ?? null })) }),
  })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw Object.assign(new Error(corpo?.error ?? 'O Cotador com IA não respondeu agora.'), { status: r.status })
  if (!Array.isArray(corpo?.resultados)) throw new Error('O Cotador com IA não respondeu agora.')
  return { resultados: corpo.resultados, avisos: Array.isArray(corpo.avisos) ? corpo.avisos : [], uso: corpo.uso ?? null }
}

/** Divide em lotes de até 10 itens. */
export function emLotesIA<T>(lista: T[], tamanho = MAX_ITENS_IA): T[][] {
  const saida: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho))
  return saida
}
