import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { calcularOrcamento, incluirComposicaoPropria, novaLinha, situacaoCustoReferencia } from './orcamentoEngenharia'
import { exportarOrcamentoXlsx } from './orcamentoEngenhariaExport'
import { CABECALHO_CSV_REFERENCIA as header, lerCsvEngenharia } from './referenciasEngenhariaArquivo'

const lote=lerCsvEngenharia(header+'\nR001;Serviço do arquivo;h;composicao;Equipe;12,50;RJ;2026-10;sem_desoneracao','proprio.csv')
const manual={...novaLinha(1),codigo:'M001',descricao:'Serviço manual',unidade:'h',quantidade:'1',materiais:'100'}

describe('orçamento com referência de arquivo próprio',()=>{
  it('acrescenta nova linha sem substituir serviço existente, sem preencher quantidade nem aplicar BDI',()=>{
    const linhas=incluirComposicaoPropria([manual],2,lote.itens[0],lote)
    expect(linhas[0]).toBe(manual)
    expect(linhas[1]).toMatchObject({codigo:'R001',quantidade:'',outros:'12.50',materiais:'',procedencia:{fonte:'PRÓPRIA',competencia:'2026-10',regime:'sem_desoneracao'}})
    expect(calcularOrcamento(linhas,'0').erros).toHaveLength(1)
    expect(incluirComposicaoPropria([novaLinha(1)],2,lote.itens[0],lote)).toHaveLength(1)
    const lotes=Array.from({length:60},(_,n)=>({...manual,id:n+1}))
    expect(incluirComposicaoPropria(lotes,61,lote.itens[0],lote)).toBe(lotes)
    expect(incluirComposicaoPropria([manual],2,lote.itens[0],{...lote,fonte:'SINAPI'})).toEqual([manual])
  })
  it('conserva custo original e identifica alteração no XLSX sem mudar o cálculo com e sem BDI',()=>{
    const [linha]=incluirComposicaoPropria([novaLinha(1)],2,lote.itens[0],lote)
    const itens=[manual,{...linha,quantidade:'2',outros:'12,75'}]
    const sem=calcularOrcamento(itens,'0')
    const com=calcularOrcamento(itens,'10')
    expect([sem.total,com.total,com.linhas[1].procedencia?.custoDecimal]).toEqual([125.50,138.05,'12.50'])
    expect(situacaoCustoReferencia(com.linhas[1])).toBe('Personalizado pelo usuário')
    const xml=Object.entries(unzipSync(exportarOrcamentoXlsx(com,{titulo:'Orçamento',empresa:'Empresa',cnpj:''})))
      .filter(([k])=>k.startsWith('xl/worksheets/sheet'))
      .map(([,v])=>strFromU8(v)).find(v=>v.includes('Status de custo na geração'))
    expect(xml).toContain('proprio.csv')
    expect(xml).toContain('RJ · 2026-10 · Sem desoneração')
    expect(xml).toContain('Personalizado pelo usuário')
    expect(xml).toContain('<v>12.5</v>')
    expect(xml).toContain('<v>12.75</v>')
  })
})
