import { describe, expect, it } from 'vitest'
import { PADRAO, estimarImportacao } from './importacao'

const base = { ...PADRAO, precoUnitario: 10, moeda: 'USD', quantidade: 1000, cambio: 5, freteInternacional: 1000, seguroPct: 0, taxaSiscomex: 0, iiPct: 20, ipiPct: 10, icmsPct: 18 }

describe('estimativa de importação', () => {
  it('calcula valor aduaneiro, tributos em cascata e ICMS por dentro', () => {
    const r = estimarImportacao(base)
    // VA = (10.000 + 1.000) × 5 = 55.000
    expect(r.valorAduaneiro).toBe(55000)
    expect(r.ii).toBe(11000) // 20%
    expect(r.ipi).toBe(6600) // 10% de (VA + II)
    expect(r.pis).toBe(1155) // 2,1%
    expect(r.cofins).toBe(5307.5) // 9,65%
    expect(r.afrmm).toBe(400) // 8% do frete marítimo (1.000 × 5)
    const baseIcms = (55000 + 11000 + 6600 + 1155 + 5307.5 + 400) / 0.82
    expect(r.icms).toBeCloseTo(baseIcms * 0.18, 1)
    expect(r.custoUnitario).toBeCloseTo(r.custoTotal / 1000, 2)
    expect(r.premissas.join(' ')).toContain('II 20%')
  })

  it('CIF já inclui frete e seguro; aéreo não tem AFRMM', () => {
    const r = estimarImportacao({ ...base, incoterm: 'CIF', transporte: 'aereo', seguroPct: 1 })
    expect(r.valorAduaneiro).toBe(50000)
    expect(r.afrmm).toBe(0)
    expect(r.seguroBRL).toBe(0)
  })

  it('regime 2027: CBS no lugar de PIS/COFINS', () => {
    const r = estimarImportacao({ ...base, regime: '2027', cbsPct: 8.8 })
    expect(r.pis + r.cofins).toBe(0)
    expect(r.cbs).toBe(4840)
    expect(r.premissas.join(' ')).toContain('CBS 8.8%')
  })

  it('prazo e margem: compara com o edital e com o preço de venda', () => {
    const r = estimarImportacao({ ...base, prazoEditalDias: 30, precoVendaUnitario: 200 })
    expect(r.prazoTotalDias).toBe(85)
    expect(r.prazoCompativel).toBe(false)
    expect(r.viavel).toBe('nao')
    expect(r.avisos.join(' ')).toContain('passa do prazo')
    const ok = estimarImportacao({ ...base, prazoEditalDias: 120, precoVendaUnitario: 200 })
    expect(ok.margemPct).toBeGreaterThan(20)
    expect(ok.viavel).toBe('sim')
  })

  it('sem NCM avisa para conferir alíquotas e licenças', () => {
    expect(estimarImportacao(base).avisos.join(' ')).toContain('Sem NCM')
  })
})
