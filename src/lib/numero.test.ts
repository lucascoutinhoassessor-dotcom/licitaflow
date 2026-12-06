import { describe, expect, it } from 'vitest'
import { lerNumeroBR } from './numero'

describe('lerNumeroBR', () => {
  it('entende o formato brasileiro com e sem milhar', () => {
    expect(lerNumeroBR('1.234,56')).toBe(1234.56)
    expect(lerNumeroBR('1234,56')).toBe(1234.56)
    expect(lerNumeroBR('1.234.567,89')).toBe(1234567.89)
    expect(lerNumeroBR('1.500')).toBe(1500)
    expect(lerNumeroBR('R$ 2.000,00')).toBe(2000)
    expect(lerNumeroBR('0,5')).toBe(0.5)
  })
  it('aceita o valor já gravado (ponto decimal)', () => {
    expect(lerNumeroBR('1234.56')).toBe(1234.56)
    expect(lerNumeroBR('337.45')).toBe(337.45)
    expect(lerNumeroBR('99')).toBe(99)
  })
  it('vazio vira null e texto inválido vira NaN', () => {
    expect(lerNumeroBR('')).toBeNull()
    expect(lerNumeroBR('  ')).toBeNull()
    expect(lerNumeroBR(undefined)).toBeNull()
    expect(lerNumeroBR('abc')).toBeNaN()
    expect(lerNumeroBR('1,2,3')).toBeNaN()
  })
})
