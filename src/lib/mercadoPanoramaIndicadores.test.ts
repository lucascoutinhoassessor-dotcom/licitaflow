import { describe, expect, it } from 'vitest'
import { resumirPanoramaAmostra } from './mercadoPanorama'
import { resumirIndicadoresPanorama } from './mercadoPanoramaIndicadores'

describe('indicadores com o mesmo recorte do mapa',()=>{
  it('reconcilia os valores dos três gráficos com o subtotal publicado',()=>{
    const f={de:'2026-11-01',ate:'2026-11-20',uf:''}
    const mapa=resumirPanoramaAmostra(f)
    const i=resumirIndicadoresPanorama(f)!
    expect(i).toMatchObject({compras:7936,orgaos:948,ufs:27})
    for(const partes of Object.values(i.partes)) expect(partes.reduce((s,x)=>s+x.valor,0)).toBeCloseTo(mapa.valor,3)
    expect(i.partes.modalidade.map(x=>x.rotulo)).toContain('Pregão Eletrônico')
    expect(i.partes.poder.map(x=>x.rotulo)).toContain('Não identificado')
  })
  it('respeita UF e datas, sem mostrar zero quando o recorte não tem evidência',()=>{
    const de='2026-11-01',ate='2026-11-20'
    const i=resumirIndicadoresPanorama({de,ate,uf:'RJ'})!
    expect(i.ufs).toBe(1);expect(i.compras).toBeLessThan(7936)
    const mapa=resumirPanoramaAmostra({de,ate}).porUf.find(x=>x.uf==='RJ')!
    expect(i.partes.esfera.reduce((s,x)=>s+x.valor,0)).toBeCloseTo(mapa.valor,3)
    expect(resumirIndicadoresPanorama({de:'2026-12-01',ate:'2026-12-10',uf:''})).toBeNull()
  })
  it('não duplica compra e órgão repetidos em datas diferentes',()=>{
    const eixos={esfera:[{id:'F',valor:'100.0'}],poder:[{id:'E',valor:'100.0'}],modalidade:[{id:'Pregão - Eletrônico',valor:'100.0'}]}
    const linha={day:'2026-11-01',uf:'RJ',compras:[1],orgaos:[2],eixos}
    const f={de:'2026-11-01',ate:'2026-11-20',uf:''}
    const r=resumirIndicadoresPanorama(f,{versao:1,dias:[linha,{...linha,day:'2026-11-02'}]})
    expect(r).toMatchObject({compras:1,orgaos:1,dias:2,ufs:1})
    expect(r?.partes.esfera).toEqual([{rotulo:'Federal',valor:200}])
    expect(resumirIndicadoresPanorama(f,{versao:1,dias:[linha,linha]})).toBeNull()
  })
})
