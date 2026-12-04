import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { CompraPNCP } from '@/lib/pncp'

export type TipoAviso = 'oportunidade' | 'dica' | 'meta' | 'mensagem'
export const TIPOS_AVISO: { id: TipoAviso; rotulo: string; ajuda: string }[] = [
  { id: 'oportunidade', rotulo: 'Oportunidade', ajuda: 'Um edital para os mentorados olharem. Mais fácil: abra o edital em Oportunidades e use "Enviar aos mentorados".' },
  { id: 'dica', rotulo: 'Dica', ajuda: 'Orientação prática: documento, estratégia de lance, cuidado com prazo.' },
  { id: 'meta', rotulo: 'Meta', ajuda: 'Um desafio para a semana ou o mês: propostas enviadas, processos novos.' },
  { id: 'mensagem', rotulo: 'Mensagem', ajuda: 'Recado geral: encontro, aviso, parabéns.' },
]
export const rotuloTipo = (t: string) => TIPOS_AVISO.find((x) => x.id === t)?.rotulo ?? 'Aviso'

export interface DadosOportunidade { orgao?: string; uf?: string; cidade?: string; valor?: number | null; abertura?: string | null; modalidade?: string }
export interface AvisoMentoria {
  id: string; tipo: TipoAviso; titulo: string; texto: string; link: string; pncp_controle: string | null
  dados: DadosOportunidade; criado_em: string; entregues?: number; lidos?: number; notificacao?: string | null
}
export interface Metricas {
  org_id: string; nome: string; entrou_em: string; avisos: number; lidos: number; oportunidades: number; aproveitadas: number
  processos: number; em_andamento: number; ganhos: number; perdidos: number; valor_ganho: number; ultimo_acesso: string | null
}
export interface GrupoMentor { id: string; nome: string; descricao: string; ativo: boolean; criado_em: string; mentor: string; membros: Metricas[]; avisos: AvisoMentoria[] }
export interface GrupoMentorado {
  id: string; nome: string; descricao: string; mentor: string; entrou_em: string
  eu: Omit<Metricas, 'org_id' | 'nome'> | null
  media: { participantes: number; processos: number; ganhos: number; aproveitadas: number; valor_ganho: number } | null
  avisos: AvisoMentoria[]
}

/** Quem pode mandar avisos: o master e os mentores cadastrados. Falha (migração ainda não aplicada) = não é mentor. */
export function useEhMentor() {
  return useQuery({
    queryKey: ['mentoria-eh-mentor'], staleTime: 300_000, retry: false,
    queryFn: async () => { const { data, error } = await supabase.rpc('is_mentor'); return !error && data === true },
  })
}

export function usePainelMentoria(ativo = true) {
  return useQuery({
    queryKey: ['mentoria-painel'], enabled: ativo,
    queryFn: async () => { const { data, error } = await supabase.rpc('mentoria_painel'); if (error) throw error; return (data ?? []) as GrupoMentor[] },
  })
}

export function useMinhaMentoria(org: string | undefined) {
  return useQuery({
    queryKey: ['mentoria-minha', org], enabled: !!org, staleTime: 60_000, retry: 1,
    queryFn: async () => { const { data, error } = await supabase.rpc('mentoria_minha', { p_org: org! }); if (error) throw error; return (data ?? []) as GrupoMentorado[] },
  })
}

export interface NovoAviso { grupo: string; tipo: TipoAviso; titulo: string; texto: string; link?: string; pncp?: string | null; dados?: DadosOportunidade }

/** Grava o aviso (entra no sino de cada empresa do grupo) e pede o push para os celulares/computadores. */
export async function enviarAviso(a: NovoAviso) {
  const { data, error } = await supabase.rpc('mentoria_enviar', {
    p_grupo: a.grupo, p_tipo: a.tipo, p_titulo: a.titulo.trim(), p_texto: a.texto.trim(), p_link: a.link?.trim() ?? '', p_pncp: a.pncp ?? null, p_dados: a.dados ?? {},
  })
  if (error) throw error
  const r = data as { aviso: string; organizacoes: number }
  const { data: s } = await supabase.auth.getSession()
  // O push é um extra: se falhar, o aviso já está no sino de todos.
  await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token}` }, body: JSON.stringify({ acao: 'mentoria', aviso: r.aviso }) }).catch(() => undefined)
  return r
}

export const rotaOportunidade = (controle: string) => {
  const m = controle.match(/^(\d{14})-\d-0*(\d+)\/(\d{4})$/)
  return m ? `/app/oportunidades/${m[1]}/${m[3]}/${m[2]}` : null
}

/** Aviso pronto a partir de um edital do PNCP: título curto, resumo e dados para o cartão do mentorado. */
export function avisoDaCompra(c: CompraPNCP) {
  const objeto = c.objetoCompra.replace(/\s+/g, ' ').trim()
  const titulo = `${c.modalidadeNome}: ${objeto}`.slice(0, 157) + (c.modalidadeNome.length + objeto.length + 2 > 157 ? '…' : '')
  const dados: DadosOportunidade = {
    orgao: c.orgaoEntidade.razaoSocial, uf: c.unidadeOrgao?.ufSigla, cidade: c.unidadeOrgao?.municipioNome,
    valor: c.valorTotalEstimado ?? null, abertura: c.dataEncerramentoProposta ?? null, modalidade: c.modalidadeNome,
  }
  return { titulo, dados, pncp: c.numeroControlePNCP, link: rotaOportunidade(c.numeroControlePNCP) ?? '' }
}

/** Taxa de vitória (ganhos ÷ disputas encerradas) em %, ou null sem disputas encerradas. */
export const taxaVitoria = (m: Pick<Metricas, 'ganhos' | 'perdidos'>) => (m.ganhos + m.perdidos ? Math.round((m.ganhos / (m.ganhos + m.perdidos)) * 100) : null)
export const taxaLeitura = (m: Pick<Metricas, 'avisos' | 'lidos'>) => (m.avisos ? Math.round((m.lidos / m.avisos) * 100) : null)

/** Sinal para o mentor: quem precisa de atenção (sem acesso há 7 dias ou lendo menos da metade dos avisos). */
export function precisaAtencao(m: Metricas, agora = Date.now()) {
  const semAcesso = !m.ultimo_acesso || agora - Date.parse(m.ultimo_acesso) > 7 * 86400_000
  const leitura = taxaLeitura(m)
  return semAcesso || (leitura !== null && m.avisos >= 2 && leitura < 50)
}

// ---------- Assistente (agente) do grupo e metas ----------
export type Indicador = 'processos' | 'propostas' | 'aproveitadas' | 'vitorias'
export const INDICADORES: { id: Indicador; rotulo: string }[] = [
  { id: 'processos', rotulo: 'Processos novos' },
  { id: 'propostas', rotulo: 'Propostas enviadas' },
  { id: 'aproveitadas', rotulo: 'Oportunidades do mentor nos processos' },
  { id: 'vitorias', rotulo: 'Vitórias' },
]
export const rotuloIndicador = (i: string) => INDICADORES.find((x) => x.id === i)?.rotulo ?? i
export const rotuloPeriodo = (p: string) => (p === 'semana' ? 'por semana' : 'por mês')

export interface ConfigAgente {
  grupo_id: string; ativo: boolean; nome: string; hora: number
  cobrar_oportunidades: boolean; cobrar_metas: boolean; cobrar_prazos: boolean; cobrar_inatividade: boolean; parabenizar: boolean
  dias_inatividade: number; canal_whatsapp: boolean; canal_email: boolean; ia_redigir: boolean; updated_at?: string
}
export interface Meta { id: string; titulo: string; indicador: Indicador; alvo: number; periodo: 'semana' | 'mes'; criada_em?: string; feito?: number; grupo_id?: string; empresas?: { org_id: string; nome: string; feito: number }[] }
export interface MensagemAgente { id: string; empresa: string; titulo: string; texto: string; status: 'rascunho' | 'enviada'; ia: boolean; criada_em: string; lida: boolean; itens: { chave: string }[] }
export interface PainelAgente { config: ConfigAgente | null; metas: Meta[]; mensagens: MensagemAgente[] }

export const COBRANCAS: { campo: keyof ConfigAgente; rotulo: string; ajuda: string }[] = [
  { campo: 'cobrar_oportunidades', rotulo: 'Oportunidades enviadas', ajuda: 'Cobra quem não colocou nos processos o edital que você mandou, enquanto as propostas estão abertas (a cada 2 dias).' },
  { campo: 'cobrar_metas', rotulo: 'Metas do grupo', ajuda: 'Mostra quanto falta: metas da semana na quarta e na sexta; do mês nos dias 10, 20 e 27.' },
  { campo: 'cobrar_prazos', rotulo: 'Prazos e disputas', ajuda: 'Disputa em 24 h, proposta com prazo em 48 h ainda em análise, documento vencendo em 7 dias e processo parado há 7 dias.' },
  { campo: 'cobrar_inatividade', rotulo: 'Inatividade', ajuda: 'Chama quem está há vários dias sem entrar no LicitaForce, lembrando os avisos não lidos.' },
  { campo: 'parabenizar', rotulo: 'Parabéns', ajuda: 'Comemora vitórias e metas batidas.' },
]
export const NOMES_COBRANCA: Record<string, string> = {
  disputa_proxima: 'Disputa em 24 h', proposta_prazo: 'Prazo da proposta', oportunidade_parada: 'Oportunidade parada', documento_vencendo: 'Documento vencendo',
  processo_parado: 'Processo parado', meta_pendente: 'Meta pendente', meta_batida: 'Meta batida', vitoria: 'Vitória', inatividade: 'Inatividade',
}

export function usePainelAgente(grupo: string) {
  return useQuery({
    queryKey: ['mentoria-agente', grupo],
    queryFn: async () => { const { data, error } = await supabase.rpc('mentoria_agente_painel', { p_grupo: grupo }); if (error) throw error; return data as PainelAgente },
  })
}

export function useMinhasMetas(org: string | undefined) {
  return useQuery({
    queryKey: ['mentoria-metas', org], enabled: !!org, staleTime: 60_000, retry: 1,
    queryFn: async () => { const { data, error } = await supabase.rpc('mentoria_minhas_metas', { p_org: org! }); if (error) throw error; return (data ?? []) as Meta[] },
  })
}

export function useMensagensAssistente(org: string | undefined) {
  return useQuery({
    queryKey: ['mentoria-assistente', org], enabled: !!org, staleTime: 60_000, retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.from('mentoria_agente_mensagens').select('id,grupo_id,titulo,texto,enviada_em').eq('org_id', org!).eq('status', 'enviada').order('enviada_em', { ascending: false }).limit(20)
      if (error) throw error
      return (data ?? []) as { id: string; grupo_id: string; titulo: string; texto: string; enviada_em: string }[]
    },
  })
}

/** % da meta (0–100). */
export const percentualMeta = (feito: number, alvo: number) => Math.min(100, Math.round((feito / Math.max(alvo, 1)) * 100))

// ---------- WhatsApp dos grupos (criados à mão pelo mentor; envio automático pela Z-API fica em espera) ----------
const SITE = 'https://licitaforce.com.br'
const CONVITE = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/

/** Mensagem no formato do WhatsApp: título em negrito, texto e o link completo do LicitaForce. */
export function textoWhatsapp(titulo: string, texto?: string | null, link?: string | null): string {
  const corpo = (texto ?? '').trim()
  const l = (link ?? '').trim()
  const endereco = !l ? '' : l.startsWith('https://') ? l : SITE + l
  return [`*${titulo.trim()}*`, corpo, endereco && `\n${endereco}`].filter(Boolean).join('\n').slice(0, 4000)
}

/** Abre o WhatsApp com a mensagem pronta; lá o mentor escolhe o grupo. */
export const linkCompartilharWhatsapp = (mensagem: string) => `https://wa.me/?text=${encodeURIComponent(mensagem)}`

/** Link de convite colado pelo mentor: tira o "?…" do final; null se não for de grupo do WhatsApp. */
export function normalizarConvite(bruto: string): string | null {
  const v = bruto.trim().split('?')[0]
  return CONVITE.test(v) ? v : null
}

/** Links dos grupos de WhatsApp (por empresa num grupo de mentoria, ou por grupo para o mentorado). */
export function useConvitesWhatsapp(filtro: { grupo?: string; org?: string }) {
  return useQuery({
    queryKey: ['mentoria-convites', filtro.grupo ?? '', filtro.org ?? ''], enabled: !!(filtro.grupo || filtro.org), staleTime: 60_000,
    queryFn: async () => {
      let q = supabase.from('mentoria_membros').select('grupo_id,org_id,whatsapp_convite').not('whatsapp_convite', 'is', null)
      if (filtro.grupo) q = q.eq('grupo_id', filtro.grupo)
      if (filtro.org) q = q.eq('org_id', filtro.org)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as { grupo_id: string; org_id: string; whatsapp_convite: string }[]
    },
  })
}
