// Rotina pessoal da IA de engajamento (migração 20261220120000): planejamento, acompanhamento e revisão no fuso de
// cada pessoa, planejamento da semana na segunda, resumo na sexta e fechamento no último dia do mês.
import { supabase } from '@/lib/supabase'

export const MOMENTOS = {
  planejamento: 'Planejamento do dia',
  acompanhamento: 'Acompanhamento',
  revisao: 'Revisão do dia',
  semana: 'Planejamento da semana (segunda)',
  sexta: 'Resumo da semana (sexta)',
  mes: 'Fechamento do mês (último dia)',
} as const
export type Momento = keyof typeof MOMENTOS

/** Fusos do Brasil oferecidos na tela (o banco aceita qualquer fuso válido). */
export const FUSOS: { id: string; nome: string }[] = [
  { id: 'America/Sao_Paulo', nome: 'Brasília (DF, SP, RJ, MG, Sul, Nordeste, GO, TO, PA, AP)' },
  { id: 'America/Noronha', nome: 'Fernando de Noronha (1 h a mais)' },
  { id: 'America/Manaus', nome: 'Amazonas, Mato Grosso, MS, Rondônia, Roraima (1 h a menos)' },
  { id: 'America/Rio_Branco', nome: 'Acre (2 h a menos)' },
]

/** Faixas aceitas pelo banco para cada horário. */
export const FAIXAS = { planejamento: ['05:00', '11:00'], acompanhamento: ['10:00', '15:00'], revisao: ['15:00', '21:00'] } as const

export interface Mensagem { titulo: string; texto: string; link: string }
export interface MinhaRotina {
  liberada: boolean
  dias: number[]
  ativo: boolean
  fuso: string
  planejamento: string | null
  acompanhamento: string | null
  revisao: string | null
  semana: boolean
  sexta: boolean
  mes: boolean
  previa: { momento: Momento; mensagem: Mensagem | null }[]
  ultimas: { dia: string; momento: Momento; titulo: string; texto: string }[]
}
export type Preferencias = Pick<MinhaRotina, 'ativo' | 'fuso' | 'planejamento' | 'acompanhamento' | 'revisao' | 'semana' | 'sexta' | 'mes'>

export const dentroDaFaixa = (campo: keyof typeof FAIXAS, hora: string | null) => hora === null || (hora >= FAIXAS[campo][0] && hora <= FAIXAS[campo][1])

export async function lerMinhaRotina(org?: string) {
  const { data, error } = await supabase.rpc('engajamento_minha_rotina', { p_org: org ?? null })
  if (error) throw error
  return data as MinhaRotina
}

export async function salvarMinhaRotina(p: Preferencias) {
  const { error } = await supabase.rpc('engajamento_minha_rotina_salvar', {
    p_ativo: p.ativo, p_fuso: p.fuso, p_planejamento: p.planejamento, p_acompanhamento: p.acompanhamento, p_revisao: p.revisao,
    p_semana: p.semana, p_sexta: p.sexta, p_mes: p.mes,
  })
  if (error) throw error
}
