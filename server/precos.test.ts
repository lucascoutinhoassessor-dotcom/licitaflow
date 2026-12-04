import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler, { idCompraDe, resumirPrecos } from './precos.js'

const compra = (o: Record<string, unknown>) => ({ idCompra: 1, dataResultado: '2026-10-01', precoUnitario: 10, quantidade: 5, siglaUnidadeFornecimento: 'UN', descricaoItem: 'CANETA', nomeFornecedor: 'LOJA', niFornecedor: '11111111000111', marca: 'BIC', nomeOrgao: 'ÓRGÃO', estado: 'SP', ...o })
const resposta = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })

describe('resumo do histórico de preços', () => {
  it('separa por unidade, calcula mediana e ignora preços inválidos', () => {
    const r = resumirPrecos([
      compra({ precoUnitario: 2 }), compra({ precoUnitario: 4, dataResultado: '2026-11-01' }), compra({ precoUnitario: 1000 }),
      compra({ precoUnitario: 40, siglaUnidadeFornecimento: 'CX', marca: 'PILOT' }), compra({ precoUnitario: 0 }), compra({ precoUnitario: 'x' }),
    ])
    expect(r.total).toBe(4)
    expect(r.unidades[0]).toEqual({ unidade: 'UN', n: 3, minimo: 2, maximo: 1000, media: 335.33, mediana: 4 })
    expect(r.unidades[1].unidade).toBe('CX')
    expect(r.marcas[0]).toEqual({ marca: 'BIC', n: 3 })
    expect(r.compras[0].data).toBe('2026-11-01')
  })
})

describe('endpoint de preços', () => {
  beforeEach(() => { process.env.SUPABASE_URL = 'https://exemplo.supabase.co'; process.env.SUPABASE_ANON_KEY = 'anon' })
  afterEach(() => vi.unstubAllGlobals())

  it('valida tipo, código e UF sem chamar a fonte', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    for (const query of [{ tipo: 'X', codigo: '1' }, { tipo: 'M', codigo: 'abc' }, { tipo: 'M', codigo: '1', uf: 'ZZ' }]) {
      const res = resposta(); await handler({ method: 'GET', headers: { authorization: 'Bearer t' }, query }, res)
      expect(res.status).toHaveBeenCalledWith(400)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('consulta material pelo PDM e serviço pelo código do catálogo', async () => {
    const fetch = vi.fn(async (url: string) => url.includes('/auth/v1/user') ? new Response('{"id":"u"}') : new Response(JSON.stringify({ resultado: [compra({})], totalPaginas: 1 })))
    vi.stubGlobal('fetch', fetch)
    await handler({ method: 'GET', headers: { authorization: 'Bearer t' }, query: { tipo: 'M', codigo: '281', uf: 'SP', de: '2026-01-01', ate: '2026-11-01' } }, resposta())
    await handler({ method: 'GET', headers: { authorization: 'Bearer t' }, query: { tipo: 'S', codigo: '7250' } }, resposta())
    const urls = fetch.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('pesquisa-preco'))
    expect(urls[0]).toContain('1_consultarMaterial?')
    expect(urls[0]).toContain('tipo=codigoPdm&codigo=281')
    expect(urls[0]).toContain('estado=SP')
    expect(urls[1]).toContain('3_consultarServico?')
    expect(urls[1]).toContain('codigoItemCatalogo=7250')
  })
})

describe('código da compra', () => {
  it('usa o idCompraItem em texto, porque o idCompra numérico perde precisão', () => {
    // JSON.parse('98052305900062026') vira 98052305900062030 no JavaScript.
    expect(idCompraDe({ idCompra: JSON.parse('98052305900062026'), idCompraItem: '9805230590006202600098' })).toBe('98052305900062026')
    expect(idCompraDe({ idCompra: 16006205900352024 })).toBe('16006205900352024')
    expect(idCompraDe({})).toBe('')
  })
})

describe('filtros do histórico de preços', () => {
  beforeEach(() => { process.env.SUPABASE_URL = 'https://exemplo.supabase.co'; process.env.SUPABASE_ANON_KEY = 'anon' })
  afterEach(() => vi.unstubAllGlobals())

  it('filtra modalidade, unidade, município, fornecedor, marca, preço e quantidade e refaz a mediana', async () => {
    const lista = [
      compra({ precoUnitario: 10, modalidade: 5, municipio: 'Campinas', marca: 'BIC' }),
      compra({ precoUnitario: 12, modalidade: 5, municipio: 'São Paulo', marca: 'Pilot', nomeFornecedor: 'Papelaria Central', quantidade: 100 }),
      compra({ precoUnitario: 30, modalidade: 6, municipio: 'Campinas', marca: 'null', siglaUnidadeFornecimento: 'CX' }),
    ]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/auth/v1/user') ? new Response('{"id":"u"}') : new Response(JSON.stringify({ resultado: lista, totalPaginas: 1 }))))
    const pedir = async (extra: Record<string, string>) => {
      const res = resposta()
      await handler({ method: 'GET', headers: { authorization: 'Bearer t' }, query: { tipo: 'M', codigo: '777', ...extra } }, res)
      return res.json.mock.calls[0][0]
    }
    const tudo = await pedir({})
    expect(tudo.total).toBe(3)
    expect(tudo.opcoes.modalidades).toEqual([{ valor: 5, n: 2 }, { valor: 6, n: 1 }])
    expect(tudo.opcoes.municipios[0]).toEqual({ valor: 'Campinas', n: 2 })
    expect((await pedir({ mod: '6' })).compras.map((c: { preco: number }) => c.preco)).toEqual([30])
    expect((await pedir({ un: 'UN' })).unidades).toEqual([expect.objectContaining({ unidade: 'UN', n: 2, mediana: 11 })])
    expect((await pedir({ mun: 'sao paulo' })).total).toBe(1)
    expect((await pedir({ forn: 'central' })).total).toBe(1)
    expect((await pedir({ marca: 'bic' })).total).toBe(1)
    expect((await pedir({ commarca: '1' })).total).toBe(2)
    expect((await pedir({ pmin: '11', pmax: '20' })).total).toBe(1)
    const qtd = await pedir({ qmin: '50' })
    expect(qtd.total).toBe(1)
    expect(qtd.semFiltro).toBe(3)
  })
})

describe('busca pelo código exato do item (CATMAT)', () => {
  it('monta a consulta por item exato, por família e de serviço', async () => {
    const { urlCompras, pdmDasCompras, linhaDeCompra } = await import('./precos.js')
    expect(urlCompras('M', 449107, { exato: true, de: '2025-12-04', ate: '2026-12-04' })).toContain('1_consultarMaterial?pagina=1&tamanhoPagina=500&tipo=codigoItemCatalogo&codigo=449107&dataCompraInicio=2025-12-04')
    expect(urlCompras('M', 6492, {})).toContain('tipo=codigoPdm&codigo=6492')
    expect(urlCompras('S', 1234, { exato: true })).toContain('3_consultarServico?pagina=1&tamanhoPagina=500&codigoItemCatalogo=1234')
    const l = linhaDeCompra(compra({ siglaUnidadeFornecimento: 'BOB', capacidadeUnidadeFornecimento: 5000, codigoItemCatalogo: 474185, codigoPdm: 6492, nomePdm: 'EMBALAGEM PRODUTO FARMACÊUTICO' }))
    expect(l).toMatchObject({ unidade: 'BOB', capacidade: 5000, codigoItem: 474185, codigoPdm: 6492 })
    expect(pdmDasCompras([l, l])).toEqual({ codigo: 6492, nome: 'EMBALAGEM PRODUTO FARMACÊUTICO', n: 2 })
  })
})
