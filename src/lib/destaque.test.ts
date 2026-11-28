import { describe, expect, it } from 'vitest'
import { raizesBusca, trechosDestaque } from './destaque'

const marcados = (texto: string, busca: string) => trechosDestaque(texto, raizesBusca(busca)).filter(t => t.destaque).map(t => t.texto)

describe('destaque da busca', () => {
  it('marca singular, plural e maiúscula', () => {
    expect(marcados('Aquisição de camisas. Camisa branca', 'camisa')).toEqual(['camisas', 'Camisa'])
  })
  it('ignora acento e aceita vários termos separados por ;', () => {
    expect(marcados('Locação de notebooks e computadores', 'locacao; computador')).toEqual(['Locação', 'computadores'])
  })
  it('não marca palavras vazias nem quando não há busca', () => {
    expect(marcados('camisa de algodão', 'de')).toEqual([])
    expect(trechosDestaque('texto', [])).toEqual([{ texto: 'texto', destaque: false }])
  })
  it('preserva o texto inteiro', () => {
    const t = 'Bota e camisa, tamanho G.'
    expect(trechosDestaque(t, raizesBusca('camisa bota')).map(x => x.texto).join('')).toBe(t)
  })
})
