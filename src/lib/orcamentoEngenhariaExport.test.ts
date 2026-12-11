import {describe,expect,it} from 'vitest'
import {strFromU8,unzipSync} from 'fflate'
import {PDFDocument} from 'pdf-lib'
import {calcularOrcamento,novaLinha} from './orcamentoEngenharia'
import {exportarOrcamentoPdf,exportarOrcamentoXlsx} from './orcamentoEngenhariaExport'

const modelo=calcularOrcamento([{...novaLinha(1),codigo:'001',descricao:'=A&B',unidade:'m²',quantidade:'2,5',materiais:'50,12',mes:'2'}],'20')
const id={titulo:'Serviço & Engenharia',empresa:'Empresa Exemplo',cnpj:'00.000.000/0001-01'}
describe('arquivos locais do orçamento',()=>{
  it('gera três abas, células numéricas com fórmulas e textos não executáveis',()=>{
    const x=unzipSync(exportarOrcamentoXlsx(modelo,id))
    const wb=strFromU8(x['xl/workbook.xml'])
    const s=strFromU8(x['xl/worksheets/sheet1.xml'])
    expect(wb).toContain('name="Orçamento"')
    expect(wb).toContain('name="Curva ABC"')
    expect(wb).toContain('name="Cronograma"')
    expect(s).toContain('t="inlineStr"><is><t xml:space="preserve">=A&amp;B')
    expect(s).toContain('<f>ROUND(D7*I7*(1+$B$4),2)</f><v>150.36</v>')
    expect(Object.keys(x).some(k=>k.includes('xl/media/'))).toBe(false)
  })
  it('gera PDF A4 compacto no caso curto, sem requerer imagem',async()=>{
    const pdf=await PDFDocument.load(await exportarOrcamentoPdf(modelo,id))
    expect(pdf.getPageCount()).toBe(1)
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(595.28)
  })
  it('pagina orçamentos extensos sem cortar linhas longas',async()=>{
    const linhas=Array.from({length:60},(_,i)=>({...novaLinha(i),descricao:'Serviço '.repeat(27)+i,unidade:'m²',quantidade:'1',materiais:String(i+1),mes:String(i+1)}))
    const pdf=await PDFDocument.load(await exportarOrcamentoPdf(calcularOrcamento(linhas,'0'),id))
    expect(pdf.getPageCount()).toBeGreaterThan(4)
  })
  it('não exporta orçamento inválido',async()=>{
    const invalido=calcularOrcamento([novaLinha(1)],'0')
    expect(()=>exportarOrcamentoXlsx(invalido,id)).toThrow('Orçamento incompleto')
    await expect(exportarOrcamentoPdf(invalido,id)).rejects.toThrow('Orçamento incompleto')
  })
})
