// Push dos apps Android do LicitaForce (Firebase Cloud Messaging), pela mesma porta do Web Push.
// O app grava o token dele em push_inscricoes com um endereço próprio (PREFIXO_APP + token), e todo o resto
// (quem tem push, canal de reserva, limpeza de aparelhos mortos) continua igual. Este módulo tem a mesma
// interface do pacote web-push: quem manda push importa daqui e o envio escolhe o caminho pelo endereço.
//
// Configuração (Vercel): FIREBASE_CONTA_SERVICO = JSON da conta de serviço do projeto Firebase
// (Configurações do projeto → Contas de serviço → Gerar nova chave privada), inteiro ou em base64.
import { createSign } from 'node:crypto'
import webpush from 'web-push'

/** Endereço que identifica um aparelho com o app (não é um serviço de push de navegador). */
export const PREFIXO_APP = 'https://licitaforce.com.br/push-app/'
export const ehDoApp = (endpoint) => typeof endpoint === 'string' && endpoint.startsWith(PREFIXO_APP)
/** Token do Firebase: letras, números, ':', '-' e '_'. */
export const tokenAppValido = (t) => typeof t === 'string' && /^[A-Za-z0-9:_-]{20,800}$/.test(t)

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

export function lerConta(valor) {
  if (!valor) return null
  try {
    const texto = valor.trim().startsWith('{') ? valor : Buffer.from(valor, 'base64').toString('utf8')
    const c = JSON.parse(texto)
    return c.client_email && c.private_key && c.project_id ? c : null
  } catch { return null }
}

let acesso = null // { token, ate, email }

/** Token de acesso OAuth da conta de serviço (válido por 1 h; guardado até faltarem 5 min). */
export async function tokenDeAcesso(conta, { fetcher = fetch, agora = Date.now() } = {}) {
  if (acesso && acesso.email === conta.client_email && acesso.ate > agora + 300_000) return acesso.token
  const s = Math.floor(agora / 1000)
  const cabeca = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const corpo = b64url(JSON.stringify({ iss: conta.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: s, exp: s + 3600 }))
  const assinatura = b64url(createSign('RSA-SHA256').update(`${cabeca}.${corpo}`).sign(conta.private_key))
  const r = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${cabeca}.${corpo}.${assinatura}` }), signal: AbortSignal.timeout(10000) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw Object.assign(new Error('Firebase recusou a conta de serviço'), { statusCode: 503 })
  acesso = { token: j.access_token, ate: agora + (Number(j.expires_in) || 3600) * 1000, email: conta.client_email }
  return acesso.token
}

/** Os campos do aviso viram dados (todos texto): o app monta a notificação com o som do LicitaForce. */
export function dadosDoPayload(payload) {
  let d = {}
  try { d = typeof payload === 'string' ? JSON.parse(payload) : payload ?? {} } catch { d = { texto: String(payload ?? '') } }
  const dados = {}
  for (const [k, v] of Object.entries(d)) if (v !== null && v !== undefined && typeof v !== 'object') dados[k] = String(v).slice(0, 1000)
  return dados
}

/** Manda para um aparelho com o app. Erros no formato do web-push (statusCode 410 = aparelho sumiu). */
export async function enviarApp(endpoint, payload, opcoes = {}, { env = process.env, fetcher = fetch } = {}) {
  const conta = lerConta(env.FIREBASE_CONTA_SERVICO)
  if (!conta) throw Object.assign(new Error('Push do app sem configuração (FIREBASE_CONTA_SERVICO)'), { statusCode: 503 })
  const token = endpoint.slice(PREFIXO_APP.length)
  const ttl = Math.max(0, Math.min(Number(opcoes.TTL) || 86400, 2419200))
  const r = await fetcher(`https://fcm.googleapis.com/v1/projects/${conta.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await tokenDeAcesso(conta, { fetcher })}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, data: dadosDoPayload(payload),
      // HIGH: o app mostra a mensagem como notificação (NORMAL ficava parado no modo soneca do Android). A sincronização
      // do número do ícone não mostra nada: vai NORMAL, para o Android não rebaixar o app por mensagens "invisíveis".
      android: { priority: opcoes.silencioso ? 'NORMAL' : 'HIGH', ttl: `${ttl}s` } } }),
    signal: AbortSignal.timeout(Number(opcoes.timeout) || 10000),
  })
  if (r.ok) return { statusCode: 201 }
  const j = await r.json().catch(() => ({}))
  const codigo = (j.error?.details ?? []).map((x) => x.errorCode).find(Boolean) ?? j.error?.status ?? ''
  // Token que não vale mais (app desinstalado, dados apagados): some da lista como uma inscrição morta.
  const morto = r.status === 404 || codigo === 'UNREGISTERED' || (r.status === 400 && codigo === 'INVALID_ARGUMENT' && /token/i.test(j.error?.message ?? ''))
  throw Object.assign(new Error(j.error?.message || `Firebase ${r.status}`), { statusCode: morto ? 410 : r.status, body: codigo })
}

/** Mesma interface do web-push: aparelhos com o app vão pelo Firebase; navegadores, pelo Web Push. */
const pushNativo = {
  ...webpush,
  generateVAPIDKeys: (...a) => webpush.generateVAPIDKeys(...a),
  setVapidDetails: (...a) => webpush.setVapidDetails(...a),
  sendNotification: (inscricao, payload, opcoes) => ehDoApp(inscricao?.endpoint)
    ? enviarApp(inscricao.endpoint, payload, opcoes)
    : webpush.sendNotification(inscricao, payload, opcoes),
}
export default pushNativo
