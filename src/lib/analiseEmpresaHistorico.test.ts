import { describe, expect, it } from 'vitest'
import { usarHistoricoNosTotais, type HistoricoVitorias } from './analiseEmpresa'

const h = { cobertura: { de: '2024-01-01', ate: '2026-12-31' }, itens: 500 } as HistoricoVitorias

describe('totais da ficha pela base própria', () => {
  it('usa a base quando a consulta ao vivo veio cortada ou achou menos', () => {
    expect(usarHistoricoNosTotais({ incompleto: true, itensVencidos: 12000 }, h, '2025-01-01')).toBe(true)
    expect(usarHistoricoNosTotais({ incompleto: false, itensVencidos: 300 }, h, '2025-01-01')).toBe(true)
  })
  it('mantém a consulta ao vivo quando ela está completa e tem tanto quanto a base', () => {
    expect(usarHistoricoNosTotais({ incompleto: false, itensVencidos: 500 }, h, '2025-01-01')).toBe(false)
  })
  it('não usa a base fora da cobertura ou sem dados', () => {
    expect(usarHistoricoNosTotais({ incompleto: true, itensVencidos: 10 }, h, '2023-06-01')).toBe(false)
    expect(usarHistoricoNosTotais({ incompleto: true, itensVencidos: 10 }, { ...h, itens: 0 }, '2025-01-01')).toBe(false)
    expect(usarHistoricoNosTotais({ incompleto: true, itensVencidos: 10 }, undefined, '2025-01-01')).toBe(false)
  })
})
