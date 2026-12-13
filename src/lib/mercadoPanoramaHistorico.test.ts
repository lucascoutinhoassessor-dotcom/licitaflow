import { describe, expect, it } from 'vitest'
import { resumirPanoramaAmostra } from './mercadoPanorama'
import { resumirIndicadoresPanorama } from './mercadoPanoramaIndicadores'
import { MERCADO_HISTORICO_VERIFICADO, selecionarPanoramaMercado } from './mercadoPanoramaHistorico'

// O arquivo muda todo dia (carga diária em .github/workflows/atualizar-mercado.yml): estes testes conferem as regras
// que valem para qualquer carga, e os números fixos só dos dois dezembros preservados da carga anterior.
const pa = MERCADO_HISTORICO_VERIFICADO.panorama
const ind = MERCADO_HISTORICO_VERIFICADO.indicadores
const cent = (v: string) => BigInt(v.replace('.', ''))
const recente = pa.dias.filter((d) => d.day >= '2026-09-01')
const meses = [...new Set(recente.map((d) => d.day.slice(0, 7)))].sort()
const fim = (mes: string) => `${mes}-${new Date(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0).getDate()}`
const janela = { de: `${meses[0]}-01`, ate: fim(meses.at(-1)!), uf: '' }

describe('panorama histórico (carga diária)', () => {
  it('usa os mesmos pares de data e UF no mapa e nos indicadores; os três eixos somam o valor do dia', () => {
    expect(pa.dias.length).toBe(ind.dias.length)
    expect(pa.dias.length).toBeLessThanOrEqual(20000)
    const chaves = new Set<string>()
    for (let i = 0; i < pa.dias.length; i++) {
      const p = pa.dias[i], a = ind.dias[i], k = p.day + '/' + p.uf
      expect(chaves.has(k)).toBe(false)
      chaves.add(k)
      expect([p.day, p.uf]).toEqual([a.day, a.uf])
      expect(a.compras.length).toBeGreaterThan(0)
      for (const dados of Object.values(a.eixos as Record<string, { valor: string }[]>))
        expect(dados.reduce((n, d) => n + cent(d.valor), 0n)).toBe(cent(p.amount))
    }
  })

  it('cobre os meses recentes, com valor e indicadores coerentes', () => {
    expect(meses.length).toBeGreaterThanOrEqual(3)
    const a = resumirPanoramaAmostra(janela, pa), i = resumirIndicadoresPanorama(janela, ind)!
    expect(a.itens).toBe(recente.reduce((n, d) => n + d.outcomes, 0))
    expect(a.porUf.length).toBeGreaterThanOrEqual(26)
    expect(a.porMes.map((m) => m.mes)).toEqual(meses)
    expect(i.ufs).toBe(a.porUf.length)
    for (const partes of Object.values(i.partes)) expect(partes.reduce((n, p) => n + p.valor, 0)).toBeCloseTo(a.valor, 0)
    expect(i.compras).toBeGreaterThan(0)
    expect(i.empresas).toBeGreaterThan(0)
    expect(i.marcas).toBeNull()
  })

  it('deduplica compras, órgãos e empresas entre meses e por estado', () => {
    const porMes = meses.map((mes) => resumirIndicadoresPanorama({ ...janela, de: `${mes}-01`, ate: fim(mes) }, ind)!)
    const total = resumirIndicadoresPanorama(janela, ind)!
    for (const k of ['compras', 'orgaos'] as const) {
      expect(total[k]).toBeLessThanOrEqual(porMes.reduce((n, r) => n + r[k], 0))
      expect(total[k]).toBeGreaterThanOrEqual(Math.max(...porMes.map((r) => r[k])))
    }
    for (const { uf } of resumirPanoramaAmostra(janela, pa).porUf) {
      const a = resumirPanoramaAmostra({ ...janela, uf }, pa), i = resumirIndicadoresPanorama({ ...janela, uf }, ind)!
      expect(i.ufs).toBe(1)
      expect(i.dias).toBe(a.porMes.reduce((n, m) => n + m.dias, 0))
      expect(i.orgaosPorUf).toEqual([{ uf, orgaos: i.orgaos }])
    }
  })

  it('catálogo e empresas nunca passam do número de resultados', () => {
    for (const [j, p] of pa.dias.entries()) {
      const d = ind.dias[j] as { catalogo?: number[]; empresas?: number[]; resultadosComCatalogo?: number; resultadosComEmpresa?: number }
      if (d.resultadosComCatalogo !== undefined) expect(d.resultadosComCatalogo).toBeLessThanOrEqual(p.outcomes)
      if (d.resultadosComEmpresa !== undefined) expect(d.resultadosComEmpresa).toBeLessThanOrEqual(p.outcomes)
      if (d.catalogo && d.resultadosComCatalogo !== undefined) expect(d.catalogo.length).toBeLessThanOrEqual(d.resultadosComCatalogo)
      if (d.empresas && d.resultadosComEmpresa !== undefined) expect(d.empresas.length).toBeLessThanOrEqual(d.resultadosComEmpresa)
    }
    expect(ind.dias.every((d) => !('marcas' in d))).toBe(true)
  })

  it('mantém a coleta atual separada e nunca combina snapshots com IDs distintos', () => {
    const atual = { panorama: { ...pa, dias: pa.dias.slice(0, 1) }, indicadores: { ...ind, dias: ind.dias.slice(0, 1) } }
    expect(selecionarPanoramaMercado('historico', atual)).toBe(MERCADO_HISTORICO_VERIFICADO)
    expect(selecionarPanoramaMercado('coleta', atual)).toBe(atual)
    expect(selecionarPanoramaMercado('coleta', null)).toBeUndefined()
    expect(resumirPanoramaAmostra(janela, selecionarPanoramaMercado('coleta')?.panorama).itens).toBe(22543) // amostra da coleta atual, que não muda
  })

  it('não trata cobertura ausente como zero e descarta uma dimensão inválida sem perder as outras', () => {
    expect(resumirIndicadoresPanorama(janela)).toMatchObject({ catalogo: null, empresas: null, marcas: null })
    const d = ind.dias.find((x) => x.day >= janela.de)!
    const r = resumirIndicadoresPanorama(janela, { versao: 1, dias: [{ ...d, catalogo: [0], empresas: [1, 2, 2], marcas: [] }] })
    expect(r).toMatchObject({ catalogo: null, empresas: 2, marcas: null })
    expect(resumirPanoramaAmostra({ ...janela, de: '2026-08-01', ate: '2026-08-31' }, pa).porMes).toEqual([])
    expect(resumirIndicadoresPanorama({ ...janela, de: '2026-01-01', ate: '2026-08-31' }, ind)).toBeNull()
  })
})

describe('dezembros históricos preservados da carga anterior', () => {
  it.each([
    ['2024-12', 56400],
    ['2025-12', 47139],
  ] as const)('mostra só os resultados elegíveis do lote %s', (mes, itens) => {
    const filtros = { de: mes + '-01', ate: mes + '-31', uf: '' }
    expect(resumirPanoramaAmostra(filtros, pa).porMes).toMatchObject([{ mes, itens, dias: 31 }])
    expect(resumirIndicadoresPanorama(filtros, ind)).toMatchObject({ dias: 31, ufs: 27, catalogo: null, empresas: null, marcas: null })
  })
  it('omite lacunas entre os dezembros e os meses recentes', () => {
    const panorama = resumirPanoramaAmostra({ de: '2024-12-01', ate: janela.ate, uf: '' }, pa)
    expect(panorama.porMes.map((m) => m.mes)).toEqual(['2024-12', '2025-12', ...meses])
  })
})
