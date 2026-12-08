import { describe, expect, it, vi } from 'vitest'
import handler, { itensDoPortal, resumirParticipacaoEmpresa } from './atas.js'
import { comPropostas, propostasGuardadas } from './propostas-portal.js'

// Formato curto mandado pelo coletor (public/coletor-propostas.js), com CNPJs válidos de verdade.
const coletado = [
  {
    t: 'i', n: 1, p: [
      { c: '48943133000128', nm: 'LIBRASIL INFORMATICA LTDA', uf: 'SP', me: true, v: 148, vt: 29600, vi: 300, cl: 1, st: '6', mo: null, ma: 'Teca', mod: 'Reglete', q: 200 },
      { c: '27176482000191', nm: 'DOUGLAS CORDEIRO LTDA', uf: 'SC', me: true, v: 149, vt: 29800, vi: 261, cl: 2, st: '', mo: null, ma: 'SL METALUMI', mod: null },
      { c: '61720863000128', nm: 'APEX TRADING LTDA', v: 64.29, cl: null, st: '2', mo: 'acima do valor estimado.', ma: 'APEX' },
      { c: '12345678901', nm: 'PESSOA FISICA', v: 10, cl: 4, st: '' },
      { c: '48943133000128', nm: 'REPETIDA', v: 1, cl: 9 },
    ],
  },
  { t: 'g', n: 3, p: [{ c: '40938465000102', nm: 'TAVSAN', v: 155, cl: 3, st: '5', mo: 'Documentação vencida' }] },
  { t: 'i', n: 0, p: [{ c: '40938465000102' }] },
  { t: 'i', n: 4, p: 'nada' },
]

describe('propostas do Compras.gov.br', () => {
  const itens = itensDoPortal(coletado)

  it('guarda situação e motivo da proposta mesmo sem preço e sem inventar situação pelo preço', () => {
    const itens = itensDoPortal([{ t: 'i', n: 7, p: [
      { c: '48943133000128', st: '3', v: null },
      { c: '27176482000191', st: '2', v: null, mo: 'Não atendeu ao prazo do edital.' },
      { c: '61720863000128', st: '99', v: null },
    ] }])
    expect(itens[0].empresas.map(({ situacao, valor, motivo }) => [situacao, valor, motivo])).toEqual([
      ['classificada', null, null], ['desclassificacao', null, 'Não atendeu ao prazo do edital.'], ['participou', null, null],
    ])
  })

  it('guarda todas as colocações com marca, valor e situação', () => {
    expect(itens.map((i) => `${i.tipo}${i.numero}`)).toEqual(['item1', 'grupo3'])
    const [venc, segunda, desc] = itens[0].empresas
    expect(venc).toMatchObject({ cnpj: '48943133000128', situacao: 'classificada', adjudicada: true, colocacao: 1, valor: 148, valorInicial: 300, marca: 'Teca', meEpp: true, uf: 'SP', quantidade: 200 })
    expect(segunda).toMatchObject({ situacao: 'classificada', colocacao: 2, marca: 'SL METALUMI' })
    expect(desc).toMatchObject({ situacao: 'desclassificacao', colocacao: null, motivo: 'acima do valor estimado.' })
    expect(itens[1].empresas[0]).toMatchObject({ situacao: 'inabilitacao', motivo: 'Documentação vencida' })
  })

  it('deixa de fora CPF e CNPJ repetido', () => {
    expect(itens[0].empresas).toHaveLength(3)
  })

  it('não aceita lixo', () => {
    expect(itensDoPortal(null)).toEqual([])
    expect(itensDoPortal([{ t: 'i', n: 2, p: [{ c: '11111111111111', nm: 'X' }] }])).toEqual([])
  })

  it('junta as propostas à compra do histórico de preços pelo número do item', () => {
    const compras = [{ idCompra: '15200405001792026', numeroItem: 1, preco: 148 }, { idCompra: '15200405001792026', numeroItem: 2, preco: 10 }]
    const [com, sem] = comPropostas(compras, { '15200405001792026': itens })
    expect(com.propostas.map((p: { colocacao: number | null }) => p.colocacao)).toEqual([1, 2, null])
    expect(com.propostas[0]).toMatchObject({ situacao: 'vencedora', marca: 'Teca', preco: 148, precoInicial: 300, quantidade: 200 })
    expect(sem.propostas).toBeUndefined()
  })

  it('carrega propostas de atas junto com as do portal e preserva o resultado já registrado', async () => {
    const id_compra = '15200405001792026'
    const empresas = itens[0].empresas
    const termo = { tipo: 'item', numero: 1, empresas: [
      { cnpj: empresas[0].cnpj, nome: empresas[0].nome, valor: null, marca: null, situacao: 'recusa', motivo: 'Antes do recurso' },
      { cnpj: '40938465000102', nome: 'TAVSAN', valor: 155, marca: 'Outra', situacao: 'classificada' },
    ] }
    const fetch = vi.fn(async (url: string) => Response.json([{ id_compra, itens: url.includes('hash=eq.') ? itens : [termo] }]))
    vi.stubGlobal('fetch', fetch)
    try {
      const guardadas = await propostasGuardadas('https://exemplo.supabase.co', 'anon', 'Bearer t', [id_compra, id_compra])
      const [item, outroItem] = comPropostas([{ idCompra: id_compra, numeroItem: 1 }, { idCompra: id_compra, numeroItem: 3 }], guardadas)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(item.propostas).toHaveLength(4)
      expect(item.propostas[0]).toMatchObject({ situacao: 'vencedora', marca: 'Teca', preco: 148, colocacao: 1, motivo: null })
      expect(item.propostas).toContainEqual(expect.objectContaining({ cnpj: '40938465000102', marca: 'Outra' }))
      expect(outroItem.propostas).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('envia todas as colocações no histórico em ordem de classificação', () => {
    const idCompra = '15200405001792026'
    const empresas = Array.from({ length: 20 }, (_, i) => ({ cnpj: String(i + 1).padStart(14, '0'), colocacao: i + 1, valor: 120 - i })).reverse()
    const [item] = comPropostas([{ idCompra, numeroItem: 1 }], { [idCompra]: [{ tipo: 'item', numero: 1, empresas }] })
    expect(item.propostas.map((p: { colocacao: number }) => p.colocacao)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  })

  it('mostra a marca e a desclassificação de uma empresa mesmo em compra sem vitória', () => {
    const importada = { id_compra: '15200405001792026', arquivo: 'Propostas do Compras.gov.br', resultado: { itens } }
    const perfil = resumirParticipacaoEmpresa('61720863000128', 'APEX', [], [importada, importada])
    expect(perfil).toMatchObject({ propostas: 1, marcas: [{ marca: 'APEX', n: 1 }], ocorrencias: [{ tipo: 'desclassificacao', idCompra: '15200405001792026', numeroItem: 1, motivo: 'acima do valor estimado.' }] })
    expect(perfil.ocorrencias).toHaveLength(1)
  })

  it('preserva o item gravado por outra sincronização entre a leitura e a gravação', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://exemplo.supabase.co')
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'servico')
    const consultas = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/auth/v1/')) return Response.json({ id: '1976616a-034a-46b7-a04e-f67a4dddcad9' })
      if (init?.method === 'POST') return Response.json({}, { status: 409 })
      if (init?.method === 'PATCH') return Response.json([{ created_at: '2026-11-21' }])
      return Response.json(consultas.mock.calls.length === 2 ? [] : [{ created_at: '2026-11-20T00:00:00+00:00', resultado: { itens: [itens[1]] } }])
    })
    vi.stubGlobal('fetch', consultas)
    const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), json: vi.fn() }
    try {
      await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, query: { acao: 'propostas', idCompra: '15200405001792026' }, body: { itens: [coletado[0]] } }, res)
      expect(res.json.mock.calls[0][0].resultado.itens.map((i: { numero: number }) => i.numero)).toEqual([1, 3])
      expect(consultas.mock.calls.at(-1)?.[0]).toContain('created_at=eq.')
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })
})
