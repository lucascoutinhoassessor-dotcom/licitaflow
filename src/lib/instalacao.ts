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

async function appsRelacionados(): Promise<string[] | null> {
  const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<{ platform: string; url?: string; id?: string }[]> }
  try {
    const apps = await nav.getInstalledRelatedApps?.()
    if (!apps) return null
    return apps.filter(a => a.platform === 'webapp' && a.url).map(a => new URL(a.url!, location.href).pathname)
  } catch { return null }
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
