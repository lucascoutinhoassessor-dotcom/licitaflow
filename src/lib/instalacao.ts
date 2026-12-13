import { emAppInstalado } from './pwa'

/**
 * Os dois apps (LicitaForce e LicitaForce Master) moram no mesmo domínio. O escopo do app do usuário é "/",
 * que também cobre /master: com ele instalado, o Chrome não oferece o Master ("Abrir no app" no lugar de
 * "Instalar"). Por isso cada painel guarda a sua própria evidência e o master sabe quando o app do usuário
 * está "na frente".
 */
export type Painel = 'usuario' | 'master'

export const painelAtual = (): Painel => location.pathname.startsWith('/master') ? 'master' : 'usuario'
const chave = (painel: Painel = painelAtual()) => `lf-app-instalado-${painel}`
const manifestoDo = (painel: Painel) => painel === 'master' ? '/master.webmanifest' : '/manifest.webmanifest'

/** Qual app está aberto pelo ícone (public/pwa.js grava ao abrir); null no navegador comum. */
export function appAberto(): Painel | null {
  if (!emAppInstalado()) return null
  try {
    const valor = sessionStorage.getItem('lf-app-aberto')
    if (valor === 'master' || valor === 'usuario') return valor
  } catch { /* armazenamento indisponível */ }
  return painelAtual()
}

/** Evidência local de instalação; nunca é compartilhada com outros aparelhos da conta. */
export function instalacaoLembrada(painel: Painel = painelAtual()) {
  if (appAberto() === painel) return true
  try { return localStorage.getItem(chave(painel)) === '1' } catch { return false }
}

export function lembrarInstalacao(instalado: boolean, painel: Painel = painelAtual()) {
  try {
    if (instalado) localStorage.setItem(chave(painel), '1')
    else localStorage.removeItem(chave(painel))
  } catch { /* armazenamento indisponível */ }
}

type AppRelacionado = { platform: string; url?: string; id?: string }
async function listaRelacionados(): Promise<AppRelacionado[] | null> {
  const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<AppRelacionado[]> }
  try { return (await nav.getInstalledRelatedApps?.()) ?? null } catch { return null }
}

async function appsRelacionados(): Promise<string[] | null> {
  const apps = await listaRelacionados()
  if (!apps) return null
  return apps.filter(a => a.platform === 'webapp' && a.url).map(a => new URL(a.url!, location.href).pathname)
}

/** Pacote do app LicitaForce para Android (celular/android, sabor licitaforce). O Sentinela é outro app. */
export const PACOTE_ANDROID = 'br.com.licitaforce.app'
const CHAVE_NATIVO = 'lf-app-android'

/**
 * O app Android está instalado neste aparelho? O Chrome responde pelo manifesto (related_applications) e pela
 * declaração do próprio app (asset_statements); sem a API, vale a última resposta guardada.
 */
export async function appNativoInstalado(): Promise<boolean> {
  const apps = await listaRelacionados()
  if (apps) {
    const tem = apps.some(a => a.platform === 'play' && a.id === PACOTE_ANDROID)
    try { if (tem) localStorage.setItem(CHAVE_NATIVO, '1'); else localStorage.removeItem(CHAVE_NATIVO) } catch { /* sem armazenamento */ }
    return tem
  }
  try { return localStorage.getItem(CHAVE_NATIVO) === '1' } catch { return false }
}

/** Abre o app pelo link do Android; sem o app, o Chrome segue para o endereço no navegador. */
export function linkAbrirNoApp(caminho: string, origem = location.origin) {
  const url = new URL(caminho, origem)
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=${PACOTE_ANDROID};S.browser_fallback_url=${encodeURIComponent(url.href)};end`
}

const CHAVE_ADIADO = 'lf-app-android-adiado-v2'
const ADIAR_MS = 24 * 60 * 60 * 1000
/** O cliente fechou o aviso do app: volta a aparecer no dia seguinte (chave nova: o app de verdade chegou). */
export function avisoNativoAdiado(agora = Date.now()) {
  try {
    const em = Number(localStorage.getItem(CHAVE_ADIADO))
    return em > 0 && agora - em < ADIAR_MS
  } catch { return false }
}
export function adiarAvisoNativo(agora = Date.now()) {
  try { localStorage.setItem(CHAVE_ADIADO, String(agora)) } catch { /* sem armazenamento */ }
}

export async function appJaInstalado(painel: Painel = painelAtual()) {
  if (appAberto() === painel) { lembrarInstalacao(true, painel); return true }
  const apps = await appsRelacionados()
  if (apps?.includes(manifestoDo(painel))) lembrarInstalacao(true, painel)
  // Sem a API (ou quando ela falha) usa a última evidência guardada.
  return instalacaoLembrada(painel)
}

/** O app do usuário está instalado neste aparelho (e por isso o Chrome não oferece o Master). */
export async function appUsuarioInstalado() {
  if (appAberto() === 'usuario') return true
  const apps = await appsRelacionados()
  if (apps?.includes(manifestoDo('usuario'))) return true
  return instalacaoLembrada('usuario')
}
