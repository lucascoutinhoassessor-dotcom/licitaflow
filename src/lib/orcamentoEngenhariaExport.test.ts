import {describe,expect,it} from 'vitest'
import {strFromU8,unzipSync} from 'fflate'
import {PDFDocument} from 'pdf-lib'
import {calcularOrcamento,novaLinha} from './orcamentoEngenharia'
import {exportarOrcamentoPdf,exportarOrcamentoXlsx} from './orcamentoEngenhariaExport'

const modelo=calcularOrcamento([{...novaLinha(1),codigo:'001',descricao:'=A&B',unidade:'m²',quantidade:'2,5',materiais:'50,12',mes:'2'}],'20')
const id={titulo:'Serviço & Engenharia',empresa:'Empresa Exemplo',cnpj:'00.000.000/0001-01'}
describe('arquivos locais do orçamento',()=>{
  it('gera as abas do orçamento, células numéricas com fórmulas e textos não executáveis',()=>{
    const x=unzipSync(exportarOrcamentoXlsx(modelo,id))
    const wb=strFromU8(x['xl/workbook.xml'])
    const s=strFromU8(x['xl/worksheets/sheet1.xml'])
    expect(wb).toContain('name="Orçamento"')
    expect(wb).toContain('name="Curva ABC"')
    expect(wb).toContain('name="Cronograma"')
    expect(s).toContain('t="inlineStr"><is><t xml:space="preserve">=A&amp;B')
    expect(s).toContain('<f>ROUND(D7*I7*(1+N7),2)</f><v>150.36</v>')
    expect(Object.keys(x).some(k=>k.includes('xl/media/'))).toBe(false)
  })
  it('liga resumo, custos, ABC e cronograma ao orçamento, sem inventar fontes',()=>{
    const x=unzipSync(exportarOrcamentoXlsx(modelo,{...id,processo:'Pregão 001/2026'}))
    const txt=(k:string)=>strFromU8(x[k])
    const wb=txt('xl/workbook.xml')
    expect(wb).toContain('fullCalcOnLoad="1"')
    for(const nome of ['Resumo','Composição de custos','Referências utilizadas'])expect(wb).toContain('name="'+nome+'"')
    expect(txt('xl/worksheets/sheet1.xml')).toContain('<autoFilter ref="A6:N7"/>')
    expect(txt('xl/worksheets/sheet1.xml')).toContain('topLeftCell="A7"')
    expect(txt('xl/worksheets/sheet1.xml')).toContain('fitToWidth="1"')
    expect(txt('xl/worksheets/sheet2.xml')).toContain('RANK(I4,$I$4:$I$4,0)')
    expect(txt('xl/worksheets/sheet2.xml')).toContain('MATCH(ROW()-3,$J$4:$J$4,0)')
    expect(txt('xl/worksheets/sheet2.xml')).not.toContain('ROWS($A$4:A4)')
    expect(txt('xl/worksheets/sheet2.xml')).toContain("SUM('Orçamento'!K7)")
    expect(txt('xl/worksheets/sheet3.xml')).toContain("SUMIF('Orçamento'!$L$7:$L$7,G5,'Orçamento'!$K$7:$K$7)")
    expect(txt('xl/worksheets/sheet4.xml')).toContain("Pregão 001/2026")
    expect(txt('xl/worksheets/sheet4.xml')).toContain("'Orçamento'!K8")
    expect(txt('xl/charts/chart1.xml')).toContain('Resumo!$B$5:$B$6')
    expect(txt('xl/worksheets/sheet6.xml')).toContain('nenhuma base oficial vinculada')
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

it('exporta o BDI próprio editável e a taxa aplicada sem multiplicar a taxa geral duas vezes',()=>{
  const r=calcularOrcamento([{...novaLinha(1),descricao:'Obra',unidade:'un',quantidade:'1',materiais:'100',bdiProprio:'0'}],'20')
  const p=unzipSync(exportarOrcamentoXlsx(r,id))
  const o=strFromU8(p['xl/worksheets/sheet1.xml'])
  expect(o).toContain('<c r="M7" s="11"><v>0</v></c>')
  expect(o).toContain('<f>ROUND(D7*I7*(1+N7),2)</f><v>100</v>')
  expect(o).toContain('IF(M7=&quot;&quot;,$B$4,M7)')
  expect(o).toContain('<c r="D4" s="7"><v>1</v></c>')
  const sem=calcularOrcamento([{...novaLinha(1),descricao:'Obra',unidade:'un',quantidade:'1',materiais:'100',bdiProprio:'20'}],'30',{aplicarBdi:false})
  const semXml=strFromU8(unzipSync(exportarOrcamentoXlsx(sem,id))['xl/worksheets/sheet1.xml'])
  expect(semXml).toContain('<c r="D4" s="7"><v>0</v></c>')
  expect(semXml).toContain('<f>ROUND(D7*I7*(1+N7),2)</f><v>100</v>')
})
