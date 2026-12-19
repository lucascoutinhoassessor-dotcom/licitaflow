// IA de engajamento (Master → IA de engajamento): textos e regras que a tela usa.
// A rotina roda no banco (migrações 20261212090000_ia_engajamento.sql e 20261212140000_plano_de_hoje.sql); a lista de
// gatilhos e as prioridades precisam ficar iguais às da última licitaflow_engajamento.gatilhos() (o teste confere).
import { supabase } from '@/lib/supabase'

export const TURNOS = { manha: 'Manhã', almoco: 'Meio do dia', tarde: 'Tarde', fim: 'Fim do dia' } as const
export type Turno = keyof typeof TURNOS
export const ORDEM_TURNOS: Turno[] = ['manha', 'almoco', 'tarde', 'fim']

export const TONS = { animado: 'Animado e próximo', profissional: 'Profissional', direto: 'Curto e direto' } as const
export type Tom = keyof typeof TONS

/** Situações do cliente que fazem um modelo valer (prioridade maior = mais urgente; 70+ sai sempre que couber). */
export const GATILHOS = {
  sem_empresa: { rotulo: 'Ainda não cadastrou a empresa', prioridade: 100 },
  sem_radar: { rotulo: 'Radar sem palavras-chave', prioridade: 95 },
  ausente: { rotulo: 'Não abre o app há 3 dias ou mais', prioridade: 92 },
  disputa_hoje: { rotulo: 'Tem disputa hoje', prioridade: 90 },
  prazo_hoje: { rotulo: 'Tem prazo vencendo hoje', prioridade: 88 },
  disputa_amanha: { rotulo: 'Tem disputa amanhã', prioridade: 85 },
  sequencia_risco: { rotulo: 'Sequência de dias em risco (nenhuma meta hoje)', prioridade: 84 },
  plano_completo: { rotulo: 'Cumpriu o Plano de hoje', prioridade: 83 },
  feito_hoje: { rotulo: 'Avançou no app hoje', prioridade: 82 },
  feito_ontem: { rotulo: 'Avançou no app ontem', prioridade: 80 },
  oportunidades_novas: { rotulo: 'Oportunidades novas nas últimas 24 h', prioridade: 78 },
  radar_fila: { rotulo: '5+ oportunidades esperando análise', prioridade: 75 },
  documentos_vencendo: { rotulo: 'Documentos vencendo ou vencidos', prioridade: 72 },
  plano_pendente: { rotulo: 'Plano de hoje com metas faltando', prioridade: 68 },
  sem_documentos: { rotulo: 'Nenhum documento guardado', prioridade: 65 },
  sem_processos: { rotulo: 'Nenhum processo no Kanban', prioridade: 60 },
  sem_push: { rotulo: 'Notificações do celular desligadas', prioridade: 55 },
  sempre: { rotulo: 'Sempre (dica em rodízio)', prioridade: 10 },
} as const
export type Gatilho = keyof typeof GATILHOS
export const URGENTE = 70

/** Variáveis que os modelos podem usar (vêm dos sinais de uso de cada cliente). */
export const VARIAVEIS: [string, string][] = [
  ['nome', 'primeiro nome da pessoa'], ['empresa', 'nome da empresa'], ['disputas_hoje', 'disputas hoje'], ['disputas_amanha', 'disputas amanhã'],
  ['prazos_hoje', 'prazos de hoje'], ['oportunidades_novas', 'oportunidades novas (24 h)'], ['oportunidades_pendentes', 'oportunidades sem análise'],
  ['oportunidades_semana', 'oportunidades da semana'], ['documentos_vencendo', 'documentos vencendo'], ['documentos_vencidos', 'documentos vencidos'],
  ['processos_ativos', 'processos ativos'], ['dias_sem_abrir', 'dias sem abrir o app'], ['feitos_hoje', 'avanços hoje'], ['feitos_ontem', 'avanços ontem'],
  ['plano_feitas', 'metas cumpridas hoje'], ['plano_total', 'metas do plano de hoje'], ['plano_faltam', 'metas que faltam hoje'],
  ['sequencia', 'dias seguidos com meta'], ['pontos', 'pontos no total'], ['pontos_hoje', 'pontos de hoje'], ['nivel', 'nome do nível'],
]

/** Telas do app que uma mensagem pode abrir. */
export const TELAS: [string, string][] = [
  ['/app', 'Painel'], ['/app/oportunidades', 'Editais'], ['/app/agentes/radar', 'Radar'], ['/app/processos', 'Kanban de processos'], ['/app/prazos', 'Prazos'],
  ['/app/documentos', 'Documentos'], ['/app/historico-precos', 'Histórico de preços'], ['/app/agentes/cotador', 'Cotador'], ['/app/agentes/sentinela', 'Sentinela'],
  ['/app/agentes', 'Agentes de IA'], ['/app/analise-mercado', 'Análise de mercado'], ['/app/analise-empresas', 'Análise de empresas'],
  ['/app/juridico/impugnacao', 'Jurídico (impugnação)'], ['/app/pregao-ao-vivo', 'Pregão ao Vivo'], ['/app/empresas', 'Empresas'], ['/app/avisos', 'Notificações'],
  ['/app/mentoria', 'Mentoria'], ['/app/metas', 'Metas e pontos'],
]
export const nomeTela = (l: string) => TELAS.find(([v]) => v === l)?.[1] ?? l

export interface ConfigEngajamento {
  ativo: boolean; ia_redige: boolean; revisao: boolean; tom: Tom; max_dia: number; dias: number[]
  manha: string | null; almoco: string | null; tarde: string | null; fim: string | null
  descanso_dias: number; reserva: boolean; orientacao: string | null; plano_ativo: boolean; rotina_pessoal?: boolean
}
export interface ModeloEngajamento { id: string; turno: Turno | 'qualquer'; gatilho: Gatilho; titulo: string; texto: string; link: string; ativo: boolean }
export interface RegraCliente { org_id: string; pausado: boolean; max_dia: number | null; orientacao: string | null }
export type Sinais = Record<string, string | number | boolean | null>
export interface TurnoPrevia { turno: Turno; hora: string; modelo?: string; gatilho?: Gatilho; prioridade?: number; titulo?: string; texto?: string; link?: string; ia?: { titulo: string; texto: string } | null }
export interface PreviaEngajamento { sinais: Sinais; turnos: TurnoPrevia[]; gatilhos: Gatilho[]; limite: number; pausado: boolean }
export interface MensagemPainel {
  id: string; org_id: string; cliente: string; turno: Turno; gatilho: Gatilho; modelo: string | null; titulo: string; texto: string; link: string
  status: 'rascunho' | 'revisao' | 'enviada' | 'descartada'; ia: boolean; lida: boolean; detalhe: string | null; criada_em: string; enviada_em: string | null
}
export interface PainelEngajamento {
  hoje: MensagemPainel[]
  dias: { dia: string; enviadas: number; lidas: number; clientes: number }[]
  clientes: { org_id: string; enviadas: number; lidas: number; ultima: string | null }[]
  turnos_hoje: { turno: Turno; feito_em: string }[]
}

/** Mesmo preenchimento do banco: sem nome, o vocativo sai da frase ("Bom dia, {nome}!" → "Bom dia!"). */
export function preencher(texto: string, s: Sinais) {
  let t = texto
  if (!s.nome) t = t.replace(/,\s*\{nome\}/g, '').replace(/\{nome\}\s*,\s*/g, '').replace(/\{nome\}\s*/g, '')
  t = t.replace(/\{(\w+)\}/g, (m, k: string) => (k in s ? String(s[k] ?? '') : m)).replace(/[ \t]{2,}/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** Sinais de exemplo para mostrar o modelo enquanto o master escreve. */
export const SINAIS_EXEMPLO: Sinais = {
  nome: 'Ana', empresa: 'Papelaria Ana', disputas_hoje: 1, disputas_amanha: 2, prazos_hoje: 1, oportunidades_novas: 6, oportunidades_pendentes: 12,
  oportunidades_semana: 23, documentos_vencendo: 1, documentos_vencidos: 0, processos_ativos: 4, dias_sem_abrir: 5, feitos_hoje: 3, feitos_ontem: 4,
  plano_feitas: 2, plano_total: 3, plano_faltam: 1, sequencia: 5, pontos: 340, pontos_hoje: 20, nivel: 'Competidor',
}

/** Variáveis escritas no modelo que não existem (provável erro de digitação). */
export const variaveisDesconhecidas = (texto: string) =>
  [...new Set([...texto.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => !VARIAVEIS.some(([v]) => v === k)))]

export const taxa = (lidas: number, enviadas: number) => (enviadas ? `${Math.round((lidas / enviadas) * 100)}%` : '—')

// ---------------------------------------------------------------- banco
async function rpc<T>(nome: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(nome, args)
  if (error) throw error
  return data as T
}
export const painelEngajamento = (dias = 7) => rpc<PainelEngajamento>('admin_engajamento_painel', { p_dias: dias })
export const previaEngajamento = (org: string) => rpc<PreviaEngajamento>('admin_engajamento_previa', { p_org: org })
export const rodarEngajamento = (turno: Turno | null, orgs: string[] | null = null) => rpc<number>('admin_engajamento_rodar', { p_turno: turno, p_orgs: orgs })
export const revisarEngajamento = (id: string, acao: 'aprovar' | 'descartar', titulo?: string, texto?: string) =>
  rpc<boolean>('admin_engajamento_revisar', { p_id: id, p_acao: acao, p_titulo: titulo ?? null, p_texto: texto ?? null })
