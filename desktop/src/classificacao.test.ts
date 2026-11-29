import { describe, expect, it } from 'vitest'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { registrarLance, registrarRanking, classificacao } = require('./classificacao.cjs')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const cg = require('./conectores/comprasgov.cjs')

const ctx = () => ({ estado: new Map(), apis: new Map(), empresas: [] as unknown[] })

describe('classificação', () => {
  it('ordena os lances vistos do menor para o maior e marca os seus', () => {
    const c = ctx()
    registrarLance(c, 'K', '1', { valor: 10, quando: '2026-12-01T12:00:00Z', origem: 'concorrente' })
    registrarLance(c, 'K', '1', { valor: 9.5, quando: '2026-12-01T12:00:10Z', origem: 'voce' })
    registrarLance(c, 'K', '1', { valor: 9.5, quando: '2026-12-01T12:00:20Z', origem: 'voce' }) // repetido
    const r = classificacao(c, 'K', '1')
    expect(r.fonte).toBe('acompanhamento')
    expect(r.linhas).toHaveLength(2)
    expect(r.linhas[0]).toMatchObject({ posicao: 1, origem: 'Você', valor: 9.5, meu: true })
    expect(r.linhas[1]).toMatchObject({ posicao: 2, origem: 'Concorrente' })
    expect(classificacao(c, 'K', '2').fonte).toBe('vazio')
  })
  it('a lista do portal tem prioridade', () => {
    const c = ctx()
    registrarLance(c, 'K', '1', { valor: 10, origem: 'concorrente' })
    registrarRanking(c, 'K', '1', [{ valor: 8, posicao: 1, origem: 'Fornecedor A' }, { valor: 8.2, posicao: 2, origem: 'x', meu: true }])
    const r = classificacao(c, 'K', '1')
    expect(r.fonte).toBe('portal')
    expect(r.linhas.map((l: { origem: string }) => l.origem)).toEqual(['Fornecedor A', 'Você'])
  })
})

describe('Compras.gov.br alimenta a classificação', () => {
  const compra = '15800105900122026'
  const base = 'https://cnetmobile.estaleiro.serpro.gov.br'
  it('cada novo melhor lance entra; seu quando você está em 1º', () => {
    const c = ctx()
    const url = `${base}/comprasnet-disputa/api/v1/compras/${compra}/itens/em-disputa`
    cg.lerResposta(url, [{ numero: 1, situacao: 'Em disputa aberta', melhorValor: 10, posicao: 2, valorMeuLance: 11 }], c)
    cg.lerResposta(url, [{ numero: 1, situacao: 'Em disputa aberta', melhorValor: 9.8, posicao: 1, valorMeuLance: 9.8 }], c)
    const r = classificacao(c, compra, '1')
    expect(r.linhas.map((l: { valor: number; meu: boolean }) => [l.valor, l.meu])).toEqual([[9.8, true], [10, false]])
  })
  it('reconhece a lista de lances com participante e não a confunde com itens', () => {
    const c = ctx()
    const url = `${base}/comprasnet-disputa/api/v1/compras/${compra}/itens/2/lances`
    const r = cg.lerResposta(url, [
      { identificacaoParticipante: 'Fornecedor 1', valorLance: 50.1, dataHora: '2026-12-01T10:00:00', posicao: 1 },
      { identificacaoParticipante: 'Fornecedor 2', valorLance: 51, dataHora: '2026-12-01T09:59:00', posicao: 2, lanceProprio: true },
    ], c)
    expect(r.eventos).toHaveLength(0)
    const k = classificacao(c, compra, '2')
    expect(k.fonte).toBe('portal')
    expect(k.linhas[1]).toMatchObject({ origem: 'Você', valor: 51, meu: true })
  })
  it('lista só de valores (ambígua) não vira classificação', () => {
    const c = ctx()
    cg.lerResposta(`${base}/comprasnet-disputa/api/v1/compras/${compra}/itens/2/lances`, [{ valorLance: 50 }, { valorLance: 49 }], c)
    expect(classificacao(c, compra, '2').fonte).toBe('vazio')
  })
})
