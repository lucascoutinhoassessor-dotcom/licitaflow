// Notificações push neste aparelho (lado do cliente). O envio é feito por api/push.js.
import { supabase } from '@/lib/supabase'
import { emAppInstalado } from '@/lib/pwa'

export type EstadoPush = 'ativo' | 'inativo' | 'negado' | 'sem-suporte'

/**
 * Endereços antigos (marca LicitaFlow). O Chrome mostra o endereço dono da inscrição em cada notificação, então
 * push nunca é ativado neles: quem abre o app instalado pelo endereço antigo vê o aviso para instalar o novo.
 */
export const enderecoAntigoPush = () => typeof location !== 'undefined' && /^(?:licitaflow-(?:prod|master)|licitaforce-(?:app|master))\.vercel\.app$/.test(location.hostname)

export const pushSuportado = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !enderecoAntigoPush()

/** Avisa o rastreio do aparelho (RastreioAparelho) que a permissão ou a inscrição mudou. */
const avisarMudanca = () => { if (typeof window !== 'undefined') window.dispatchEvent?.(new Event('lf-push-mudou')) }

/** No iPhone o push só existe com o app instalado na Tela de Início. */
export const precisaInstalar = () =>
  typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) && !emAppInstalado()

/** Permissão e inscrição são estados diferentes: uma falha de rede não revoga a permissão. */
export const notificacoesPermitidas = () => typeof Notification !== 'undefined' && Notification.permission === 'granted'

export function devePedirNotificacoes(estado: EstadoPush, instalado: boolean) {
  if (notificacoesPermitidas() || estado === 'ativo') return false
  return estado === 'inativo' || estado === 'negado' || (estado === 'sem-suporte' && precisaInstalar() && !instalado)
}

export function chaveParaBytes(base64: string) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4)
  const bruto = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bruto, c => c.charCodeAt(0))
}

async function chamar(corpo: object) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta')
  const r = await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` }, body: JSON.stringify(corpo) })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json.error || 'Não foi possível concluir agora')
  return json
}

/**
 * O push mora no registro com o escopo do app do cliente instalado (/cliente/). No Android, só a notificação
 * mostrada por um serviço dentro do escopo do app é atribuída a ele e conta no número do ícone; com o serviço na
 * raiz ela sai como notificação do Chrome. O master e a landing usam este mesmo registro para o push.
 */
export const ESCOPO_PUSH = '/cliente/'
const doEscopoPush = (r?: ServiceWorkerRegistration | null) => (r && new URL(r.scope).pathname === ESCOPO_PUSH ? r : undefined)
/** Registro do push, se já existe (sem criar). */
export async function registroPushExistente() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined
  return doEscopoPush(await navigator.serviceWorker.getRegistration(ESCOPO_PUSH).catch(() => undefined))
}
async function registro() {
  return (await registroPushExistente()) || (await navigator.serviceWorker.register('/sw.js', { scope: ESCOPO_PUSH, updateViaCache: 'none' }))
}
/** Inscrição feita antes no registro da raiz (/), que o Android não atribui ao app instalado. */
async function inscricaoNaRaiz() {
  const regs = await navigator.serviceWorker.getRegistrations().catch(() => [] as readonly ServiceWorkerRegistration[])
  const raiz = regs.find((r) => new URL(r.scope).pathname === '/')
  return (await raiz?.pushManager?.getSubscription().catch(() => null)) ?? null
}

export async function estadoPush(): Promise<EstadoPush> {
  if (!pushSuportado()) return 'sem-suporte'
  if (Notification.permission === 'denied') return 'negado'
  const reg = await registroPushExistente()
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'ativo' : 'inativo'
}

/** Pede a permissão do sistema, inscreve o aparelho e mostra uma notificação de confirmação. */
export async function ativarPush(): Promise<EstadoPush> {
  if (!pushSuportado()) return 'sem-suporte'
  const permissao = await Notification.requestPermission()
  avisarMudanca()
  if (permissao !== 'granted') return permissao === 'denied' ? 'negado' : 'inativo'
  return inscreverPush(true)
}

/** Recupera a inscrição sem abrir o pedido de permissão nem exibir confirmação no login. */
async function inscreverPush(confirmar: boolean): Promise<EstadoPush> {
  const r = await fetch('/api/push', { cache: 'no-store' })
  if (!r.ok) throw new Error('Não foi possível ativar agora')
  const { chave } = await r.json()
  const reg = await registro()
  await esperarAtivo(reg)
  let sub = await reg.pushManager.getSubscription()
  // Inscrição feita com outra chave (ex.: chaves trocadas no servidor) não recebe nada: refaz.
  const atual = sub?.options.applicationServerKey
  if (sub && atual && btoa(String.fromCharCode(...new Uint8Array(atual))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== chave) { await sub.unsubscribe(); sub = null }
  sub = sub || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(chave) }))
  await chamar({ acao: 'inscrever', inscricao: sub.toJSON() })
  if (confirmar) reg.showNotification('Notificações ativadas', { body: 'Avisos das suas IAs e comunicados do LicitaForce chegam aqui, mesmo com o app fechado. Configure em Agentes de IA.', icon: '/icons/icone-192.png', badge: '/icons/badge-96.png', tag: 'licitaforce-ativado' }).catch(() => undefined)
  avisarMudanca()
  return 'ativo'
}

/**
 * Ao entrar: se este aparelho já está inscrito, regrava a inscrição para a conta atual (o servidor pode ter
 * apagado uma inscrição vencida, ou outra pessoa usou o aparelho). Não pede permissão nem mostra nada.
 */
export async function sincronizarPush(): Promise<EstadoPush> {
  if (enderecoAntigoPush()) { await largarInscricaoAntiga(); return 'sem-suporte' }
  const estado = await estadoPush()
  if (estado === 'inativo' && notificacoesPermitidas()) {
    const novo = await inscreverPush(false).catch(() => estado)
    if (novo === 'ativo') await largarInscricaoDaRaiz()
    return novo
  }
  if (estado !== 'ativo') return estado
  // Confere a chave antes de regravar: uma inscrição feita com a chave antiga do servidor é recusada (403) em
  // todo envio e o aparelho nunca recebia nada, mesmo com as notificações permitidas. inscreverPush refaz.
  const novo = await inscreverPush(false).catch(() => 'ativo' as EstadoPush)
  await largarInscricaoDaRaiz()
  return novo
}

/** Avisa quando o usuário muda a permissão de notificações nas configurações do navegador. */
export function observarPermissao(aoMudar: () => void) {
  let status: PermissionStatus | null = null
  let ativo = true
  const permissoes = typeof navigator !== 'undefined' ? navigator.permissions : undefined
  permissoes?.query({ name: 'notifications' as PermissionName }).then((s) => { if (ativo) { status = s; s.addEventListener('change', aoMudar) } }).catch(() => undefined)
  const visivel = () => { if (document.visibilityState === 'visible') aoMudar() }
  document.addEventListener('visibilitychange', visivel)
  window.addEventListener('focus', aoMudar)
  window.addEventListener('pageshow', aoMudar)
  return () => {
    ativo = false
    status?.removeEventListener('change', aoMudar)
    document.removeEventListener('visibilitychange', visivel)
    window.removeEventListener('focus', aoMudar)
    window.removeEventListener('pageshow', aoMudar)
  }
}

/** Espera o serviço do registro ficar ativo (o serviceWorker.ready só olha o registro que controla a página). */
async function esperarAtivo(reg: ServiceWorkerRegistration) {
  if (reg.active) return
  const sw = reg.installing || reg.waiting
  if (!sw) return
  await new Promise<void>((ok) => {
    const ver = () => { if (sw.state === 'activated' || sw.state === 'redundant') { sw.removeEventListener('statechange', ver); ok() } }
    sw.addEventListener('statechange', ver)
    ver()
  })
}

/** Depois de inscrito no escopo do app, a inscrição antiga da raiz sai (aqui e no servidor), sem push repetido. */
async function largarInscricaoDaRaiz() {
  const sub = await inscricaoNaRaiz()
  if (!sub) return
  await chamar({ acao: 'cancelar', endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}

/** Endereço antigo: cancela a inscrição deste aparelho (aqui e no servidor) sem pedir nada. */
async function largarInscricaoAntiga() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined)
  const sub = await reg?.pushManager?.getSubscription().catch(() => null)
  if (!sub) return
  await chamar({ acao: 'cancelar', endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}

export async function desativarPush() {
  await largarInscricaoDaRaiz()
  const reg = await registroPushExistente()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await chamar({ acao: 'cancelar', endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
  avisarMudanca()
}

export interface ErroPush { status: number; motivo: string }
export interface ResultadoTeste { aparelho: string; ok: boolean; status: number; motivo?: string }

export interface ResultadoAviso { enviados: number; falhas: number; erros?: ErroPush[]; motivo?: string; pessoas?: number; comAparelho?: number; voce?: 'fora' | 'com-aparelho' | 'sem-aparelho' }

/** Texto do resultado do push de um aviso, para o master: quem recebe, quem tem aparelho e a própria conta. */
export function explicarEnvioAviso(r: ResultadoAviso): { tipo: 'sucesso' | 'atencao'; titulo: string; detalhe?: string } {
  const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
  const voce = r.voce === 'sem-aparelho' ? 'Sua conta está entre os destinatários, mas não tem nenhum aparelho com notificações ativadas: abra o LicitaForce no celular e toque em Ativar no sino.' : undefined
  if (r.motivo) return { tipo: 'atencao', titulo: `Aviso publicado no painel. O push não saiu agora: ${r.motivo}.` }
  if (typeof r.pessoas === 'number' && !r.pessoas) return { tipo: 'atencao', titulo: 'Aviso publicado no painel. Nenhuma pessoa ativa nas empresas escolhidas para receber o push.' }
  const quem = typeof r.pessoas === 'number' ? ` ${plural(r.comAparelho ?? 0, 'pessoa', 'pessoas')} de ${r.pessoas} com notificações ativadas.` : ''
  if (!r.enviados && !r.falhas) return { tipo: 'atencao', titulo: `Aviso publicado no painel, mas ninguém recebeu o push:${quem || ' nenhum aparelho com notificações ativadas.'}`, detalhe: [voce, 'Quem não tem aparelho ativo vê o aviso só no sino (e por e-mail/WhatsApp, se marcado).'].filter(Boolean).join(' ') }
  const motivos = [...new Set((r.erros ?? []).map(x => explicarErroPush(x.status)))].join(' · ')
  if (r.falhas) return { tipo: 'atencao', titulo: `Aviso publicado. Push entregue a ${plural(r.enviados, 'aparelho', 'aparelhos')} e recusado em ${r.falhas}.${quem}`, detalhe: [motivos, voce].filter(Boolean).join(' · ') }
  return { tipo: voce ? 'atencao' : 'sucesso', titulo: `Aviso publicado e enviado por push para ${plural(r.enviados, 'aparelho', 'aparelhos')}.${quem}`, detalhe: voce }
}

/** Master: dispara o push de um aviso recém-publicado. */
export const enviarPushAviso = (aviso: string) => chamar({ acao: 'enviar', aviso }) as Promise<ResultadoAviso>

/** Manda uma notificação de teste para todos os aparelhos inscritos da conta logada. */
export const testarPush = () => chamar({ acao: 'testar' }) as Promise<{ enviados: number; falhas: number; removidos: number; resultados: ResultadoTeste[] }>

/** "Android · Chrome", "Windows · Edge"… a partir do user-agent gravado na inscrição. */
export function descreverAparelho(ua: string) {
  const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Aparelho'
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return nav ? `${so} · ${nav}` : so
}

/** Motivo de falha do serviço de push em português. */
export function explicarErroPush(status: number) {
  if (status === 404 || status === 410) return 'inscrição vencida (o aparelho saiu ou bloqueou); foi removida. Ative as notificações de novo nele'
  if (status === 403) return 'inscrição feita com uma chave antiga do servidor; foi removida e o aparelho se inscreve de novo sozinho quando abrir o LicitaForce'
  if (status === 413) return 'texto grande demais'
  if (status === 429) return 'muitos envios seguidos; tente em alguns minutos'
  if (status >= 500) return 'serviço de push do navegador fora do ar; tente de novo'
  return 'sem resposta do serviço de push'
}

/** Master: WhatsApp do canal de reserva (o token é cifrado no servidor e nunca volta ao navegador). */
export const salvarWhatsapp = (dados: { phone_id?: string; token?: string; template?: string; idioma?: string; ativo?: boolean }) => chamar({ acao: 'whatsapp_salvar', ...dados }) as Promise<{ ok: true }>
export const testarWhatsapp = (telefone: string) => chamar({ acao: 'whatsapp_testar', telefone }) as Promise<{ ok: true }>

/** Master: a IA redige, para cada cliente escolhido (null = todos os ativos, até 40), a mensagem pedida na instrução. */
export interface PreviaMensagemIA { org_id: string; nome: string; enviar: boolean; titulo?: string; texto?: string; link?: string; motivo?: string }
export const previaMensagensIA = (instrucao: string, orgs: string[] | null) =>
  chamar({ acao: 'ia_previa', instrucao, orgs }) as Promise<{ itens: PreviaMensagemIA[]; custo_usd: number }>

/** Master: prévia com a IA do que cada turno da IA de engajamento mandaria hoje a um cliente (nada é enviado). */
export const previaEngajamentoIA = (org: string) =>
  chamar({ acao: 'engajamento_previa', org }) as Promise<import('./iaEngajamento').PreviaEngajamento>
