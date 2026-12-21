import {describe, expect, it} from 'vitest'
import {calcularOrcamento, decimal, decimalCusto, novaLinha} from './orcamentoEngenharia'

const item = (id: number, materiais: string, mes='1') => ({...novaLinha(id), descricao:`Serviço ${id}`, unidade:'m²', quantidade:'2,5', materiais, mes})

describe('orçamento de serviços', () => {
  it('separa custos diretos, BDI e total', () => {
    const base = [item(1,'50,12'), {...item(2,'7','2'), maoObra:'3'}]
    const r = calcularOrcamento(base,'20')
    expect(r.erros).toEqual([])
    expect([r.direto,r.acrescimo,r.total]).toEqual([150.3,30.06,180.36])
    expect(calcularOrcamento(base,'0').total).toBe(150.3)
  })
  it('recusa ausência de custo e mantém zero explícito', () => {
    expect(calcularOrcamento([item(1,'')],'0').erros.length).toBeGreaterThan(0)
    const r = calcularOrcamento([item(1,'0')],'0')
    expect(r.erros).toEqual([])
    expect(r.abc[0].faixa).toBe('—')
  })
  it('recusa separadores ambíguos, negativos e etapas inválidas', () => {
    expect(['1.200,99','-1','1e3','1,2,3',''].map(decimal)).toEqual([null,null,null,null,null])
    expect(calcularOrcamento([item(1,'10','61')],'NaN').erros).toHaveLength(2)
  })
  it('agrupa etapas e concilia o acumulado com o total', () => {
    const r = calcularOrcamento([item(1,'10'),item(2,'2','3'),item(3,'8','3')],'17,5')
    expect(r.cronograma.map(x => x.valor)).toEqual([29.38,0,29.38])
    expect(r.cronograma.at(-1)?.acumulado).toBe(r.total)
  })
  it('ordena a Curva ABC pelo valor, inclusive o item que cruza a faixa', () => {
    const r = calcularOrcamento([item(1,'4'),item(2,'81'),item(3,'15')],'0')
    expect(r.abc.map(x => [x.id,x.faixa])).toEqual([[2,'A'],[3,'B'],[1,'C']])
    expect(r.abc.at(-1)?.acumulado).toBe(1)
  })
})

it('agrupa a Curva ABC sem perder etapas de um serviço parcelado', () => {
  const a = {...item(1,'3'), codigo:'001', descricao:' Limpeza '}
  const b = {...item(2,'4','2'), codigo:'001', descricao:'Limpeza'}
  const r = calcularOrcamento([a,b],'0')
  expect(r.abc.map(x=>x.total)).toEqual([17.5])
  expect(r.cronograma.map(x=>x.valor)).toEqual([7.5,10])
})

it('arredonda custos fracionários muito pequenos sem gerar NaN', () => {
  const r = calcularOrcamento([{...item(1,'0,0001'),quantidade:'0,0001'}],'0')
  expect(r.erros).toEqual([])
  expect(r.total).toBe(0)
})


it('aceita dinheiro brasileiro copiado sem reformular quantidades ou BDI', () => {
  expect(decimalCusto('R$ 1.250,1234')).toBe(1250.1234)
  expect(decimalCusto('2.350,15')).toBe(2350.15)
  expect(decimalCusto('1.250')).toBe(1.25)
  expect(decimalCusto('1,2,3')).toBeNull()
  expect(decimalCusto('USD 1.250,00')).toBeNull()
  expect(calcularOrcamento([item(1,'1.250,10')],'5').total).toBe(3281.51)
  expect(calcularOrcamento([{...item(1,'10'),quantidade:'1.250,10'}],'0').erros).toHaveLength(1)
})

it('usa BDI geral, zero explícito e substituição em linhas distintas sem dupla incidência',()=>{
 const linhas=[item(1,'40'), {...item(2,'40'),bdiProprio:'0'}, {...item(3,'40','2'),bdiProprio:'5,5'}]
 const r=calcularOrcamento(linhas,'20')
 expect(r.erros).toEqual([])
 expect(r.linhas.map(x=>[x.direto,x.bdiEfetivo,x.total])).toEqual([[100,.2,120],[100,0,100],[100,.055,105.5]])
 expect([r.direto,r.acrescimo,r.total]).toEqual([300,25.5,325.5])
 expect(r.cronograma.at(-1)?.acumulado).toBe(r.total)
 expect(r.abc.reduce((a,x)=>a+x.total,0)).toBe(r.total)
 expect(r.bdiDiferenciado).toBe(true)
 expect(calcularOrcamento(linhas,'20',{aplicarBdi:false}).total).toBe(300)
})

it('não valida taxa individual fora do modo BDI; valida no modo ativo',()=>{
 for(const bdiProprio of ['-1','abc','1000,01']){
   const linha={...item(1,'40'),bdiProprio}
   expect(calcularOrcamento([linha],'20').erros[0]).toContain('BDI do item')
   expect(calcularOrcamento([linha],'inválido',{aplicarBdi:false}).total).toBe(100)
 }
 expect(calcularOrcamento([{...item(1,'40'),bdiProprio:'1000'}],'0').total).toBe(1100)
})
