// Avisos no app LicitaForce para Android (celular/android, Avisos.kt). O app entrega à página o token do Firebase
// deste aparelho (window.LFSite.tokenPush) e a página o registra na conta logada (api/push → push_inscricoes):
// daí em diante os avisos chegam como notificação do Android, com o app fechado e com o som do LicitaForce.
import { noAppNativo } from './pwa'

type PonteSite = { tokenPush?: () => string; naoLidas?: (n: number) => void }
const ponte = () => (typeof window === 'undefined' ? undefined : (window as Window & { LFSite?: PonteSite }).LFSite)

/** Token do aparelho ('' fora do app ou enquanto o Firebase não respondeu). */
export function tokenDoApp(): string {
  if (!noAppNativo()) return ''
  try { return String(ponte()?.tokenPush?.() ?? '') } catch { return '' }
}

let registrado = ''

async function postar(corpo: object, acesso: string, fetcher: typeof fetch) {
  const r = await fetcher('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${acesso}` }, body: JSON.stringify(corpo) })
  if (!r.ok) throw new Error('Falha ao registrar o aparelho')
}

/** Registra este aparelho na conta (uma vez por conta e token). */
export async function registrarAppNativo(usuario: string, acesso: string, fetcher: typeof fetch = fetch) {
  const token = tokenDoApp()
  if (!token || registrado === `${usuario}:${token}`) return false
  await postar({ acao: 'inscrever-app', token }, acesso, fetcher)
  registrado = `${usuario}:${token}`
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
