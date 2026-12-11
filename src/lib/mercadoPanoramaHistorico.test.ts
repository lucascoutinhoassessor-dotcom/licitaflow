import { describe, expect, it } from 'vitest'
import { resumirPanoramaAmostra } from './mercadoPanorama'
import { resumirIndicadoresPanorama } from './mercadoPanoramaIndicadores'
import { MERCADO_HISTORICO_VERIFICADO, selecionarPanoramaMercado } from './mercadoPanoramaHistorico'

const f = { de:'2026-10-01', ate:'2026-11-30', uf:'' }
const pa = MERCADO_HISTORICO_VERIFICADO.panorama
const ind = MERCADO_HISTORICO_VERIFICADO.indicadores
const cent = (v: string) => BigInt(v.replace('.',''))

describe('panorama histórico verificado', () => {
  it('usa os mesmos pares de data e UF no mapa e nos indicadores; reconcilia os três eixos sem erro de arredondamento',()=>{
    expect(pa.dias.length).toBe(2865)
    expect(ind.dias.length).toBe(2865)
    const chaves = new Set<string>()
    for(let i=0; i<pa.dias.length; i++){
      const p=pa.dias[i], a=ind.dias[i], k=p.day+'/'+p.uf
      expect(chaves.has(k)).toBe(false)
      chaves.add(k)
      expect([p.day,p.uf]).toEqual([a.day,a.uf])
      for(const dados of Object.values(a.eixos as Record<string, { valor: string }[]>))
        expect(dados.reduce((n,d)=>n+cent(d.valor),0n)).toBe(cent(p.amount))
    }
  })
  it('soma o mesmo valor por mapa, série mensal e três dimensões; sem inventar mês ausente',()=>{
    const a=resumirPanoramaAmostra(f,pa), i=resumirIndicadoresPanorama(f,ind)!
    expect(a).toMatchObject({itens:113699,de:'2026-10-01',ate:'2026-11-20'})
    expect(i).toMatchObject({compras:26702,orgaos:1716,dias:51,ufs:27})
    expect(a.porUf).toHaveLength(27)
    expect(a.porMes).toMatchObject([{mes:'2026-10',itens:44823},{mes:'2026-11',itens:68876}])
    const total=18002204720.3376
    expect(a.valor).toBeCloseTo(total,2)
    expect(a.porMes.reduce((n,v)=>n+v.valor,0)).toBeCloseTo(total,2)
    for(const partes of Object.values(i.partes))
      expect(partes.reduce((n,p)=>n+p.valor,0)).toBeCloseTo(total,2)
    expect(resumirPanoramaAmostra({...f,de:'2026-12-01',ate:'2026-12-10'},pa).porMes).toEqual([])
  })
  it('deduplica compras e órgãos de outubro e novembro, inclusive com seleção por estado',()=>{
    const [out,nov]=[
      resumirIndicadoresPanorama({...f,ate:'2026-10-31'},ind)!,
      resumirIndicadoresPanorama({...f,de:'2026-11-01'},ind)!,
    ]
    expect(out.compras + nov.compras).toBe(26811)
    expect(resumirIndicadoresPanorama(f,ind)!.compras).toBe(26702)
    expect(out.orgaos + nov.orgaos).toBe(2653)
    expect(resumirIndicadoresPanorama(f,ind)!.orgaos).toBe(1716)
    for(const {uf} of resumirPanoramaAmostra(f,pa).porUf) {
      const a=resumirPanoramaAmostra({...f,uf},pa), i=resumirIndicadoresPanorama({...f,uf},ind)!
      expect(i.ufs).toBe(1)
      expect(i.dias).toBe(a.porMes.reduce((n,m)=>n+m.dias,0))
      for(const partes of Object.values(i.partes))
        expect(partes.reduce((n,p)=>n+p.valor,0)).toBeCloseTo(a.valor,2)
    }
  })
  it('inclui apenas setembro no lote e preserva todos os totais de outubro e novembro',()=>{
    const trimestre={...f,de:'2026-09-01'}
    const x=resumirPanoramaAmostra(trimestre,pa)
    expect(x.porMes.map(m=>[m.mes,m.itens,m.dias])).toEqual([
      ['2026-09',43772,30], ['2026-10',44823,31], ['2026-11',68876,20],
    ])
    expect(x.itens).toBe(157471)
    const set=resumirIndicadoresPanorama({...trimestre,ate:'2026-09-30'},ind)
    expect(set).toMatchObject({compras:13290,orgaos:1286,catalogo:29,empresas:9317,dias:30,ufs:27,marcas:null})
    expect(resumirPanoramaAmostra({...f,de:'2026-08-01',ate:'2026-08-31'},pa).porMes).toEqual([])
  })

  it('mantém a coleta atual inalterada e nunca combina snapshots com IDs distintos',()=>{
    const atual={panorama:{...pa,dias:pa.dias.slice(0,1)},indicadores:{...ind,dias:ind.dias.slice(0,1)}}
    expect(selecionarPanoramaMercado('historico',atual)).toBe(MERCADO_HISTORICO_VERIFICADO)
    expect(selecionarPanoramaMercado('coleta',atual)).toBe(atual)
    expect(selecionarPanoramaMercado('coleta',null)).toBeUndefined()
    expect(resumirPanoramaAmostra(f,selecionarPanoramaMercado('coleta')?.panorama).itens).toBe(22543)
  })

  it('conta só códigos oficiais e CNPJs desta cobertura, deduplicados no período e na UF',()=>{
    const x = resumirIndicadoresPanorama(f,ind)!
    const out = resumirIndicadoresPanorama({...f,ate:'2026-10-31'},ind)!
    const nov = resumirIndicadoresPanorama({...f,de:'2026-11-01'},ind)!
    expect(x).toMatchObject({catalogo:25091,empresas:17768,marcas:null})
    expect(out).toMatchObject({catalogo:475,empresas:9805,marcas:null})
    expect(nov).toMatchObject({catalogo:24923,empresas:10918,marcas:null})
    const ativosRJ=ind.dias.filter(d=>d.uf==='RJ' && d.day>=f.de && d.day<=f.ate)
    expect(resumirIndicadoresPanorama({...f,uf:'RJ'},ind)).toMatchObject({
      catalogo:new Set(ativosRJ.flatMap(d=>d.catalogo)).size,
      empresas:new Set(ativosRJ.flatMap(d=>d.empresas)).size,
      marcas:null,
    })
    const periodoAntigo=ind.dias.filter(x=>x.day>=f.de && x.day<=f.ate)
    const soma=(l: typeof ind.dias,c: 'resultadosComCatalogo'|'resultadosComEmpresa')=>l.reduce((s,x)=>s+x[c],0)
    expect(soma(periodoAntigo,'resultadosComCatalogo')).toBe(60345)
    expect(soma(periodoAntigo,'resultadosComEmpresa')).toBe(109191)
    for (const [j,p] of pa.dias.entries()) {
      expect(ind.dias[j].resultadosComCatalogo).toBeLessThanOrEqual(p.outcomes)
      expect(ind.dias[j].resultadosComEmpresa).toBeLessThanOrEqual(p.outcomes)
      expect(ind.dias[j].catalogo.length).toBeLessThanOrEqual(ind.dias[j].resultadosComCatalogo)
      expect(ind.dias[j].empresas.length).toBeLessThanOrEqual(ind.dias[j].resultadosComEmpresa)
    }
    expect(ind.dias.every(d=>!('marcas' in d))).toBe(true)
  })

  it('não trata cobertura ausente como zero e descarta uma dimensão inválida sem perder as outras',()=>{
    expect(resumirIndicadoresPanorama(f)).toMatchObject({catalogo:null,empresas:null,marcas:null})
    const d=ind.dias.find(x=>x.day>=f.de)!
    const r=resumirIndicadoresPanorama(f,{versao:1,dias:[{...d,catalogo:[0],empresas:[1,2,2],marcas:[]}]})
    expect(r).toMatchObject({catalogo:null,empresas:2,marcas:null})
  })
})

describe('dezembros históricos no mesmo namespace verificado', () => {
  it.each([
    ['2024-12', 56400],
    ['2025-12', 47139],
  ] as const)('mostra só os resultados elegíveis do lote %s', (mes, itens) => {
    const filtros = { de: mes + '-01', ate: mes + '-31', uf: '' }
    expect(resumirPanoramaAmostra(filtros, pa).porMes).toMatchObject([{ mes, itens, dias: 31 }])
    expect(resumirIndicadoresPanorama(filtros, ind)).toMatchObject({ dias: 31, ufs: 27, catalogo: null, empresas: null, marcas: null })
  })
  it('omite lacunas e preserva os meses de 2026, inclusive na seleção combinada', () => {
    const filtros = { de: '2024-12-01', ate: '2026-12-31', uf: '' }
    const panorama = resumirPanoramaAmostra(filtros, pa)
    expect(panorama.itens).toBe(261010)
    expect(panorama.porMes.map(m => [m.mes, m.itens])).toEqual([
      ['2024-12', 56400], ['2025-12', 47139], ['2026-09', 43772], ['2026-10', 44823], ['2026-11', 68876],
    ])
    const recortes = panorama.porMes.map(({ mes }) => {
      const ate = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0).getDate()
      return resumirIndicadoresPanorama({ ...filtros, de: mes + '-01', ate: mes + '-' + ate }, ind)!
    })
    const total = resumirIndicadoresPanorama(filtros, ind)!
    expect(total.orgaos).toBeLessThan(recortes.reduce((n, r) => n + r.orgaos, 0))
    expect(total.compras).toBeLessThan(recortes.reduce((n, r) => n + r.compras, 0))
    expect(total.marcas).toBeNull()
    expect(resumirIndicadoresPanorama({ ...filtros, de:'2026-01-01', ate:'2026-08-31' }, ind)).toBeNull()
  })
})
