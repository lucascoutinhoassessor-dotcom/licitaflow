import { afterEach, describe, expect, it, vi } from 'vitest'
import webhook from '../api/asaas-webhook.js'
import pagamentos from '../api/pagamentos.js'
import { cifrar, decifrar } from './asaas.js'
import { avisarCallbotai, enderecoCallbotai, guardarOrigem } from './callbotai.js'

const env = { SUPABASE_SERVICE_ROLE_KEY: 'privada' }
const pedido = '11111111-1111-1111-1111-111111111111', codigo = 'cb-cmsale0000000000000001'
const url = 'https://callbotai.com.br/api/webhooks/vendas-externas/org1?token=segredo'
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

/** Tabela gateway_eventos em memória, pela mesma API usada em produção. */
function banco(linhas: Record<string, { payload: Record<string, unknown>; resultado?: string }>) {
  return vi.fn(async (path: string, o: RequestInit = {}) => {
    if (path.includes('/assinaturas?')) return path.includes('sub_1') ? [{ id: pedido }] : []
    if (o.method === 'POST') { const l = JSON.parse(String(o.body)); linhas[l.id] = l; return [l] }
    if (o.method === 'PATCH') { const id = decodeURIComponent(path.split('id=eq.')[1]); Object.assign(linhas[id], JSON.parse(String(o.body))); return null }
    const q = decodeURIComponent(path)
    return Object.entries(linhas).filter(([id]) => q.includes(id)).map(([id, l]) => ({ id, ...l }))
  })
}
const base = () => ({ 'callbotai:config': { payload: { url: cifrar(url, env) } }, [`callbotai:${pedido}`]: { payload: { codigo } as Record<string, unknown>, resultado: '' } })

describe('aviso de venda ao CallBotAI', () => {
  it('avisa a primeira fatura paga uma vez e só o estorno dela, sem dados do comprador', async () => {
    const linhas = base(), sv = banco(linhas), fetch = vi.fn(async (..._: unknown[]) => Response.json({ ok: true })); vi.stubGlobal('fetch', fetch)
    const pay = { id: 'pay_1', externalReference: pedido, customer: 'cus_privado', value: 397 }
    await avisarCallbotai(sv, 'PAYMENT_CREATED', pay, env)
    await avisarCallbotai(sv, 'PAYMENT_REFUNDED', pay, env)
    expect(fetch).not.toHaveBeenCalled()
    await avisarCallbotai(sv, 'PAYMENT_CONFIRMED', pay, env)
    await avisarCallbotai(sv, 'PAYMENT_RECEIVED', pay, env)
    await avisarCallbotai(sv, 'PAYMENT_RECEIVED', { ...pay, id: 'pay_2' }, env)
    await avisarCallbotai(sv, 'PAYMENT_REFUNDED', { ...pay, id: 'pay_2' }, env)
    expect(fetch).toHaveBeenCalledTimes(1)
    await avisarCallbotai(sv, 'PAYMENT_REFUNDED', pay, env)
    expect(fetch.mock.calls.map(c => [c[0], JSON.parse((c[1] as RequestInit).body as string)])).toEqual([[url, { status: 'paid', sck: codigo }], [url, { status: 'refunded', sck: codigo }]])
  })
  it('acha o pedido pela assinatura; falha não derruba e deixa registrado para tentar no próximo evento', async () => {
    const linhas = base(), sv = banco(linhas), fetch = vi.fn().mockRejectedValue(new Error('fora')); vi.stubGlobal('fetch', fetch)
    await avisarCallbotai(sv, 'PAYMENT_CONFIRMED', { id: 'pay_1', subscription: 'sub_1' }, env)
    expect(fetch).toHaveBeenCalledTimes(2); expect(linhas[`callbotai:${pedido}`].resultado).toMatch(/não entregue/)
    fetch.mockResolvedValue(Response.json({ ok: true }))
    await avisarCallbotai(sv, 'PAYMENT_RECEIVED', { id: 'pay_1', subscription: 'sub_1' }, env)
    expect(linhas[`callbotai:${pedido}`]).toMatchObject({ resultado: 'pagamento avisado', payload: { codigo, pagamento: 'pay_1' } })
  })
  it('compra sem código do CallBotAI não é avisada', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    await avisarCallbotai(banco({ 'callbotai:config': base()['callbotai:config'] }), 'PAYMENT_RECEIVED', { id: 'p', externalReference: pedido }, env)
    await avisarCallbotai(banco(base()), 'PAYMENT_RECEIVED', { id: 'p', externalReference: 'mod:x', subscription: 'sub_1' }, env)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('guarda só código válido e nunca interrompe a contratação', async () => {
    const linhas: ReturnType<typeof base> = {} as never, sv = banco(linhas)
    await guardarOrigem(sv, pedido, 'cb-<script>'); await guardarOrigem(sv, pedido, undefined)
    expect(sv).not.toHaveBeenCalled()
    await guardarOrigem(sv, pedido, codigo); expect(linhas[`callbotai:${pedido}`].payload).toEqual({ codigo })
    await expect(guardarOrigem(vi.fn().mockRejectedValue(new Error('x')), pedido, codigo)).resolves.toBeUndefined()
  })
  it('aceita só o endereço do CallBotAI', () => {
    expect(enderecoCallbotai(` ${url} `)).toBe(url)
    for (const ruim of ['', 'x', url.replace('https', 'http'), url.replace('callbotai.com.br', 'outro.com'), url.split('?')[0], 'https://callbotai.com.br/?token=a']) expect(() => enderecoCallbotai(ruim), ruim).toThrow(/CallBotAI/)
  })

  const res = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })
  it.each([['production', 1], ['sandbox', 0]])('webhook do Asaas em %s: %i aviso(s)', async (ambiente, avisos) => {
    vi.stubEnv('SUPABASE_URL', 'https://teste.supabase.co'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'privada')
    const sv = banco(base()), token = 'token-certo-1234567890'
    const fetch = vi.fn(async (u: string, o: RequestInit = {}) => {
      if (u.startsWith('https://callbotai')) return Response.json({ ok: true })
      if (u.includes('plataforma_gateways')) return Response.json([{ ambiente, [`webhook_token_${ambiente}_cifrado`]: cifrar(token, env) }])
      if (u.includes('/rpc/')) return Response.json('fatura registrada')
      if (u.includes('on_conflict')) return Response.json([{ id: 'evt' }])
      if (u.includes('id=eq.evt')) return new Response(null, { status: 204 })
      const r = await sv(u, o); return r === null ? new Response(null, { status: 204 }) : Response.json(r)
    })
    vi.stubGlobal('fetch', fetch); const r = res()
    await webhook({ method: 'POST', headers: { 'asaas-access-token': token }, body: { id: 'evt', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', externalReference: pedido } } }, r)
    expect(r.json).toHaveBeenCalledWith({ recebido: true, resultado: 'fatura registrada' })
    expect(fetch.mock.calls.filter(([u]) => u.startsWith('https://callbotai'))).toHaveLength(avisos)
  })
  it.each([[true, 200], [true, 401], [false, 403]])('configuração: master=%s, resposta %i', async (master, status) => {
    vi.stubEnv('SUPABASE_URL', 'https://teste.supabase.co'); vi.stubEnv('SUPABASE_ANON_KEY', 'publica'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'privada')
    let gravado = ''
    vi.stubGlobal('fetch', vi.fn(async (u: string, o: RequestInit = {}) => {
      if (u.includes('is_platform_admin')) return Response.json(master)
      if (u.startsWith('https://callbotai')) return Response.json({}, { status })
      gravado = String(o.body); return Response.json([{}])
    }))
    const r = res()
    await pagamentos({ method: 'POST', headers: { authorization: 'Bearer x' }, body: { acao: 'callbotai_salvar', url } }, r)
    if (status === 200) { expect(r.json).toHaveBeenCalledWith({ ok: true }); expect(gravado).not.toContain('segredo'); expect(decifrar(JSON.parse(gravado).payload.url, env)).toBe(url) }
    else { expect(r.status).toHaveBeenCalledWith(master ? 400 : 403); expect(gravado).toBe('') }
  })
})
