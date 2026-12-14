import { beforeEach, describe, expect, it, vi } from 'vitest'
import { criarHandler, inscricaoValida, resumo } from './push.js'

const AVISO = '11111111-2222-3333-4444-555555555555'
type Chamada = { url: string; method: string; body: unknown; auth: string }

function resposta() {
  const r: { status?: number; body?: unknown; headers: Record<string, string> } = { headers: {} }
  const res = { setHeader: (k: string, v: string) => { r.headers[k] = v }, status: (s: number) => { r.status = s; return res }, json: (b: unknown) => { r.body = b; return res } }
  return { r, res }
}

function banco(opcoes: { admin?: boolean; vapid?: boolean; aviso?: boolean; orgIds?: string[] } = {}) {
  const chamadas: Chamada[] = []
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const u = url.replace('https://db', '')
    const method = init.method ?? 'GET'
    chamadas.push({ url: u, method, body: init.body ? JSON.parse(String(init.body)) : null, auth: String((init.headers as Record<string, string>).Authorization) })
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 })
    if (u === '/auth/v1/user') return ok({ id: 'u1' })
    if (u.startsWith('/rest/v1/rpc/is_platform_admin')) return ok(opcoes.admin ?? false)
    if (u.startsWith('/rest/v1/push_vapid') && method === 'GET') return ok(opcoes.vapid === false && !chamadas.some(c => c.url.startsWith('/rest/v1/push_vapid') && c.method === 'POST') ? [] : [{ publica: 'PUB', privada: 'PRIV' }])
    if (u.startsWith('/rest/v1/plataforma_avisos') && method === 'PATCH') return ok(opcoes.aviso === false ? [] : [{ id: AVISO, titulo: 'Novo recurso', texto: 'Texto\n do aviso', org_id: null, org_ids: opcoes.orgIds ?? null, som: 'ping' }])
    if (u.startsWith('/rest/v1/plataforma_avisos') && method === 'GET') return ok([{ id: AVISO }])
    if (u.startsWith('/rest/v1/memberships')) return ok([{ user_id: 'u1' }, { user_id: 'u2' }, { user_id: 'u1' }])
    if (u.startsWith('/rest/v1/push_inscricoes') && method === 'GET') return ok([
      { id: 'a', user_id: 'u1', endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p', auth: 'k' },
      { id: 'b', user_id: 'u2', endpoint: 'https://fcm.googleapis.com/b', p256dh: 'p', auth: 'k' },
    ])
    return new Response(null, { status: 204 })
  })
  return { fetcher, chamadas }
}

const webpushFalso = () => ({
  generateVAPIDKeys: vi.fn(() => ({ publicKey: 'NOVA', privateKey: 'NOVAPRIV' })),
  setVapidDetails: vi.fn(),
  sendNotification: vi.fn(async (s: { endpoint: string }) => { if (s.endpoint.endsWith('/b')) throw Object.assign(new Error('gone'), { statusCode: 410 }) }),
})

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://db'
  process.env.SUPABASE_ANON_KEY = 'anon'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'servico'
})

describe('push', () => {
  it('resume texto longo e valida inscrições', () => {
    expect(resumo('a  b\n c')).toBe('a b c')
    expect(resumo('x'.repeat(300)).length).toBe(180)
    expect(inscricaoValida({ endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } })).toBe(true)
    expect(inscricaoValida({ endpoint: 'http://push.example/1', keys: { p256dh: 'p', auth: 'a' } })).toBe(false)
    expect(inscricaoValida({ endpoint: 'https://push.example/1', keys: {} })).toBe(false)
  })

  it.each([0, 2])('não zera nem corta a bandeja Android pela contagem de uma organização (%i)', async (naoLidas) => {
    const { fetcher, chamadas } = banco()
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ fetcher, webpush: wp } as never)({
      method: 'POST', headers: { authorization: 'Bearer user' }, body: { acao: 'sincronizar-app', naoLidas },
    }, res)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, enviados: 0 })
    expect(chamadas.map(c => c.url)).toEqual(['/auth/v1/user'])
    expect(wp.sendNotification).not.toHaveBeenCalled()
  })

  it('gera as chaves VAPID no primeiro uso e devolve a pública', async () => {
    const { fetcher, chamadas } = banco({ vapid: false })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'GET', headers: {} }, res)
    expect(wp.generateVAPIDKeys).toHaveBeenCalledOnce()
    expect(chamadas.find(c => c.method === 'POST')?.body).toMatchObject({ id: true, publica: 'NOVA', privada: 'NOVAPRIV' })
    expect(r.status).toBe(200)
  })

  it('inscreve o aparelho para o usuário logado', async () => {
    const { fetcher, chamadas } = banco()
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t', 'user-agent': 'Android' }, body: { acao: 'inscrever', inscricao: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } } } }, res)
    expect(r.status).toBe(200)
    const ins = chamadas.find(c => c.url.startsWith('/rest/v1/push_inscricoes') && c.method === 'POST')!
    expect(ins.body).toMatchObject({ user_id: 'u1', endpoint: 'https://fcm.googleapis.com/x', aparelho: 'Android' })
    expect(ins.auth).toBe('Bearer servico')
  })

  it.each(['licitaflow-prod.vercel.app', 'licitaflow-master.vercel.app', 'licitaforce-app.vercel.app'])('endereço antigo %s não inscreve aparelhos', async (host) => {
    const { fetcher, chamadas } = banco()
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t', origin: `https://${host}` }, body: { acao: 'inscrever', inscricao: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } } } }, res)
    expect(r.status).toBe(409)
    expect(chamadas.some(c => c.url.startsWith('/rest/v1/push_inscricoes') && c.method === 'POST')).toBe(false)
  })

  it('service worker do endereço antigo apaga a própria inscrição sem login', async () => {
    const { fetcher, chamadas } = banco()
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher } as never)({ method: 'POST', headers: {}, body: { acao: 'cancelar-antigo', endpoint: 'https://fcm.googleapis.com/velho' } }, res)
    expect(r.status).toBe(200)
    expect(chamadas.find(c => c.method === 'DELETE')?.url).toContain('endpoint=eq.https%3A%2F%2Ffcm.googleapis.com%2Fvelho')
  })

  it('só o master envia', async () => {
    const { fetcher } = banco({ admin: false })
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.status).toBe(403)
  })

  it('envia com urgência alta, conta falhas e remove aparelhos que saíram', async () => {
    const { fetcher, chamadas } = banco({ admin: true })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.body).toEqual({ enviados: 1, falhas: 1, pessoas: 2, comAparelho: 2, voce: 'com-aparelho', erros: [{ status: 410, motivo: 'gone' }] })
    expect(wp.sendNotification).toHaveBeenCalledTimes(2)
    const [, payload, opts] = wp.sendNotification.mock.calls[0] as unknown as [unknown, string, Record<string, unknown>]
    expect(JSON.parse(payload)).toMatchObject({ id: AVISO, titulo: 'Novo recurso', texto: 'Texto do aviso', url: '/app/avisos', som: 'ping' })
    expect(opts).toMatchObject({ urgency: 'high' })
    expect(chamadas.find(c => c.url.includes('user_id=in.('))?.url).toContain('user_id=in.(u1,u2)')
    expect(chamadas.some(c => c.method === 'DELETE' && c.url.includes('id=in.(b)'))).toBe(true)
  })

  it('não manda o mesmo aviso duas vezes', async () => {
    const { fetcher } = banco({ admin: true, aviso: false })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.body).toMatchObject({ enviados: 0 })
    expect(wp.sendNotification).not.toHaveBeenCalled()
  })

  it('o envio pelo master só reserva aviso já na hora e com push ligado', async () => {
    const { fetcher, chamadas } = banco({ admin: true })
    const { res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    const reserva = chamadas.find(c => c.method === 'PATCH')!.url
    expect(reserva).toContain('enviar_push=is.true')
    expect(reserva).toMatch(/publicar_em=lte\.\d{4}-/)
  })

  it('o agendador dispara os vencidos sem login, para vários clientes escolhidos', async () => {
    const { fetcher, chamadas } = banco({ orgIds: ['o1', 'o2'] })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: {}, body: JSON.stringify({ acao: 'agendados' }) }, res)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ avisos: 1, enviados: 1, falhas: 1 })
    expect(chamadas.some(c => c.url === '/auth/v1/user')).toBe(false)
    expect(chamadas.find(c => c.url.startsWith('/rest/v1/memberships'))?.url).toContain('org_id=in.(o1,o2)')
  })

  it('o agendador não faz nada quando o aviso já saiu', async () => {
    const { fetcher } = banco({ aviso: false })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: {}, body: { acao: 'agendados' } }, res)
    expect(r.body).toEqual({ avisos: 0, enviados: 0, falhas: 0 })
    expect(wp.sendNotification).not.toHaveBeenCalled()
  })
  it('o teste de push é só do master', async () => {
    const { fetcher } = banco({ admin: false })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'testar' } }, res)
    expect(r.status).toBe(403)
    expect(wp.sendNotification).not.toHaveBeenCalled()
  })

  it('o teste vai só para os aparelhos de quem pediu e mostra o resultado de cada um', async () => {
    const { fetcher, chamadas } = banco({ admin: true })
    const wp = webpushFalso()
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'testar' } }, res)
    expect(r.status).toBe(200)
    expect(chamadas.find(c => c.url.startsWith('/rest/v1/push_inscricoes') && c.method === 'GET')?.url).toContain('user_id=eq.u1')
    expect(r.body).toMatchObject({ enviados: 1, falhas: 1, removidos: 1 })
    expect((r.body as { resultados: { ok: boolean; status: number }[] }).resultados.map(x => [x.ok, x.status]).sort()).toEqual([[false, 410], [true, 201]])
  })

  it('sem aparelho inscrito, conta quem recebe e diz se a conta do master está sem push', async () => {
    const { fetcher } = banco({ admin: true })
    const sem = vi.fn(async (url: string, init: RequestInit) => url.includes('/rest/v1/push_inscricoes') && (init.method ?? 'GET') === 'GET' ? new Response('[]', { status: 200 }) : fetcher(url, init))
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher: sem } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.body).toEqual({ enviados: 0, falhas: 0, pessoas: 2, comAparelho: 0, voce: 'sem-aparelho' })
  })

  it('inscrição recusada por chave antiga (403) sai quando outro aparelho aceitou', async () => {
    const { fetcher, chamadas } = banco({ admin: true })
    const wp = { ...webpushFalso(), sendNotification: vi.fn(async (s: { endpoint: string }) => { if (s.endpoint.endsWith('/b')) throw Object.assign(new Error('jwt'), { statusCode: 403 }) }) }
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.body).toMatchObject({ enviados: 1, falhas: 1 })
    expect(chamadas.find(c => c.url.startsWith('/rest/v1/push_inscricoes') && c.method === 'DELETE')?.url).toContain('id=in.(b)')
  })

  it('403 em todos os aparelhos não apaga nada (pode ser a chave do servidor)', async () => {
    const { fetcher, chamadas } = banco({ admin: true })
    const wp = { ...webpushFalso(), sendNotification: vi.fn(async () => { throw Object.assign(new Error('jwt'), { statusCode: 403 }) }) }
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.body).toMatchObject({ enviados: 0, falhas: 2 })
    expect(chamadas.some(c => c.url.startsWith('/rest/v1/push_inscricoes') && c.method === 'DELETE')).toBe(false)
  })

  it('outras ações continuam exigindo login', async () => {
    const { fetcher } = banco({ admin: true })
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher } as never)({ method: 'POST', headers: {}, body: { acao: 'enviar', aviso: AVISO } }, res)
    expect(r.status).toBe(401)
  })
})

describe('push da mentoria', () => {
  function bancoMentoria({ gere = true, livre = true } = {}) {
    const chamadas: Chamada[] = []
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      const u = url.replace('https://db', ''), method = init.method ?? 'GET'
      chamadas.push({ url: u, method, body: init.body ? JSON.parse(String(init.body)) : null, auth: String((init.headers as Record<string, string>).Authorization) })
      const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 })
      if (u === '/auth/v1/user') return ok({ id: 'm1' })
      if (u.startsWith('/rest/v1/mentoria_avisos') && method === 'GET') return ok([{ id: AVISO, grupo_id: 'g1' }])
      if (u.startsWith('/rest/v1/rpc/mentoria_pode_gerir')) return ok(gere)
      if (u.startsWith('/rest/v1/mentoria_avisos') && method === 'PATCH') return ok(livre ? [{ id: AVISO, titulo: 'Pregão de notebooks', texto: 'Bom encaixe' }] : [])
      if (u.startsWith('/rest/v1/mentoria_entregas')) return ok([{ org_id: 'o1' }, { org_id: 'o2' }])
      if (u.startsWith('/rest/v1/memberships')) return ok([{ user_id: 'u1' }, { user_id: 'u2' }])
      if (u.startsWith('/rest/v1/push_vapid')) return ok([{ publica: 'PUB', privada: 'PRIV' }])
      if (u.startsWith('/rest/v1/push_inscricoes') && method === 'GET') return ok([{ id: 'a', endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p', auth: 'k' }])
      return new Response(null, { status: 204 })
    })
    return { fetcher, chamadas }
  }
  const enviar = async (fetcher: unknown, wp = webpushFalso()) => {
    const { r, res } = resposta()
    await criarHandler({ webpush: wp, fetcher } as never)({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { acao: 'mentoria', aviso: AVISO } }, res)
    return { r, wp }
  }

  it('o mentor manda o push às empresas do grupo, com link para a mentoria', async () => {
    const { fetcher, chamadas } = bancoMentoria()
    const { r, wp } = await enviar(fetcher)
    expect(r.body).toEqual({ enviados: 1, falhas: 0 })
    const [, payload] = wp.sendNotification.mock.calls[0] as unknown as [unknown, string]
    expect(JSON.parse(payload)).toMatchObject({ titulo: 'Pregão de notebooks', url: `/app/mentoria#${AVISO}` })
    expect(chamadas.find(c => c.url.startsWith('/rest/v1/memberships'))?.url).toContain('org_id=in.(o1,o2)')
    // A leitura do aviso e a conferência do mentor usam o login de quem chamou, não a chave de serviço.
    expect(chamadas.find(c => c.url.startsWith('/rest/v1/mentoria_avisos') && c.method === 'GET')?.auth).toBe('Bearer t')
    expect(chamadas.find(c => c.method === 'PATCH')?.url).toContain('push_enviado_em=is.null')
  })

  it('quem não administra o grupo não dispara', async () => {
    const { r, wp } = await enviar(bancoMentoria({ gere: false }).fetcher)
    expect(r.status).toBe(403)
    expect(wp.sendNotification).not.toHaveBeenCalled()
  })

  it('não manda o mesmo aviso duas vezes', async () => {
    const { r, wp } = await enviar(bancoMentoria({ livre: false }).fetcher)
    expect(r.body).toMatchObject({ enviados: 0 })
    expect(wp.sendNotification).not.toHaveBeenCalled()
  })
})

describe('agendador do agente da mentoria', () => {
  it('exige o token do agendador', async () => {
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher: vi.fn() } as never)({ method: 'POST', headers: {}, body: { acao: 'mentoria-agente' } }, res)
    expect(r.status).toBe(401)
  })
  it('publica os rascunhos com o token do agendador', async () => {
    const urls: string[] = []
    const fetcher = vi.fn(async (url: string) => { urls.push(url); return new Response(JSON.stringify(url.endsWith('rascunhos') ? [{ id: 'm1', itens: [] }] : null), { status: 200 }) })
    const { r, res } = resposta()
    await criarHandler({ webpush: webpushFalso(), fetcher, redigirMentoria: async () => null } as never)({ method: 'POST', headers: { 'x-coleta': 'a'.repeat(32) }, body: { acao: 'mentoria-agente' } }, res)
    expect(r.body).toEqual({ ia: 0, prontas: 1 })
    expect(urls.some((u) => u.endsWith('/rest/v1/rpc/mentoria_agente_publicar'))).toBe(true)
  })
})
