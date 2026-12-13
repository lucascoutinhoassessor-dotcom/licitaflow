// Avisos no app LicitaForce para Android (celular/android, Avisos.kt). O app entrega à página o token do Firebase
// deste aparelho (window.LFSite.tokenPush) e a página o registra na conta logada (api/push → push_inscricoes):
// daí em diante os avisos chegam como notificação do Android, com o app fechado e com o som do LicitaForce.
import { noAppNativo } from './pwa'

type PonteSite = {
  tokenPush?: () => string
  naoLidas?: (n: number) => void
  estadoNotificacoes?: () => string
  abrirAjustesNotificacoes?: () => void
}
export type EstadoNotificacoesAndroid = 'bloqueado' | 'indisponivel' | 'aguardando' | 'permitido' | 'app-antigo'
const ponte = () => (typeof window === 'undefined' ? undefined : (window as Window & { LFSite?: PonteSite }).LFSite)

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

async function postar(corpo: object, acesso: string, fetcher: typeof fetch) {
  const r = await fetcher('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${acesso}` }, body: JSON.stringify(corpo) })
  if (!r.ok) throw new Error('Falha ao registrar o aparelho')
}

/** Registra o aparelho; ao reabrir, renova uma inscrição que pode ter sido descartada pelo servidor. */
export async function registrarAppNativo(usuario: string, acesso: string, fetcher: typeof fetch = fetch) {
  const token = tokenDoApp()
  if (!token || (registrado === `${usuario}:${token}` && Date.now() - registradoEm < intervaloRegistro)) return false
  await postar({ acao: 'inscrever-app', token }, acesso, fetcher)
  registrado = `${usuario}:${token}`
  registradoEm = Date.now()
  return true
}

/** Ao sair da conta: o aparelho para de receber os avisos dela. */
export async function cancelarAppNativo(acesso: string, fetcher: typeof fetch = fetch) {
  const token = tokenDoApp()
  registrado = ''
  if (!token) return false
  await postar({ acao: 'cancelar-app', token }, acesso, fetcher)
  return true
}

export const esquecerRegistroApp = () => { registrado = '' }

/** Não lidas do sino: o app deixa na bandeja (e no número do ícone) só essa quantidade de notificações. */
export function avisarNaoLidasAoApp(n: number) {
  if (!noAppNativo() || !Number.isSafeInteger(n) || n < 0) return
  try { ponte()?.naoLidas?.(n) } catch { /* app antigo, sem a ponte */ }
}

let ultimoEnviado: number | null = null
let espera: ReturnType<typeof setTimeout> | null = null

/**
 * Fora do app (computador, navegador): avisa o app do celular desta conta quantas não lidas o sino tem, para a barra
 * e o número do ícone de lá seguirem o sino. O número é sempre o espelho do sino, nunca a soma dos aparelhos.
 * Só manda quando o número muda (e espera 2 s para juntar leituras seguidas).
 */
export function sincronizarCelular(n: number, acesso: () => Promise<string | null>, fetcher: typeof fetch = fetch, atraso = 2000) {
  if (noAppNativo() || !Number.isSafeInteger(n) || n < 0) return
  if (espera) clearTimeout(espera)
  espera = setTimeout(() => {
    espera = null
    if (ultimoEnviado === n) return
    void acesso().then(async (token) => {
      if (!token) return
      await postar({ acao: 'sincronizar-app', naoLidas: n }, token, fetcher)
      ultimoEnviado = n
    }).catch(() => { /* sem rede: na próxima mudança vai de novo */ })
  }, atraso)
}
