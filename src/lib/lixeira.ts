import { avisarFaltaNoBanco, ehFaltaNoBanco } from './faltaBanco'
import { supabase } from './supabase'

/** Dias que um processo excluído fica na lixeira antes de ser apagado de vez. */
export const DIAS_LIXEIRA = 30

export interface ProcessoNaLixeira {
  id: string
  org_id: string
  empresa_id: string | null
  numero: string | null
  objeto: string | null
  orgao_nome: string | null
  etapa: string | null
  excluido_em: string
}

/** "Apagado de vez em 12 dias", "Apagado de vez amanhã", "Apagado de vez hoje". */
export function textoPrazoLixeira(excluidoEm: string, agora = Date.now()) {
  const dias = Math.ceil((Date.parse(excluidoEm) + DIAS_LIXEIRA * 864e5 - agora) / 864e5)
  if (dias <= 0) return 'Apagado de vez hoje'
  return dias === 1 ? 'Apagado de vez amanhã' : `Apagado de vez em ${dias} dias`
}

/**
 * Manda processos para a lixeira. Devolve 'lixeira' ou, se o banco ainda não tem a lixeira (atualização pendente),
 * 'sem_lixeira' sem apagar nada: quem chama decide se exclui de vez.
 */
export async function moverParaLixeira(ids: string[]): Promise<'lixeira' | 'sem_lixeira'> {
  const { error } = await supabase.rpc('processos_para_lixeira', { p_ids: ids })
  if (!error) return 'lixeira'
  if (ehFaltaNoBanco(error)) { void avisarFaltaNoBanco(error); return 'sem_lixeira' }
  throw error
}

export async function restaurarProcesso(id: string) {
  const { error } = await supabase.rpc('processo_restaurar', { p_id: id })
  if (error) throw error
}

export async function excluirDeVez(id: string) {
  const { error } = await supabase.rpc('processo_excluir_definitivo', { p_id: id })
  if (error) throw error
}

export async function listarLixeira(orgId: string): Promise<ProcessoNaLixeira[]> {
  const desde = new Date(Date.now() - DIAS_LIXEIRA * 864e5).toISOString()
  const { data, error } = await supabase
    .from('processos_lixeira')
    .select('id, org_id, empresa_id, numero, objeto, orgao_nome, etapa, excluido_em')
    .eq('org_id', orgId)
    .gte('excluido_em', desde)
    .order('excluido_em', { ascending: false })
  if (error) {
    if (ehFaltaNoBanco(error)) return []
    throw error
  }
  return (data ?? []) as ProcessoNaLixeira[]
}
