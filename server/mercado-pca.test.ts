import { afterEach, describe, expect, it, vi } from 'vitest'
import { consultarOrgaoPca, criarHandlerPca, lerConsultaPca, RECURSO_PCA, resumirPca } from './mercado-pca.js'
import { limparProtecoes } from './protecao.js'

const BR = '00394460000141', RIO = '42498733000148', DF = '00394742000149', EST = '42498600000171'
const org = 'c5659ad9-bc73-4409-9d3c-7819fdee780a', ano = 2027
const filtro = { org, cnpjs: RIO, ano: '2027', esfera: '', termo: '' }
const resp = () => ({ status: vi.fn().mockReturnThis(), setHeader: vi.fn(), json: vi.fn() })
const unidade = (cnpj: string, e: string, quantidade = 2, seq = 1) => ({
  anoPca: ano, cnpj, sequencialPca: seq, quantidade, nomeUnidade: `Unidade ${seq}`, razaoSocial: cnpj === RIO ? 'MUNICIPIO DE RIO DE JANEIRO' : 'Órgão exemplo', esfera: e,
})
const item = (cnpj: string, numero: number, extra = {}) => ({
  cnpj, anoPca: ano, sequencialPca: 1, numeroItem: numero, descricao: 'NEFROLOGIA - HEMODIALISE',
  dataDesejada: '2027-01-01', valorTotal: 2836251.99, quantidade: 1, categoriaItemPcaNome: 'Serviço', ...extra,
})
const fake = (u: unknown[], i: unknown[]) => vi.fn(async (url: string) => Response.json(url.includes('consolidado') ? u : i))
afterEach(() => limparProtecoes())

describe('recorte dos planos oficiais, sem coleta nacional', () => {
  it('valida e deduplica até 3 CNPJs e rejeita URLs/caminhos e esfera inválida', () => {
    expect(lerConsultaPca({ ...filtro, cnpjs: '42.498.733/0001-48;42.498.733/0001-48;00394460000141' }).cnpjs).toEqual([BR, RIO])
    expect(() => lerConsultaPca({ ...filtro, cnpjs: 'https://example.com/' })).toThrow('CNPJs')
    expect(() => lerConsultaPca({ ...filtro, cnpjs: [BR, RIO, DF, EST].join(';') })).toThrow('CNPJs')
    expect(() => lerConsultaPca({ ...filtro, esfera: 'X' })).toThrow('Esfera')
    expect(() => lerConsultaPca({ ...filtro, org: '/' })).toThrow('organização')
  })
  it('classifica esferas publicadas, distingue atrasados de sem data e não soma valores de plano', async () => {
    const rj = await consultarOrgaoPca(RIO, ano, { fetcher: fake([unidade(RIO, 'M', 3)], [
      item(RIO, 1), item(RIO, 2, { descricao: 'Hemodiálise', dataDesejada: '2026-04-12' }), item(RIO, 3, { descricao: 'Hemodiálise ambulatorial', dataDesejada: '2027-02-30', valorTotal: null }),
    ]) })
    const distrital = await consultarOrgaoPca(DF, ano, { fetcher: fake([unidade(DF, 'D', 1)], [item(DF, 1)]) })
    const estadual = await consultarOrgaoPca(EST, ano, { fetcher: fake([unidade(EST, 'E', 1)], [item(EST, 1)]) })
    const federal = await consultarOrgaoPca(BR, ano, { fetcher: fake([unidade(BR, 'F', 1)], [item(BR, 1)]) })
    const r = resumirPca([rj, distrital, estadual, federal], { ...filtro, termo: 'hemodialise' , ano }, '2026-12-09')
    expect(r.totalNoRecorte).toBe(5)
    expect(r.porEsfera).toEqual(expect.arrayContaining(['M', 'D', 'E', 'F'].map(id => ({ id, itens: id === 'M' ? 2 : 1 }))))
    expect(r.porMes).toEqual([{ id: '2027-01', itens: 4 }])
    expect(r.itensSemData).toBe(1)
    expect(r.itens.at(-1)).toMatchObject({ dataDesejada: null, valorEstimado: null })
    expect(r.itens.find(i => i.cnpj === RIO)?.url).toBe('https://pncp.gov.br/app/pca/42498733000148/2027/1')
    expect(resumirPca([rj, distrital], { ...filtro, esfera: 'D', ano }, '2026-12-09').totalNoRecorte).toBe(1)
  })
  it('diferencia ausência/falha de fonte de zero de correspondências em páginas lidas', async () => {
    const ausente = await consultarOrgaoPca(BR, ano, { fetcher: async () => new Response(null, {status: 404}) })
    const indisponivel = await consultarOrgaoPca(RIO, ano, { fetcher: async () => new Response(null, {status: 503}) })
    const ok = await consultarOrgaoPca(EST, ano, { fetcher: fake([unidade(EST, 'E', 1)], [item(EST, 1)]) })
    const f = { ...filtro, ano, termo: 'cadeira' }
    expect(resumirPca([ausente, indisponivel], f, '2026-12-09')).toMatchObject({
      totalNoRecorte: null, itensSemData: null, porMes: [], cobertura: [
        { estado: 'sem_plano_retornado', itensLidos: null }, { estado: 'indisponivel', itensLidos: null },
      ],
    })
    expect(resumirPca([ok], f, '2026-12-09')).toMatchObject({ totalNoRecorte: 0, porMes: [] })
  })
  it('faz uma chamada de unidades e três de itens no máximo por órgão; expõe cortes, duplicatas e metadados incompletos', async () => {
    const u = Array.from({ length: 10 }, (_, ix) => unidade(RIO, 'M', 200, ix + 1))
    const first = item(RIO, 1)
    const fx = fake(u, [first, first, item(BR, 1)])
    const r = await consultarOrgaoPca(RIO, ano, { fetcher: fx })
    expect(fx).toHaveBeenCalledTimes(4)
    expect(fx.mock.calls.map(([url]) => url)).toEqual([
      `https://pncp.gov.br/api/pncp/v1/orgaos/${RIO}/pca/2027/consolidado/unidades?pagina=1&tamanhoPagina=10`,
      ...[1, 2, 3].map(n => `https://pncp.gov.br/api/pncp/v1/orgaos/${RIO}/pca/2027/${n}/itens?pagina=1&tamanhoPagina=200`),
    ])
    expect(r).toMatchObject({ estado: 'parcial', planosEncontrados: 10, planosConsultados: 1 })
    expect(r.itens).toHaveLength(1)
  })
  it('limita bytes do PNCP e não usa uma resposta truncada como cobertura', async () => {
    const fx = async () => new Response('[]', { headers: { 'Content-Length': '20000000' } })
    expect(await consultarOrgaoPca(RIO, ano, { fetcher: fx })).toMatchObject({ estado: 'indisponivel', planosConsultados: null })
  })
})

describe('rota autenticada, estado explícito da organização', () => {
  const env = { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'publica' }
  it('não consulta PNCP sem sessão, quando o recurso não tem registro ou o pai está desativado', async () => {
    const validar = vi.fn(async () => 'id-teste')
    const fetcher = vi.fn(async (_url: string) => Response.json({}))
    const h = criarHandlerPca({env, validar, fetcher})
    let r = resp()
    await h({method:'GET',headers:{},query:filtro},r)
    expect(r.status).toHaveBeenCalledWith(401)
    expect(fetcher).not.toHaveBeenCalled()
    r = resp()
    await h({method:'GET',headers:{authorization:'Bearer token'},query:filtro},r)
    expect(r.status).toHaveBeenCalledWith(403)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['https://supabase.test/rest/v1/rpc/modulos_da_org'])
    fetcher.mockResolvedValueOnce(Response.json({ [RECURSO_PCA]: 'liberado', 'analise-mercado': 'oculto' }))
    r = resp()
    await h({method:'GET',headers:{authorization:'Bearer token'},query:filtro},r)
    expect(r.status).toHaveBeenCalledWith(403)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('aceita a liberação explícita e não envia a sessão para o PNCP', async () => {
    const r = resp()
    const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.includes('/rpc/')) {
        expect(options?.body).toBe(JSON.stringify({p_org:org}))
        expect(new Headers(options?.headers).get('authorization')).toBe('Bearer token')
        return Response.json({ [RECURSO_PCA]: 'liberado' })
      }
      expect(new Headers(options?.headers).has('authorization')).toBe(false)
      return Response.json(url.includes('consolidado') ? [unidade(RIO, 'M', 1)] : [item(RIO, 1)])
    })
    const h = criarHandlerPca({env, fetcher, validar: async () => 'id-teste', instante: () => new Date('2026-12-10T00:30:00Z')})
    await h({method:'GET',headers:{authorization:'Bearer token'},query:filtro},r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ desde: '2026-12-09', totalNoRecorte: 1 }))
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
})
