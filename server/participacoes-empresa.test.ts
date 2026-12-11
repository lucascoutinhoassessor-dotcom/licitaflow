import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { classificarDadosDaCompra, participacoesIdentificadas, RECURSO_PARTICIPACOES } from './participacoes-empresa.js'
import { homologacoesNoPeriodo } from './homologacoes-confirmadas.js'
import handler from './resultados.js'

const comprador = '11222333000181', fornecedor = '45678901000123', org = '12345678-1234-5678-abcd-987654321234'
const controle = (n: number) => `${comprador}-1-${n}/2026`
const registro = (n: number, item = 1, v: Record<string, unknown> = {}) => ({
  idContratacaoPNCP: controle(n), niFornecedor: fornecedor, situacaoCompraItemResultadoId: 1,
  dataResultadoPncp: '2026-06-01', numeroItemPncp: item, ...v,
})
const metadata = (n: number, mod: number, modo?: number) => ({ numeroControlePNCP: controle(n), modalidadeIdPncp: mod, modoDisputaIdPncp: modo })
const json = (x: unknown, status = 200) => Response.json(x, { status })
const responder = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })

describe('mínimo de participações identificado por resultado oficial', () => {
  it('exige o mesmo controle e não classifica respostas divergentes', () => {
    expect(classificarDadosDaCompra([metadata(2, 6)], controle(1))).toBeNull()
    expect(classificarDadosDaCompra([metadata(1, 6), metadata(1, 8, 5)], controle(1))).toBeNull()
    expect(classificarDadosDaCompra([{...metadata(1, 6), situacaoCompraIdPncp: 2}], controle(1))).toBeNull()
  })
  it('separa dispensa com disputa, sem disputa, inexigibilidade e modalidade incerta', () => {
    expect(classificarDadosDaCompra([metadata(1, 8, 4)], controle(1))).toBe('competitiva')
    expect(classificarDadosDaCompra([metadata(1, 8, 5)], controle(1))).toBe('direta')
    expect(classificarDadosDaCompra([metadata(1, 9)], controle(1))).toBe('direta')
    expect(classificarDadosDaCompra([metadata(1, 8)], controle(1))).toBeNull()
    expect(classificarDadosDaCompra([metadata(1, 11)], controle(1))).toBe('outra')
  })
  it('deduplica compras, ignora CNPJ diferente, cancelados, reserva e período fora', async () => {
    const h = homologacoesNoPeriodo([
      registro(21), registro(21, 2), registro(21, 2, { idContratacaoPNCP: controle(21).replace('-21/', '-000021/') }),
      registro(22), registro(23), registro(24, 1, { niFornecedor: '45678901000223' }), registro(24, 1, { niFornecedor: undefined }),
      registro(25, 1, { situacaoCompraItemResultadoId: 2 }), registro(26, 1, { dataResultadoPncp: '2025-01-01' }),
      registro(27, 1, { ordemClassificacaoSrp: 2 }), registro(28, 1, { dataCancelamentoPncp: '2026-06-02' }),
    ], fornecedor, '2026-01-01', '2026-12-31')
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('000021')) return json({ resultado: [metadata(21, 6)] })
      if (url.includes('000022')) return json({ resultado: [metadata(22, 8, 5)] })
      return json(null, 503)
    })
    const r = await participacoesIdentificadas(h, { fetcher, resultadosParciais: true })
    expect(r).toEqual({ competitivas: 1, diretasSemDisputa: 1, outrasModalidades: 0, naoClassificadas: 1, consultadas: 3, homologacoesIdentificadas: 3, resultadosParciais: true })
    expect(fetcher).toHaveBeenCalledTimes(4)
  })
  it('tenta a ficha pública por controle exato, mas não transforma timeout em zero confiável', async () => {
    const h = [registro(31), registro(32)].map(r => ({ controle: r.idContratacaoPNCP }))
    const fetcher = vi.fn(async (url: string) => url.endsWith('/31')
      ? json({ numeroControlePNCP: controle(31), modalidadeId: 6 })
      : json(null, 503))
    const r = await participacoesIdentificadas(h, { fetcher })
    expect(r).toMatchObject({ competitivas: 1, naoClassificadas: 1 })
    const expirado = await participacoesIdentificadas(h, { fetcher, prazo: 0 })
    expect(expirado).toMatchObject({ consultadas: 0, homologacoesIdentificadas: 2 })
  })
  it('expõe a amostra limitada quando há mais de 24 compras', async () => {
    const h = Array.from({length: 27}, (_, i) => ({ controle: controle(100 + i) }))
    const fetcher = vi.fn(async (url: string) => {
      const codigo = new URL(url).searchParams.get('codigo')!
      const n = Number(codigo.split('-')[2].split('/')[0])
      return json({ resultado: [metadata(n, 6)] })
    })
    expect(await participacoesIdentificadas(h, { fetcher })).toMatchObject({ competitivas: 24, consultadas: 24, homologacoesIdentificadas: 27 })
    expect(fetcher).toHaveBeenCalledTimes(24)
  })
})

describe('API de participações é opt-in por organização', () => {
  const query = { perfil: 'participacoes-v1', org, cnpj: fornecedor, de: '2026-01-01', ate: '2026-12-31' }
  const req = { method: 'GET', headers: { authorization: 'Bearer fixture' }, query }
  beforeEach(() => { vi.stubEnv('SUPABASE_URL', 'https://fixture.supabase.test'); vi.stubEnv('SUPABASE_ANON_KEY', 'anon-fixture') })
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
  it.each([{}, { 'analise-empresas': 'liberado' }, { 'analise-empresas': 'oculto', [RECURSO_PARTICIPACOES]: 'liberado' }, { 'analise-empresas': 'liberado', [RECURSO_PARTICIPACOES]: 'em_breve' }])('nega sem ambos os estados explicitamente liberados: %j', async (estados) => {
    const fetcher = vi.fn(async (url: string) => url.includes('/auth/v1/user') ? json({ id: 'usuario-teste' }) : json(estados))
    vi.stubGlobal('fetch', fetcher)
    const res = responder()
    await handler(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(fetcher.mock.calls.every(([url]) => url.startsWith('https://fixture.supabase.test'))).toBe(true)
  })
  it('usa token do cliente e escopo org no RPC; não consulta fonte se RPC negar', async () => {
    const fetcher = vi.fn(async (url: string, options: RequestInit) => {
      if (url.includes('/auth/v1/user')) return json({ id: 'usuario-teste' })
      expect(url).toContain('/rpc/modulos_da_org')
      expect(options.headers).toMatchObject({ Authorization: 'Bearer fixture' })
      expect(JSON.parse(String(options.body))).toEqual({ p_org: org })
      return json({}, 403)
    })
    vi.stubGlobal('fetch', fetcher)
    const res = responder()
    await handler(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })
  it('retorna o recorte comprovado sem dados de outros CNPJs', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/auth/v1/user')) return json({ id: 'usuario-autorizado' })
      if (url.includes('/rpc/modulos_da_org')) return json({ 'analise-empresas': 'liberado', [RECURSO_PARTICIPACOES]: 'liberado' })
      if (url.includes('3_consultarResultado')) return json({ resultado: [registro(77), registro(78, 1, { niFornecedor: comprador })], totalPaginas: 1 })
      return json({ resultado: [metadata(77, 8, 4)] })
    }))
    const res = responder()
    await handler(req, res)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ cnpj: fornecedor, competitivas: 1, consultadas: 1, homologacoesIdentificadas: 1 }))
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
  })
})
