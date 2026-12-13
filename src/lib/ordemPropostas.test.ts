import { describe, expect, it } from 'vitest'
import { ordenarPorPrecoOfertado, precoOfertado } from './ordemPropostas'

describe('ordem visual dos preços ofertados', () => {
  it('é crescente, coloca desconhecidos por último e mantém empates e posições oficiais', () => {
    const lista = [
      { valorOfertado: null, chave: 'a', colocacao: 1 },
      { valorOfertado: 8, chave: 'b', colocacao: 4 },
      { valorOfertado: 5, chave: 'c', colocacao: null },
      { valorOfertado: 5, chave: 'd', colocacao: 2 },
      { valorOfertado: NaN, chave: 'e', colocacao: null },
    ]
    expect(ordenarPorPrecoOfertado(lista).map(x => [x.chave,x.colocacao])).toEqual([['c',null],['d',2],['b',4],['a',1],['e',null]])
    expect(lista.map(x => x.chave)).toEqual(['a','b','c','d','e'])
  })
  it('preserva zero explicitamente oferecido e não adivinha preço ao usar homologação', () => {
    expect(precoOfertado({ valorOfertado: 0 })).toBe(0)
    const homologado = { valorUnitario: 5, fonte: 'oficial', valorOfertado: undefined }
    expect(precoOfertado(homologado)).toBe(null)
    expect(precoOfertado({ valorOfertado: -1 })).toBe(null)
  })
})
