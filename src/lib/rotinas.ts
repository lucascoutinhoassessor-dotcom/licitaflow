import { supabase } from './supabase'

/** Uma rotina agendada (pg_cron) como o banco devolve em master_rotinas(). */
export interface Rotina {
  nome: string
  agenda: string
  ativo: boolean
  ultima_inicio: string | null
  ultima_fim: string | null
  ultimo_status: string | null
  ultima_mensagem: string | null
  execucoes_24h: number
  falhas_24h: number
  ultima_falha: string | null
  mensagem_falha: string | null
}
export interface SentinelaStatus {
  ativa: boolean
  vigiados: number
  verificados_24h: number
  nunca_verificados: number
  atrasados: number
  com_falha: number
  ultima_verificacao: string | null
  ultimo_erro: string | null
  eventos_24h: number
  eventos_7d: number
  ultimo_evento: string | null
}
export interface RotinasStatus {
  coleta?: {
    bytes:number; limite:number|null; alertas:string[]; pagina_pncp:string|null
    filas:{tipo:string;pendentes:number;erros:number;esgotados:number;tentativa:string|null;sucesso:string|null}[]
    cargas:{base:string;automatico:boolean;tentativa:string|null;confirmada:string|null;atualizado_ate:string|null;linhas:number;falhas:number;pendentes:number}[]
  }
  gerado_em: string
  rotinas: Rotina[] | null
  sentinela?: SentinelaStatus
  catalogo?: { itens: number; atualizado_em: string | null; carga_concluida_em?: string | null; erro?: string | null }
  contratos?: { ativa: boolean; ultima_coleta_em: string | null; dia_mais_recente: string | null; paginas_pendentes: number; paginas_com_erro: number; erro: string | null }
  fornecedores?: { empresas: number; atualizado_em: string | null; contrato_mais_recente: string | null }
}

export async function lerRotinas(): Promise<RotinasStatus> {
  const { data, error } = await supabase.rpc('master_rotinas')
  if (error) throw error
  return data as RotinasStatus
}

export type BasesPublicadas = typeof __BASES_ESTATICAS__
/** Datas das bases da publicação atual do site (a aba aberta pode ser de uma publicação anterior). */
export async function lerBasesPublicadas(fetcher: typeof fetch = fetch): Promise<BasesPublicadas> {
  try {
    const r = await fetcher('/bases-estaticas.json', { cache: 'no-store' })
    const j = r.ok ? await r.json() : null
    if (j && typeof j === 'object' && 'mercado' in j && 'pca' in j) return j as BasesPublicadas
  } catch { /* usa as datas do build desta aba */ }
  return __BASES_ESTATICAS__
}

export interface CargaMercadoBase { base: 'homologadas' | 'pca'; ultimo_sucesso: string | null; atualizado_ate: string | null; linhas: number | null }
/** Cargas dinâmicas (fila do banco) de homologações e contratações futuras; vazio se a fila não existir. */
export async function lerCargasMercado(): Promise<CargaMercadoBase[]> {
  const { data, error } = await supabase.rpc('admin_dados_mercado_status')
  if (error || !Array.isArray(data?.bases)) return []
  return data.bases as CargaMercadoBase[]
}
/** A data mais recente entre a publicada no site e a carga confirmada no banco. */
export function maisRecente(...datas: (string | null | undefined)[]) {
  return datas.filter((d): d is string => !!d && Number.isFinite(Date.parse(d))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
}

export type Situacao = 'ok' | 'atencao' | 'falha' | 'neutro'

/** Nome e explicação de cada rotina da plataforma. */
export const ROTINAS: Record<string, { nome: string; explica: string }> = {
  'licitaforce-mercado-rodada': { nome:'Homologações parciais', explica:'Consulta os arquivos oficiais da SEGES.' },
  'licitaforce-pca-rodada': { nome:'Planos de contratações', explica:'Consulta uma amostra de órgãos e exercícios no PNCP.' },
  'licitaflow-coleta-oportunidades': { nome:'Índice de reserva e Radar', explica:'Atualiza o índice PostgreSQL e a fila de itens desertos.' },
  'licitaforce-auditoria-base': { nome:'Auditoria das bases', explica:'Verifica atrasos e falhas e avisa o Master.' },
  'licitaflow-sentinela': { nome: 'Sentinela', explica: 'Confere no PNCP os editais dos processos em andamento e avisa as mudanças.' },
  'licitaflow-sentinela-email': { nome: 'E-mail da Sentinela', explica: 'Coloca na fila os e-mails das mudanças encontradas pela Sentinela.' },
  'licitaflow-turso-coleta': { nome: 'Coleta de editais (Oportunidades)', explica: 'Busca editais novos e atualizados no PNCP para a base de Oportunidades.' },
  'licitaflow-catalogo-precos': { nome: 'Catálogo de materiais e serviços', explica: 'Mantém o catálogo do Compras.gov usado no Histórico de preços e no Cotador.' },
  'licitaflow-coleta-contratos': { nome: 'Contratos e fornecedores', explica: 'Lê os contratos publicados no PNCP e atualiza o resumo de cada fornecedor.' },
  'licitaflow-radar': { nome: 'Radar', explica: 'Recomenda editais para cada empresa uma vez por dia.' },
  'licitaflow-termometro': { nome: 'Termômetro (semanal)', explica: 'Resumo semanal do mercado de cada cliente.' },
  'licitaflow-termometro-federal': { nome: 'Termômetro federal', explica: 'Carga diária de resultados federais do Termômetro.' },
  'licitaflow-lembretes': { nome: 'Lembretes e notificações', explica: 'Entrega e-mails e avisos de prazos, tarefas e Sentinela.' },
  'licitaflow-push-agendado': { nome: 'Avisos agendados', explica: 'Envia os avisos programados pelo master.' },
  'licitaflow-push-agentes': { nome: 'Avisos dos agentes', explica: 'Notificações no celular dos agentes de IA.' },
  'licitaflow-pecas-juridicas': { nome: 'Peças jurídicas', explica: 'Gera as peças pedidas no Jurídico.' },
  'licitaflow-juridico-federal': { nome: 'Jurídico: fontes federais', explica: 'Atualiza as fontes federais usadas pelo Jurídico.' },
  'licitaflow-mensagens-ia': { nome: 'Mensagens com IA', explica: 'Mensagens automáticas de engajamento.' },
  'licitaflow-mentoria-agente': { nome: 'Mentoria', explica: 'Agente de mentoria dos clientes.' },
  'licitaflow-quadro-recomendacoes': { nome: 'Quadro informativo', explica: 'Recomendações do quadro informativo.' },
  'licitaflow-rotina-cobranca': { nome: 'Cobrança', explica: 'Rotina diária de assinaturas e cobranças.' },
  'licitaflow-limpeza-catalogo': { nome: 'Limpeza do catálogo', explica: 'Remove dados velhos para o banco não crescer.' },
  'licitaflow-limpeza-historico-cron': { nome: 'Limpeza do histórico de rotinas', explica: 'Guarda só o último dia de execuções.' },
  'licitaflow-pav-registros-limpeza': { nome: 'Limpeza do Pregão ao vivo', explica: 'Remove registros antigos do Pregão ao vivo.' },
}
export const nomeRotina = (id: string) => ROTINAS[id]?.nome ?? id.replace(/^licitaflow-/, '').replace(/-/g, ' ')

/** Intervalo esperado entre execuções, em minutos, a partir da agenda do pg_cron. null = não dá para saber. */
export function intervaloMinutos(agenda: string): number | null {
  const s = agenda.trim().match(/^(\d+)\s+seconds?$/)
  if (s) return Math.max(Number(s[1]) / 60, 0.5)
  const p = agenda.trim().split(/\s+/)
  if (p.length !== 5) return null
  const [min, hora, dia, mes, semana] = p
  if (dia !== '*' || mes !== '*') return null
  if (semana !== '*') return 7 * 1440
  if (hora === '*') {
    if (min === '*') return 1
    const passo = min.match(/^\*\/(\d+)$/)
    if (passo) return Number(passo[1])
    return /^\d+$/.test(min) ? 60 : null
  }
  return 1440
}

/** Em minutos, a agenda dita em português. */
export function textoAgenda(agenda: string): string {
  const [minuto, horas] = agenda.split(' ')
  if (/^\d+(,\d+)+$/.test(horas) && /^\d+$/.test(minuto)) {
    return horas.split(',').map(h => String((Number(h)+21)%24).padStart(2,'0')+':'+minuto.padStart(2,'0')).sort().join(', ')+' (Brasília)'
  }
  const m = intervaloMinutos(agenda)
  if (m === null) return agenda
  if (m < 1) return `a cada ${Math.round(m * 60)} s`
  if (m === 1) return 'a cada minuto'
  if (m < 60) return `a cada ${m} min`
  if (m === 60) return 'de hora em hora'
  if (m === 1440) {
    const [min, hora] = agenda.trim().split(/\s+/)
    const h = /^\d+$/.test(hora) ? `${String((Number(hora) + 21) % 24).padStart(2, '0')}:${min.padStart(2, '0')}` : null
    return h ? `todo dia às ${h} (Brasília)` : 'todo dia'
  }
  if (m === 7 * 1440) return 'uma vez por semana'
  return agenda
}

/**
 * Situação de uma rotina. O histórico do pg_cron guarda só o último dia: uma rotina semanal sem execução registrada
 * fica neutra. Parada = sem execução há mais de três intervalos (mínimo de 20 minutos; 26 h para as diárias).
 */
export function avaliarRotina(r: Rotina, agora = Date.now()): { situacao: Situacao; texto: string } {
  if (!r.ativo) return { situacao: 'atencao', texto: 'Desligada' }
  const int = intervaloMinutos(r.agenda)
  const ultima = r.ultima_inicio ? Date.parse(r.ultima_inicio) : NaN
  const limite = int === null ? null : int >= 1440 ? (int === 1440 ? 26 * 60 : null) : Math.max(int * 3, 20)
  if (!Number.isFinite(ultima)) {
    return limite === null ? { situacao: 'neutro', texto: 'Sem execução no último dia' } : { situacao: 'falha', texto: 'Nenhuma execução registrada' }
  }
  if (limite !== null && agora - ultima > limite * 60_000) return { situacao: 'falha', texto: 'Parada: não roda há muito tempo' }
  if (r.ultimo_status === 'failed') return { situacao: 'falha', texto: 'A última execução falhou' }
  if (r.falhas_24h > 0) return { situacao: 'atencao', texto: `${r.falhas_24h} falha(s) nas últimas 24 h` }
  if (r.ultimo_status === 'running' || r.ultimo_status === 'starting') return { situacao: 'ok', texto: 'Rodando agora' }
  return { situacao: 'ok', texto: 'Funcionando' }
}

/** Situação da Sentinela, com uma frase para o master. */
export function avaliarSentinela(s: SentinelaStatus, rotina?: Rotina): { situacao: Situacao; texto: string } {
  if (!s.ativa) return { situacao: 'falha', texto: 'A Sentinela está desligada no banco.' }
  if (rotina) {
    const r = avaliarRotina(rotina)
    if (r.situacao === 'falha') return { situacao: 'falha', texto: `A rotina da Sentinela está com problema: ${r.texto.toLowerCase()}.` }
  }
  if (!s.vigiados) return { situacao: 'neutro', texto: 'Nenhum processo em andamento com edital do PNCP para vigiar agora.' }
  const parte = `${s.verificados_24h} de ${s.vigiados} edital(is) conferido(s) nas últimas 24 h`
  if (s.atrasados > 0 && s.atrasados >= Math.max(1, Math.ceil(s.vigiados / 2))) return { situacao: 'falha', texto: `Atrasada: ${s.atrasados} edital(is) com a conferência vencida há mais de 1 h. ${parte}.` }
  if (s.atrasados > 0 || s.com_falha > 0) return { situacao: 'atencao', texto: `Funcionando, com pendências: ${[s.atrasados && `${s.atrasados} atrasado(s)`, s.com_falha && `${s.com_falha} com erro na última leitura`].filter(Boolean).join(', ')}. ${parte}.` }
  return { situacao: 'ok', texto: `Funcionando: ${parte}.` }
}

/** Base com data: em dia até `dias` sem atualização; depois, atenção; com o dobro, falha. */
export function avaliarData(data: string | null | undefined, dias: number, agora = Date.now()): Situacao {
  if (!data) return 'falha'
  const t = Date.parse(data.length === 10 ? `${data}T12:00:00-03:00` : data)
  if (!Number.isFinite(t)) return 'falha'
  const idade = (agora - t) / 86_400_000
  return idade <= dias ? 'ok' : idade <= dias * 2 ? 'atencao' : 'falha'
}

/** Quantos problemas mostrar no selo do menu (falhas de rotina e da Sentinela). */
export function contarProblemas(s: RotinasStatus | undefined): number {
  if (!s) return 0
  const rotinas = s.rotinas ?? []
  let n = rotinas.filter((r) => avaliarRotina(r).situacao === 'falha').length
  if (s.sentinela) {
    const sent = avaliarSentinela(s.sentinela, rotinas.find((r) => r.nome === 'licitaflow-sentinela'))
    if (sent.situacao === 'falha' && !rotinas.some((r) => r.nome === 'licitaflow-sentinela' && avaliarRotina(r).situacao === 'falha')) n++
  }
  return n + (s.coleta?.alertas.length ?? 0)
}

/** Coletor de editais (Turso): a mesma consulta de Master → Integrações. */
export interface EstadoTurso {
  configurado:boolean; coletaAgendada:boolean; ultimaColeta?:string|null; editais?:number; abertos?:number; bloqueado?:boolean; erro?:string
  historicoCompletoEm?:string|null; pausadoAte?:string|null; cargaCompletaEm?:string|null; contadoEm?:string|null
  cota?:{ nivel:string; usoLeituras:number; usoEscritas:number }
  cobertura?:{total:number; com:number; em:string}
  cursores?:{modalidade:number;cursor:string|null}[]
  auditoria?:{
    tentativa:string; sucesso:string|null; escrita:string|null; ultimaPublicacao:string|null; dia:string
    hoje:Record<string,number>
    modalidades: Record<string,{dia:string;pagina:number;total:number;fim:string|null}>
    incidentes:{em:string;etapa:string;tipo:string}[]
  }
  reparo?:{periodo:string; modalidade:number; estado:string; dia:string; pagina:number; paginas:number; gravados:number; falhas:number; tentarEm?:string}
}
export function saudeEditais(t?:EstadoTurso, agora=Date.now()): {texto:string; situacao:Situacao} {
  if (!t?.configurado || t.erro || t.bloqueado) return {texto:'Integração indisponível',situacao:'falha'}
  if (!t.coletaAgendada || t.cota?.nivel==='parado' || Date.parse(t.pausadoAte??'')>agora) return {texto:'Pausado',situacao:'atencao'}
  const a=t.auditoria
  if (!a?.sucesso || agora-Date.parse(a.sucesso)>30*60000) return {texto:'Atualização atrasada ou sem confirmação',situacao:'falha'}
  if (t.reparo?.estado==='falha') return {texto:'Falha na recuperação',situacao:'falha'}
  if (!t.historicoCompletoEm || !t.cargaCompletaEm || agora-Date.parse(t.cargaCompletaEm)>86400000 ||
      !t.cobertura || t.cobertura.com<t.cobertura.total || Object.keys(a.modalidades).length<13 ||
      Object.values(a.modalidades).some(m=>!m.fim || agora-Date.parse(m.fim)>1800000) ||
      a.incidentes.some(i=>agora-Date.parse(i.em)<900000)) return {texto:'Cobertura parcial',situacao:'atencao'}
  return {texto:'Atualizado no escopo monitorado',situacao:'ok'}
}
export async function lerSituacaoTurso(): Promise<EstadoTurso> {
  const { data } = await supabase.auth.getSession()
  const r = await fetch('/api/oportunidades?acao=turso-situacao', { headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` } })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(j?.error ?? 'Não foi possível consultar o coletor de editais agora.')
  return j
}
