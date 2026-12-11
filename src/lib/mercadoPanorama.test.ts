import {describe,expect,it} from 'vitest'
import {resumirPanoramaAmostra} from './mercadoPanorama'
const f={de:'2026-11-01',ate:'2026-11-30'}
describe('mapa inicial com amostra',()=>{
 it('usa datas reais da amostra e não estende valores a períodos sem dados',()=>{
   const x=resumirPanoramaAmostra(f)
   expect(x.de).toBe('2026-11-01')
   expect(x.ate).toBe('2026-11-20')
   expect(x.itens).toBe(22543)
   expect(x.porUf.length).toBeGreaterThan(20)
   expect(resumirPanoramaAmostra({de:'2026-12-01',ate:'2026-12-09'}).porUf).toEqual([])
 })
 it('recusa repetições e ignora amostra de escopo diferente',()=>{
  const d={day:'2026-11-03',uf:'RJ',amount:'150.50',outcomes:1}
  expect(resumirPanoramaAmostra(f,{versao:1,escopo:'parcial',dias:[d,d]}).porUf).toEqual([])
  expect(resumirPanoramaAmostra(f,{versao:1,escopo:'nacional',dias:[d]}).porUf).toEqual([])
 })
})

it('reconcilia a série mensal com o mapa e com o total, sem inserir meses como zero',()=>{
  const x = resumirPanoramaAmostra({de:'2026-10-01',ate:'2026-12-31'})
  expect(x.porMes).toHaveLength(1)
  expect(x.porMes[0]).toMatchObject({mes:'2026-11',itens:22543,dias:20})
  expect(x.porMes[0].valor).toBeCloseTo(x.valor, 2)
  const rj = resumirPanoramaAmostra({de:'2026-10-01',ate:'2026-12-31',uf:'RJ'})
  expect(rj.porUf.map(u=>u.uf)).toEqual(['RJ'])
  expect(rj.porMes[0].valor).toBeCloseTo(x.porUf.find(u=>u.uf==='RJ')!.valor, 2)
  expect(rj.porMes[0].itens).toBe(rj.itens)
  expect(resumirPanoramaAmostra({de:'2026-12-01',ate:'2026-12-31',uf:'RJ'}).porMes).toEqual([])
})
