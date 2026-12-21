import { supabase } from '@/lib/supabase'
import { ehFaltaNoBanco } from '@/lib/faltaBanco'
import type { MonitoramentoCentral } from '@/lib/centralMonitoramento'

export const ferramentasCentral = [
  ['oportunidades', 'Pesquisar oportunidades'],
  ['radar', 'Consultar o Radar'],
  ['agenda', 'Consultar agenda'],
  ['documentos', 'Consultar documentos'],
  ['certidoes', 'Consultar certidões'],
  ['processos', 'Consultar processos'],
  ['precos', 'Consultar preços'],
  ['pca', 'Consultar contratações futuras'],
  ['projecoes', 'Consultar projeções'],
  ['metas', 'Consultar metas empresariais'],
  ['adicionar_funil', 'Adicionar ao funil'],
  ['notificacao_proativa', 'Notificações proativas'],
] as const
export type FerramentaCentral = (typeof ferramentasCentral)[number][0]
export type ModoFerramenta = 'leitura' | 'sugestao' | 'execucao'
/** Contrato opcional do backend. Só booleano true explícito vale como confirmação. */
export type CatalogoExecucao = Partial<Record<FerramentaCentral, Partial<Record<ModoFerramenta, boolean>>>>
export type EstadoAssistente = 'desativado' | 'ativo' | 'pausado'
export type ConfigAssistente = {
  nome: string; status: EstadoAssistente; personalidade: string | null; instrucoes: string | null
  limite_diario: number; ferramentas: FerramentaCentral[]; proativas: boolean; versao: number
}
export type EmpresaCentral = { id: string; org_id: string; nome: string }
export type AssistenteCentral = ConfigAssistente & {
  id: string; empresa_id: string; org_id: string; empresa_nome?: string; runtime_versao?: number | string | null; catalogo_execucao?: CatalogoExecucao | null; monitoramento?: MonitoramentoCentral | null
}


export function disponibilidadeFerramenta(assistente: AssistenteCentral | undefined, ferramenta: FerramentaCentral, modo: ModoFerramenta) {
  const confirmacao = assistente?.catalogo_execucao?.[ferramenta]?.[modo]
  if (confirmacao === false) return 'indisponivel'
  if (confirmacao !== true) return 'nao_confirmada'
  if (assistente?.status !== 'ativo' || !assistente.ferramentas.includes(ferramenta)
    || (ferramenta === 'notificacao_proativa' && !assistente.proativas)) return 'bloqueada'
  return 'confirmada'
}

export async function listarEmpresasCentral() {
  const { data, error } = await supabase.rpc('master_central_empresas')
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('O serviço não confirmou a lista de empresas.')
  return data as EmpresaCentral[]
}

export async function listarAssistentesCentral(org: string) {
  const { data, error } = await supabase.rpc('master_central_assistentes', { p_org: org })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('O serviço não confirmou a lista de assistentes.')
  return data as AssistenteCentral[]
}

export async function salvarAssistenteCentral(empresa: EmpresaCentral, config: ConfigAssistente) {
  const p_config: ConfigAssistente = {
    nome: config.nome.trim(), status: config.status, personalidade: config.personalidade,
    instrucoes: config.instrucoes, limite_diario: config.limite_diario, ferramentas: config.ferramentas,
    proativas: config.proativas, versao: config.versao,
  }
  const { data, error } = await supabase.rpc('master_salvar_assistente', { p_empresa: empresa.id, p_config })
  if (error) throw error
  if (!data?.id || data.empresa_id !== empresa.id || data.org_id !== empresa.org_id || data.versao !== config.versao + 1) {
    throw new Error('O serviço não confirmou a configuração da empresa. Recarregue antes de salvar novamente.')
  }
  return data as AssistenteCentral
}

export function erroCentral(e: unknown, operacao: 'leitura' | 'salvar') {
  const { code, message } = (e ?? {}) as { code?: string; message?: string }
  const texto = String(message ?? '')
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt|session|sessão expirada/i.test(texto)) return 'Sua sessão do Master expirou. Entre novamente para continuar.'
  if (code === '42501' || /acesso negado/i.test(texto)) return 'A Central exige uma sessão Master com permissão de acesso. Entre com a conta autorizada.'
  if (ehFaltaNoBanco(e)) return 'A Central ainda não está disponível neste ambiente.'
  if (code === '40001' || code === '23505' || /versão|revisão|revision/i.test(texto)) return 'A configuração mudou desde que foi aberta. Recarregue a empresa antes de salvar.'
  return operacao === 'salvar'
    ? 'Não foi possível confirmar o salvamento. Recarregue a empresa antes de tentar novamente.'
    : 'Não foi possível carregar a Central de Assistentes. Tente novamente.'
}

export type MarcoAssistente = {
  id: string; criado_em: string; ferramenta: string | null; marcos: Record<string, string>
  entrega_solicitante_em: string | null; leitura_solicitante_em: string | null
}

export async function listarOperacaoAssistente(empresaId: string) {
  const { data, error } = await supabase.rpc('master_central_operacao', { p_empresa: empresaId })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('O serviço não confirmou o histórico da empresa.')
  return data as MarcoAssistente[]
}
