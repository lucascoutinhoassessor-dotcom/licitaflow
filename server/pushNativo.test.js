import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { dadosDoPayload, ehDoApp, enviarApp, lerConta, PREFIXO_APP, tokenAppValido } from './pushNativo.js'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const conta = { client_email: 'push@exemplo.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), project_id: 'licitaforce-teste' }
const env = { FIREBASE_CONTA_SERVICO: Buffer.from(JSON.stringify(conta)).toString('base64') }

function fetcherCom(respostaFcm) {
  const pedidos = []
  const fetcher = async (url, op) => {
    pedidos.push({ url, op })
    if (url.startsWith('https://oauth2.googleapis.com/')) return { ok: true, json: async () => ({ access_token: 'acesso-1', expires_in: 3600 }) }
    return respostaFcm
  }
  return { fetcher, pedidos }
}

describe('push do app Android (Firebase)', () => {
  it('reconhece o endereço e o token do app', () => {
    expect(ehDoApp(PREFIXO_APP + 'abc')).toBe(true)
    expect(ehDoApp('https://fcm.googleapis.com/fcm/send/x')).toBe(false)
    expect(tokenAppValido('dQw4w9WgXcQ:APA91b' + 'x'.repeat(140))).toBe(true)
    expect(tokenAppValido('curto')).toBe(false)
    expect(tokenAppValido('a'.repeat(30) + '/../')).toBe(false)
  })

  it('lê a conta de serviço em JSON ou base64', () => {
    expect(lerConta(JSON.stringify(conta))?.project_id).toBe('licitaforce-teste')
    expect(lerConta(env.FIREBASE_CONTA_SERVICO)?.client_email).toBe(conta.client_email)
    expect(lerConta('{}')).toBeNull()
    expect(lerConta('')).toBeNull()
  })

  it('manda só dados de texto para o app montar a notificação', () => {
    expect(dadosDoPayload(JSON.stringify({ titulo: 'Sessão', texto: 'Abriu', id: 3, extra: { a: 1 }, nada: null })))
      .toEqual({ titulo: 'Sessão', texto: 'Abriu', id: '3' })
  })

  it('envia pela API do Firebase com prioridade alta', async () => {
    const { fetcher, pedidos } = fetcherCom({ ok: true, json: async () => ({ name: 'm/1' }) })
    const r = await enviarApp(PREFIXO_APP + 'tok123', JSON.stringify({ titulo: 'Oi', url: '/app' }), { urgency: 'high', TTL: 60 }, { env, fetcher })
    expect(r.statusCode).toBe(201)
    const envio = pedidos.find((p) => p.url.includes('fcm.googleapis.com'))
    expect(envio.url).toBe('https://fcm.googleapis.com/v1/projects/licitaforce-teste/messages:send')
    expect(envio.op.headers.Authorization).toBe('Bearer acesso-1')
    expect(JSON.parse(envio.op.body)).toEqual({ message: { token: 'tok123', data: { titulo: 'Oi', url: '/app' }, android: { priority: 'HIGH', ttl: '60s' } } })
  })

  it('sincronização do número do ícone vai com prioridade normal', async () => {
    const { fetcher, pedidos } = fetcherCom({ ok: true, json: async () => ({ name: 'm/2' }) })
    await enviarApp(PREFIXO_APP + 'tok123', JSON.stringify({ tipo: 'sincronizar', nao_lidas: 2 }), { TTL: 60, silencioso: true }, { env, fetcher })
    const envio = pedidos.find((p) => p.url.includes('fcm.googleapis.com'))
    expect(JSON.parse(envio.op.body).message).toEqual({ token: 'tok123', data: { tipo: 'sincronizar', nao_lidas: '2' }, android: { priority: 'NORMAL', ttl: '60s' } })
  })

  it('token que não vale mais volta como inscrição morta (410)', async () => {
    const { fetcher } = fetcherCom({ ok: false, status: 404, json: async () => ({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }) })
    await expect(enviarApp(PREFIXO_APP + 'tok', '{}', {}, { env, fetcher })).rejects.toMatchObject({ statusCode: 410 })
  })

  it('sem configuração não envia', async () => {
    await expect(enviarApp(PREFIXO_APP + 'tok', '{}', {}, { env: {}, fetcher: async () => { throw new Error('não deveria chamar') } })).rejects.toMatchObject({ statusCode: 503 })
  })
})
