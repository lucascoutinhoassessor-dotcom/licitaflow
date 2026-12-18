import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { lerMarcasMes, lerMes, mesesDisponiveis, resumirHistorico } from './mercado-historico.js'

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

describe('marcas do recorte (carga do Painel de Preços)', () => {
  const p = pasta({
    '2026-10': [linha('2026-10-05', 'SP', '10.00000000', 1, { compras: [1], orgaos: [1], empresas: [1] })],
    '2026-11': [linha('2026-11-03', 'SP', '10.00000000', 1, { compras: [2], orgaos: [1], empresas: [1] }),
      linha('2026-11-20', 'RJ', '10.00000000', 1, { compras: [3], orgaos: [2], empresas: [1] })],
  })
  mkdirSync(`${p}marcas`)
  writeFileSync(`${p}marcas/2026-11.json.gz`, gzipSync(JSON.stringify({ versao: 1, mes: '2026-11', nomes: ['ACME', 'BETA'], dias: [
    { day: '2026-11-03', uf: 'SP', m: [[0, 100.5, 2], [1, 300, 1]] },
    { day: '2026-11-20', uf: 'RJ', m: [[0, 50, 1]] },
  ] })))
  writeFileSync(`${p}marcas/estado.json`, JSON.stringify({ versao: 1, pdms: 10, consultados: 10, completa: true, publicado: '2026-12-01' }))

  it('conta marcas distintas e ordena por valor, com o filtro de UF e de dias', () => {
    const r = resumirHistorico({ de: '2026-11-01', ate: '2026-11-30' }, p)
    expect(r.indicadores!.marcas).toBe(2)
    expect(r.marcas).toMatchObject({ total: 2, itens: 4, mesesSemMarcas: 0, carga: { completa: true, consultados: 10 } })
    expect(r.marcas.lista).toEqual([{ marca: 'BETA', valor: 300, itens: 1 }, { marca: 'ACME', valor: 150.5, itens: 3 }])
    expect(resumirHistorico({ de: '2026-11-01', ate: '2026-11-30', uf: 'RJ' }, p).marcas.lista).toEqual([{ marca: 'ACME', valor: 50, itens: 1 }])
    expect(resumirHistorico({ de: '2026-11-01', ate: '2026-11-10' }, p).marcas.itens).toBe(3)
  })

  it('mês sem arquivo de marcas não vira zero', () => {
    const r = resumirHistorico({ de: '2026-10-01', ate: '2026-11-30' }, p)
    expect(r.marcas).toMatchObject({ total: 2, mesesSemMarcas: 1 })
    const s = resumirHistorico({ de: '2026-10-01', ate: '2026-10-31' }, p)
    expect(s.indicadores!.marcas).toBeNull()
    expect(s.marcas).toMatchObject({ total: null, lista: [], mesesSemMarcas: 1 })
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
  it('arquivos de marcas: só meses do panorama, nomes válidos e cada dia×UF uma vez', () => {
    const pasta = fileURLToPath(new URL('./dados-mercado-historico/marcas/', import.meta.url))
    for (const mes of meses) {
      if (!existsSync(`${pasta}${mes}.json.gz`)) continue
      const m = lerMarcasMes(mes)
      expect(m).not.toBeNull()
      const vistos = new Set<string>()
      for (const d of m!.dias) {
        expect(vistos.has(`${d.day}/${d.uf}`)).toBe(false)
        vistos.add(`${d.day}/${d.uf}`)
        for (const [i, valor, n] of d.m) {
          expect(m!.nomes[i]).toBeTruthy()
          expect(valor).toBeGreaterThanOrEqual(0)
          expect(n).toBeGreaterThan(0)
        }
      }
    }
  })
})
