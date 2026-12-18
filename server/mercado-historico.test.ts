import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { lerMes, mesesDisponiveis, resumirHistorico } from './mercado-historico.js'

const chaves = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer).toString('base64')
const linha = (day: string, uf: string, amount: string, outcomes: number, h: Record<string, number[]>, eixos?: object) => ({
  day, uf, amount, outcomes, comCatalogo: h.catalogo?.length ?? 0,
  eixos: eixos ?? { esfera: [{ id: 'M', valor: amount }], poder: [{ id: 'E', valor: amount }], modalidade: [{ id: 'Pregão - Eletrônico', valor: amount }] },
  h: Object.fromEntries(Object.entries(h).map(([k, v]) => [k, chaves(...v)])),
})
function pasta(meses: Record<string, object[]>) {
  const p = mkdtempSync(join(tmpdir(), 'mercado-historico-')) + '/'
  for (const [mes, dias] of Object.entries(meses)) writeFileSync(`${p}${mes}.json.gz`, gzipSync(JSON.stringify({ versao: 2, mes, dias })))
  return p
}

describe('histórico da Análise de mercado no servidor', () => {
  const p = pasta({
    '2025-01': [linha('2025-01-10', 'SP', '100.00000000', 3, { compras: [1, 2], orgaos: [10], empresas: [7], catalogo: [5] }),
      linha('2025-01-10', 'RJ', '50.00000000', 1, { compras: [3], orgaos: [11], empresas: [7], catalogo: [] })],
    '2026-08': [{ ...linha('2026-08-01', 'SP', '40.00000000', 2, { compras: [2, 4], orgaos: [10, 12], empresas: [8], catalogo: [5, 6] }), suspeitas: { compras: 1, valor: '108720000000.00' } }],
  })

  it('soma o período, deduplica entre meses e conta órgãos por UF', () => {
    const r = resumirHistorico({ de: '2025-01-01', ate: '2026-08-31' }, p)
    expect(r.geral.valor).toBe(190)
    expect(r.geral.itens).toBe(6)
    expect(r.geral.porMes.map(m => m.mes)).toEqual(['2025-01', '2026-08'])
    expect(r.geral.porUf.map(u => u.uf)).toEqual(['SP', 'RJ'])
    expect(r.indicadores).toMatchObject({ compras: 4, orgaos: 3, empresas: 2, catalogo: 2, ufs: 2, dias: 2, marcas: null })
    expect(r.indicadores!.orgaosPorUf).toEqual([{ uf: 'SP', orgaos: 2 }, { uf: 'RJ', orgaos: 1 }])
    expect(r.indicadores!.partes.esfera).toEqual([{ rotulo: 'Municipal', valor: 190 }])
    expect(r.ultimoDia).toBe('2026-08-01')
    expect(r.primeiroMes).toBe('2025-01')
    expect(r.descartadas).toEqual({ compras: 1, valor: 108720000000 })
    expect(resumirHistorico({ de: '2025-01-01', ate: '2025-01-31' }, p).descartadas).toEqual({ compras: 0, valor: 0 })
  })

  it('filtra por UF sem perder o mapa geral', () => {
    const r = resumirHistorico({ de: '2025-01-01', ate: '2025-01-31', uf: 'RJ' }, p)
    expect(r.geral.porUf.length).toBe(2)
    expect(r.recorte).toMatchObject({ valor: 50, itens: 1, porUf: [{ uf: 'RJ' }] })
    expect(r.indicadores).toMatchObject({ compras: 1, ufs: 1, catalogo: null })
  })

  it('período sem dados não vira zero', () => {
    const r = resumirHistorico({ de: '2025-06-01', ate: '2025-06-30' }, p)
    expect(r.recorte.de).toBeNull()
    expect(r.indicadores).toBeNull()
    expect(() => resumirHistorico({ de: '2025-02-01', ate: '2025-01-01' }, p)).toThrow('Período')
  })
})

describe('arquivos publicados (carga diária)', () => {
  const meses = mesesDisponiveis()
  it.runIf(meses.length > 0)('cada dia×UF aparece uma vez e os três eixos somam o valor do dia', () => {
    for (const mes of meses) {
      const vistos = new Set<string>()
      for (const d of lerMes(mes)) {
        const k = `${d.day}/${d.uf}`
        expect(vistos.has(k)).toBe(false)
        vistos.add(k)
        expect(d.h.compras.length).toBeGreaterThan(0)
        for (const partes of Object.values(d.eixos)) expect(partes.reduce((s, [, v]) => s + v, 0)).toBeCloseTo(d.valor, 2)
        expect(d.comCatalogo).toBeLessThanOrEqual(d.itens)
      }
    }
  })
})
