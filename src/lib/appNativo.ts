// Avisos no app LicitaForce para Android (celular/android, Avisos.kt). O app entrega à página o token do Firebase
// deste aparelho (window.LFSite.tokenPush) e a página o registra na conta logada (api/push → push_inscricoes):
// daí em diante os avisos chegam como notificação do Android, com o app fechado e com o som do LicitaForce.
import { noAppNativo } from './pwa'
import { consultarComLimite } from './conexao'

type PonteSite = {
  tokenPush?: () => string
  estadoNotificacoes?: () => string
  abrirAjustesNotificacoes?: () => void
  sincronizarAvisos?: (json: string) => boolean
  limparAvisos?: () => void
}
export type EstadoNotificacoesAndroid = 'bloqueado' | 'indisponivel' | 'aguardando' | 'permitido' | 'app-antigo'
const ponte = () => (typeof window === 'undefined' ? undefined : (window as Window & { LFSite?: PonteSite }).LFSite)

export function sincronizarSinoDoApp(dados: { org: string; usuario: string; nome: string; naoLidas: number; consultadoEm: number; orgUnica: boolean }) {
  if (!noAppNativo()) return false
  try { return ponte()?.sincronizarAvisos?.(JSON.stringify(dados)) === true } catch { return false }
}

/** Token do aparelho ('' fora do app ou enquanto o Firebase não respondeu). */
export function tokenDoApp(): string {
  if (!noAppNativo()) return ''
  try { return String(ponte()?.tokenPush?.() ?? '') } catch { return '' }
}

/** Distingue a permissão do aparelho da inscrição no servidor e da entrega real. */
export function estadoNotificacoesDoApp(): EstadoNotificacoesAndroid | null {
  if (!noAppNativo()) return null
  try {
    const e = ponte()?.estadoNotificacoes?.()
    if (e === 'bloqueado' || e === 'indisponivel' || e === 'aguardando' || e === 'permitido') return e
  } catch { /* ponte de uma versão anterior/desconectada */ }
  return 'app-antigo'
}

export function abrirAjustesNotificacoesDoApp(): boolean {
  if (!noAppNativo()) return false
  try {
    const app = ponte()
    if (typeof app?.abrirAjustesNotificacoes !== 'function') return false
    app.abrirAjustesNotificacoes()
    return true
  } catch { return false }
}

const intervaloRegistro = 15 * 60_000
let registrado = ''
let registradoEm = 0

async function postar(corpo: object, acesso: string, fetcher: typeof fetch, signal?: AbortSignal) {
  const r = await consultarComLimite(sinal => fetcher('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${acesso}` }, body: JSON.stringify(corpo), signal: sinal }), signal)
  if (!r.ok) throw new Error('Falha ao registrar o aparelho')
}

/** Registra o aparelho; ao reabrir, renova uma inscrição que pode ter sido descartada pelo servidor. */
export async function registrarAppNativo(usuario: string, acesso: string, fetcher: typeof fetch = fetch, signal?: AbortSignal) {
  const token = tokenDoApp()
  if (!token || (registrado === `${usuario}:${token}` && Date.now() - registradoEm < intervaloRegistro)) return false
  await postar({ acao: 'inscrever-app', token }, acesso, fetcher, signal)
  if (signal?.aborted) return false
  registrado = `${usuario}:${token}`
  registradoEm = Date.now()
  return true
}

/** Ao sair da conta: o aparelho para de receber os avisos dela. */
export async function cancelarAppNativo(acesso: string, fetcher: typeof fetch = fetch) {
  try { if (noAppNativo()) ponte()?.limparAvisos?.() } catch { /* app antigo */ }
  const token = tokenDoApp()
  registrado = ''
  if (!token) return false
  await postar({ acao: 'cancelar-app', token }, acesso, fetcher)
  return true
}

export const esquecerRegistroApp = () => { registrado = '' }

/** Falha transitória não pode deixar o aparelho sem inscrição até o próximo login. */
export function acompanharRegistroApp(usuario: string, acesso: string, fetcher: typeof fetch = fetch) {
  if (!noAppNativo()) return () => {}
  const controlador = new AbortController()
  let pendente = false
  let relogio: ReturnType<typeof setTimeout> | undefined
  const tentar = async () => {
    if (pendente || controlador.signal.aborted) return
    clearTimeout(relogio)
    pendente = true
    try { await registrarAppNativo(usuario, acesso, fetcher, controlador.signal) }
    catch { /* conserva a conta e tenta novamente, inclusive depois de voltar a rede */ }
    finally {
      pendente = false
      if (!controlador.signal.aborted) relogio = setTimeout(() => void tentar(), 30_000)
    }
  }
  const retomar = () => { void tentar() }
  for (const evento of ['lf-app-token', 'online', 'focus']) window.addEventListener(evento, retomar)
  void tentar()
  return () => {
    controlador.abort()
    clearTimeout(relogio)
    for (const evento of ['lf-app-token', 'online', 'focus']) window.removeEventListener(evento, retomar)
  }
}
