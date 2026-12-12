// Plano de hoje (IA de engajamento, parte 2): metas do dia, metas próprias e da Mentoria, pontos, níveis e sequência.
// Tudo é medido no banco (migração 20261212140000_plano_de_hoje.sql); os níveis e os indicadores daqui precisam
// ficar iguais aos de lá (o teste confere).
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

export const NIVEIS: { nivel: number; nome: string; minimo: number }[] = [
  { nivel: 1, nome: 'Iniciante', minimo: 0 },
  { nivel: 2, nome: 'Em ritmo', minimo: 100 },
  { nivel: 3, nome: 'Competidor', minimo: 300 },
  { nivel: 4, nome: 'Estrategista', minimo: 700 },
  { nivel: 5, nome: 'Especialista', minimo: 1500 },
  { nivel: 6, nome: 'Referência', minimo: 3000 },
  { nivel: 7, nome: 'Mestre das licitações', minimo: 6000 },
]

/** O que uma meta própria pode medir. */
export const INDICADORES_PLANO = {
  oportunidades: 'Oportunidades do Radar decididas',
  processos: 'Editais colocados nos processos',
  avancos: 'Processos avançados no Kanban',
  propostas: 'Propostas enviadas (processo na disputa)',
  vitorias: 'Vitórias',
  documentos: 'Documentos cadastrados ou renovados',
  prazos: 'Prazos cumpridos',
} as const
export type IndicadorPlano = keyof typeof INDICADORES_PLANO

export const PERIODOS_PLANO = { dia: 'por dia', semana: 'por semana', mes: 'por mês' } as const
export type PeriodoPlano = keyof typeof PERIODOS_PLANO

export const PONTOS = { meta_dia: 10, plano_completo: 20, propria_dia: 15, propria: 30, mentoria: 30 } as const

export interface MetaDia { id: string; titulo: string; indicador: string; alvo: number; feito: number; feita: boolean; link: string }
export interface MetaPropria { id: string; titulo: string; indicador: IndicadorPlano; alvo: number; periodo: PeriodoPlano; feito: number; batida: boolean; pontos: number }
export interface MetaMentoria { id: string; titulo: string; indicador: string; alvo: number; periodo: 'semana' | 'mes'; feito: number; batida: boolean; pontos: number }
export interface Nivel { nivel: number; nome: string; minimo: number; proximo: number | null; proximo_nome: string | null }
export interface PlanoHoje {
  ativo: boolean
  dia?: string
  metas?: MetaDia[]
  minhas?: MetaPropria[]
  mentoria?: MetaMentoria[]
  feitas?: number
  total?: number
  pontos_dia?: number
  pontos?: number
  nivel?: Nivel
  sequencia?: number
  pode_editar?: boolean
  historico?: { dia: string; feitas: number; total: number; pontos: number }[]
  conquistas?: { titulo: string; pontos: number; dia: string }[]
}

/** Nível de uma pontuação, como o banco calcula. */
export function nivelDe(pontos: number): Nivel {
  const i = NIVEIS.reduce((a, n, k) => (n.minimo <= Math.max(0, pontos) ? k : a), 0)
  const n = NIVEIS[i], p = NIVEIS[i + 1]
  return { ...n, proximo: p?.minimo ?? null, proximo_nome: p?.nome ?? null }
}

/** Quanto do caminho até o próximo nível já foi feito (0 a 100). */
export function progressoNivel(pontos: number, n: Nivel) {
  if (n.proximo === null) return 100
  return Math.max(0, Math.min(100, Math.round(((pontos - n.minimo) / (n.proximo - n.minimo)) * 100)))
}

export const percentual = (feito: number, alvo: number) => (alvo > 0 ? Math.min(100, Math.round((feito / alvo) * 100)) : 0)

export const textoSequencia = (dias: number) => (dias === 1 ? '1 dia seguido' : `${dias} dias seguidos`)

export function usePlanoHoje(org: string | undefined) {
  return useQuery({
    queryKey: ['plano-hoje', org], enabled: !!org, staleTime: 60_000, retry: 1, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('plano_hoje', { p_org: org! })
      if (error) throw error
      return data as PlanoHoje
    },
  })
}

export async function salvarMetaPropria(org: string, m: { titulo: string; indicador: IndicadorPlano; alvo: number; periodo: PeriodoPlano }, id?: string) {
  const { data, error } = await supabase.rpc('plano_meta_salvar', { p_org: org, p_titulo: m.titulo, p_indicador: m.indicador, p_alvo: m.alvo, p_periodo: m.periodo, p_id: id ?? null })
  if (error) throw error
  return data as string
}

export async function encerrarMetaPropria(id: string) {
  const { error } = await supabase.rpc('plano_meta_encerrar', { p_id: id })
  if (error) throw error
}

export interface ResumoPlanoCliente { org_id: string; pontos: number; nivel: string; sequencia: number; hoje_feitas: number | null; hoje_total: number | null; metas_proprias: number }
export async function resumoPlanos() {
  const { data, error } = await supabase.rpc('admin_plano_resumo')
  if (error) throw error
  return (data ?? []) as ResumoPlanoCliente[]
}
