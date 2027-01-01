import { fetchComSessao } from './supabase'

export type EstadoItem = 'ok' | 'atencao' | 'falha'
export interface ItemConfig { id: string; area: string; titulo: string; estado: EstadoItem; detalhe: string; correcao: string | null; link: string | null }
export interface MigracaoProblema { arquivo: string; estado: 'pendente' | 'parcial'; faltando: string[]; mais: number; total: number }
export interface Diagnostico {
  modo: 'completo' | 'parcial'
  verificado_em: string
  migracoes: { total: number; aplicadas: number; sem_verificacao: number; problemas: MigracaoProblema[] }
  plano: { aplicar: string[]; bloqueio: string | null }
  configuracoes: ItemConfig[]
  resumo: { falhas: number; atencao: number }
}
export interface Correcao { em: string; resultados: { arquivo: string; ok: boolean; erro?: string; ms: number }[]; restantes: number; bloqueio: string | null; origem?: string }
export interface ConfigSaude {
  tabela: boolean
  chave: { origem: 'painel' | 'vercel'; final: string; recusada?: boolean } | null
  autocorrecao: boolean
  ref: string | null
  verificado_em: string | null
  corrigido_em: string | null
  correcao: Correcao | null
  faltas: { objeto: string; em: string; vezes: number }[]
}
export interface RespostaSaude { config: ConfigSaude; diagnostico: Diagnostico; correcao: Correcao | null }

/** Ações da saúde do sistema no servidor (/api/usuarios). */
export async function acaoSaude<T = RespostaSaude>(acao: string, dados: Record<string, unknown> = {}): Promise<T> {
  const r = await fetchComSessao('/api/usuarios', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...dados, acao }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Não foi possível verificar agora.')
  return j as T
}

const TIPOS: Record<string, string> = { t: 'tabela', c: 'coluna', f: 'função', i: 'índice', g: 'gatilho', p: 'regra de acesso', k: 'restrição' }

/** "t:public.oportunidade_anotacoes" → "tabela oportunidade_anotacoes"; "g:public.x.y" → "gatilho y (em x)". */
export function descreverObjeto(chave: string): string {
  const [tipo, resto = ''] = chave.split(/:(.*)/s)
  const partes = resto.replace(/^public\./, '').split('.')
  const nome = TIPOS[tipo] ?? 'objeto'
  if (tipo === 'c') return `${nome} ${partes.join('.')}`
  if (['g', 'p', 'k'].includes(tipo) && partes.length > 1) return `${nome} ${partes.at(-1)} (em ${partes.slice(0, -1).join('.')})`
  return `${nome} ${partes.join('.')}`
}

/** "20261206160000_edital_ferramentas_anotacoes.sql" → { data: "06/12/2026", nome: "edital ferramentas anotacoes" }. */
export function nomeMigracao(arquivo: string): { data: string; nome: string } {
  const m = arquivo.match(/^(\d{4})(\d{2})(\d{2})\d*_(.+)\.sql$/)
  if (!m) return { data: '', nome: arquivo }
  return { data: `${m[3]}/${m[2]}/${m[1]}`, nome: m[4].replace(/_/g, ' ') }
}

/** Funções do app que dependem de cada tabela, para o master saber o que está parado. */
const IMPACTO: Record<string, string> = {
  oportunidade_anotacoes: 'Anotações da equipe nas oportunidades e processos',
  documento_anotacoes: 'Grifos e notas no leitor de PDF',
  ia_fornecedores_buscas: 'Fornecedores com IA e cotação personalizada',
  plataforma_saude: 'Chave de acesso e correção automática desta página',
  mensagens_ia_rascunhos: 'Mensagens da IA aos clientes',
  pav_sessoes: 'Pregão ao Vivo e vigia do chat',
  pav_registros: 'Registro do Pregão ao Vivo por cliente (master)',
  pav_ajustes: 'Ajuste fino da máquina de lances (master)',
  radar_sugestoes: 'Radar',
  sentinela_eventos: 'Sentinela',
}
export function impactoDaMigracao(m: Pick<MigracaoProblema, 'faltando'>): string[] {
  const nomes = new Set(m.faltando.map((k) => k.slice(2).replace(/^public\./, '').split('.')[0]))
  return [...new Set([...nomes].map((n) => IMPACTO[n]).filter(Boolean))]
}
