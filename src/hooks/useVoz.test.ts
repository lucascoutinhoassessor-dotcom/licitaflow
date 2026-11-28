import { describe, expect, it } from 'vitest'
import { falaTerminou, SILENCIO_MS } from './useVoz'

describe('microfone: quando a fala termina', () => {
  it('envia depois de 4,2 s sem falar', () => {
    expect(SILENCIO_MS).toBe(4200)
    expect(falaTerminou({ agora: 10_000, inicio: 0, ultimaFala: 6_000 })).toBe(null)
    expect(falaTerminou({ agora: 10_200, inicio: 0, ultimaFala: 6_000 })).toBe('silencio')
  })
  it('sem nenhuma fala, desiste depois de 9 s', () => {
    expect(falaTerminou({ agora: 8_000, inicio: 0, ultimaFala: null })).toBe(null)
    expect(falaTerminou({ agora: 9_000, inicio: 0, ultimaFala: null })).toBe('sem-fala')
  })
  it('para no máximo de 2 minutos', () => {
    expect(falaTerminou({ agora: 120_000, inicio: 0, ultimaFala: 119_900 })).toBe('maximo')
  })
})
