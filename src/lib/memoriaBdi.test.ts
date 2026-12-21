import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import { calcularMemoriaBdi, componentesBdiVazios } from './memoriaBdi'
import { calcularOrcamento, novaLinha } from './orcamentoEngenharia'
import { exportarOrcamentoPdf, exportarOrcamentoXlsx } from './orcamentoEngenhariaExport'

const componentes = {ac:'4',s:'0,5',r:'1',g:'0,25',df:'1',l:'6',i:'7'}
const item = {...novaLinha(1), descricao:'Montagem', unidade:'un.', quantidade:'10', maoObra:'100'}
const id = {titulo:'Projeto de orçamento',empresa:'Empresa teste',cnpj:''}
const esperado = (1+.04+.005+.01+.0025)*(1+.01)*(1+.06)/(1-.07)-1

describe('componentes do BDI', ()=>{
  it('calcula separadamente numerador, tributos e preços com e sem a taxa', ()=>{
    const r = calcularOrcamento([item],componentes)
    expect(r.erros).toEqual([])
    expect(r.memoriaBdi?.taxas.g).toEqual(.0025)
    expect(r.bdi).toBeCloseTo(esperado,13)
    expect(r.direto).toBe(1000)
    expect(r.total).toBe(1217.38)
    expect(r.cronograma[0].valor).toBe(r.total)
  })
  it('distingue zeros explícitos de campos vazios', ()=>{
    expect(calcularMemoriaBdi(componentesBdiVazios()).erro).toContain('AC')
    const zeros = {ac:'0',s:'0',r:'0',g:'0',df:'0',l:'0',i:'0'}
    expect(calcularMemoriaBdi(zeros).memoria?.bdi).toBe(0)
    expect(calcularMemoriaBdi({...zeros, i:''}).erro).toContain('I')
  })
  it.each(['100','101','1e2','-1','1,23456','abc','1.2.3'])('rejeita tributos inválidos: %s', i=>{
    const m = calcularMemoriaBdi({...componentes,i})
    expect(m.memoria).toBeUndefined()
    expect(m.erro).toBeTruthy()
  })
  it('não exporta cálculo com denominador inválido ou valor fora do limite', ()=>{
    expect(calcularMemoriaBdi({...componentes,i:'99,9999'}).erro).toContain('limite')
    expect(()=>exportarOrcamentoXlsx(calcularOrcamento([item],{...componentes,i:'100'}),id)).toThrow()
  })
  it('exporta aba opcional com taxas editáveis e referência do orçamento ao BDI calculado', ()=>{
    const r=calcularOrcamento([item],componentes)
    const f=unzipSync(exportarOrcamentoXlsx(r,id))
    expect(strFromU8(f['xl/workbook.xml'])).toContain('Memória BDI')
    expect(strFromU8(f['xl/worksheets/sheet1.xml'])).toContain("'Memória BDI'!B11")
    const form=strFromU8(f['xl/worksheets/sheet4.xml'])
    expect(form).toContain('B10&gt;=1')
    expect(form).toContain('(1+SUM(B4:B7))*(1+B8)*(1+B9)/(1-B10)-1')
    expect(form).toContain('<v>0.07</v>')
    const m=unzipSync(exportarOrcamentoXlsx(calcularOrcamento([item],'22,5'),id))
    expect(strFromU8(m['xl/workbook.xml'])).not.toContain('Memória BDI')
  })
  it('acrescenta uma página A4 de memória apenas no modo por componentes',async()=>{
    const n = async (b:Parameters<typeof calcularOrcamento>[1])=>(await PDFDocument.load(await exportarOrcamentoPdf(calcularOrcamento([item],b),id))).getPages()
    const analitico=await n(componentes)
    expect(analitico.length).toBe((await n('22,5')).length+1)
    expect(analitico.at(-1)?.getWidth()).toBeCloseTo(595.28)
  })
})
