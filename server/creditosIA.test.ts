import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from '../api/pagamentos.js'

const ORG = '11111111-1111-1111-1111-111111111111', PACOTE = '22222222-2222-2222-2222-222222222222', COMPRA = '33333333-3333-3333-3333-333333333333'
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
function ambiente({ permitir = true, producao = true } = {}) {
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://teste.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'servico', ASAAS_API_KEY: 'chave-teste', ASAAS_ENV: producao ? 'production' : 'sandbox', PAYMENTS_ENABLED_PROVIDERS: 'asaas', BILLING_PUBLIC_URL: 'https://licitaforce.com.br' })) vi.stubEnv(k, v)
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/rpc/is_platform_admin')) return Response.json(false)
    if (url.endsWith('/rpc/pode_gerir_cobranca')) return Response.json(permitir)
    if (url.includes('/plataforma_gateways?')) return Response.json([])
    if (url.endsWith('/rpc/ia_assistente_comprar_pacote')) return Response.json(COMPRA)
    if (url.includes('/plataforma_cobrancas?')) return Response.json(init.method === 'PATCH' ? [{ id: COMPRA }] : [{ id: COMPRA, org_id: ORG, valor_centavos: 1500, descricao: 'Pacote', finalidade: 'creditos-ia', gateway: 'asaas', status: 'rascunho', vencimento: '2099-12-31' }])
    if (url.endsWith('/paymentLinks')) return Response.json({ id: 'plink', url: 'https://www.asaas.com/c/plink' })
    throw new Error(`URL inesperada: ${url}`)
  })
  vi.stubGlobal('fetch', fetch); return fetch
}
async function comprar() {
  const r = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() }
  await handler({ method: 'POST', headers: { authorization: 'Bearer usuario' }, body: { acao: 'comprar_creditos_ia', org: ORG, pacote: PACOTE, preco_centavos: 1, creditos: 999999 } }, r)
  return r
}
describe('compra de créditos do assistente', () => {
  it('nega outra organização antes de consultar credenciais e cobrar', async () => {
    const f = ambiente({ permitir: false }); const r = await comprar()
    expect(r.status).toHaveBeenCalledWith(403)
    expect(f.mock.calls.some(([u]) => u.includes('plataforma_gateways') || u.includes('asaas.com'))).toBe(false)
  })
  it('sandbox não pode emitir pacote para saldo de produção', async () => {
    const f = ambiente({ producao: false }); const r = await comprar()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(f.mock.calls.some(([u]) => u.includes('ia_assistente_comprar_pacote') || u.includes('/paymentLinks'))).toBe(false)
  })
  it('preço e quantidade enviados pelo cliente não alteram o pacote do banco', async () => {
    const f = ambiente(); const r = await comprar()
    expect(r.json).toHaveBeenCalledWith({ url: 'https://www.asaas.com/c/plink' })
    const pedido = f.mock.calls.find(([u]) => u.endsWith('/paymentLinks'))!
    expect(JSON.parse(String(pedido[1].body))).toMatchObject({ value: 15, externalReference: `ia:${COMPRA}` })
    const reserva = f.mock.calls.find(([u]) => u.endsWith('/rpc/ia_assistente_comprar_pacote'))!
    expect(JSON.parse(String(reserva[1].body))).toEqual({ p_org: ORG, p_pacote: PACOTE })
  })
})
