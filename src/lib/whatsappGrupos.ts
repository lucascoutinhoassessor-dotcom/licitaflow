// WhatsApp com grupos automáticos (Master → WhatsApp e grupos). Fala com /api/push, ações "wpp_*" (só o master).
import { supabase } from '@/lib/supabase'

export interface ConfigWhatsapp {
  ativo: boolean; url: string | null; instancia: string; tem_chave: boolean; telefone_master: string | null
  numero_conectado: string | null; conectado_em: string | null; verificado_em: string | null
  criar_grupos: boolean; incluir_teste: boolean; enviar_engajamento: boolean; grupos_por_hora: number; nome_grupo: string; boas_vindas: string
}
export type StatusGrupo = 'pendente' | 'criado' | 'erro' | 'pausado' | 'removido'
export interface EmpresaWhatsapp {
  org: string; empresa: string; plano: string; suspensa: boolean; telefones: number; pessoas: number
  status: StatusGrupo | null; grupo: string | null; convite: string | null; nome_grupo: string | null; participantes: number
  erro: string | null; criado_em: string | null; ultima_mensagem: string | null
}
export interface EnvioWhatsapp { id: string; empresa: string; origem: string; status: string; texto: string; erro: string | null; quando: string }
export interface PainelWhatsapp { empresas: EmpresaWhatsapp[]; envios: EnvioWhatsapp[]; fila: number; enviadas_7d: number; erros_7d: number }
export interface Conexao { conectado: boolean; numero: string | null; nome: string | null; qr: string | null; codigo: string | null; existe: boolean; respostas?: 'ligada' | 'pc' | 'outra' | 'falha' | null
  situacao?: 'ok' | 'reconectado' | 'precisa_qr' | null }
export type OperacaoGrupo = 'criar' | 'sincronizar' | 'testar' | 'enviar' | 'pausar' | 'retomar' | 'remover' | 'visual'

async function chamar<T>(corpo: object): Promise<T> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta')
  const r = await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` }, body: JSON.stringify(corpo) })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json.error || 'Não foi possível concluir agora')
  return json as T
}

export const salvarConfigWhatsapp = (dados: Partial<Omit<ConfigWhatsapp, 'tem_chave'>> & { chave?: string; urlAnterior?: string | null }) => chamar<{ ok: true }>({ acao: 'wpp_salvar', ...dados })
export const statusWhatsapp = () => chamar<Conexao>({ acao: 'wpp_status' })
export const conectarWhatsapp = () => chamar<Conexao>({ acao: 'wpp_conectar' })
export const desconectarWhatsapp = () => chamar<{ ok: true }>({ acao: 'wpp_desconectar' })
export const testarWhatsappGrupos = (telefone: string) => chamar<{ ok: true }>({ acao: 'wpp_testar', telefone })
export const mandarParaTodos = (texto: string) => chamar<{ ok: true; grupos: number }>({ acao: 'wpp_todos', texto })
export const operarGrupo = (org: string, operacao: OperacaoGrupo, texto?: string) =>
  chamar<{ ok: true; participantes?: number; adicionados?: number }>({ acao: 'wpp_grupo', org, operacao, ...(texto ? { texto } : {}) })

export type RegraConsultora = {
  ativa: boolean; humano: boolean; limite: number; radar: boolean; documentos: boolean; processos: boolean; rotina: boolean
}
export const configurarConsultora = (org: string, grupo: string, config: RegraConsultora, previa?: string) =>
  chamar<{ texto?: string; ia?: boolean }>({ acao: 'wpp_consultora', org, grupo, ...config, previa })

export async function lerConfigWhatsapp() {
  const { data, error } = await supabase.from('whatsapp_config')
    .select('ativo,url,instancia,tem_chave,telefone_master,numero_conectado,conectado_em,verificado_em,criar_grupos,incluir_teste,enviar_engajamento,grupos_por_hora,nome_grupo,boas_vindas')
    .eq('id', true).maybeSingle()
  if (error) throw error
  return data as ConfigWhatsapp | null
}

export async function lerPainelWhatsapp() {
  const { data, error } = await supabase.rpc('admin_whatsapp_painel')
  if (error) throw error
  return data as PainelWhatsapp
}

/** 5521987654321 → (21) 98765-4321 */
export function celularLegivel(n: string | null) {
  const d = String(n ?? '').replace(/\D/g, '').replace(/^55/, '')
  if (d.length < 10) return n ?? ''
  return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`
}
