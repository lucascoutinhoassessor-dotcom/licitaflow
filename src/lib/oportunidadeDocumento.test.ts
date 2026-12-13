import { expect, it } from 'vitest'
import { totaisProposta } from './documentosPadronizados'
import { oportunidadeParaDocumento } from './oportunidadeDocumento'

const edital = {
  numeroCompra: '21/2026',
  numeroControlePNCP: '99999999000199-1-000021/2026',
  modalidadeNome: 'Pregão eletrônico',
  orgaoEntidade: { cnpj: '99999999000199', razaoSocial: '  Prefeitura fictícia  ' },
  objetoCompra: ' Fornecimento de papel ',
}

it('preenche órgão, identificação do edital e itens sem transformar referência em oferta', () => {
  const dados = oportunidadeParaDocumento(edital, [{
    numeroItem: 1, numeroPortal: 3, numeroGrupo: 2, numeroLote: '4', descricao: 'Papel A4',
    quantidade: 10.125, unidadeMedida: ' CAIXA ', informacaoComplementar: 'Com 10 resmas.',
    valorUnitarioEstimado: 123.45, valorTotal: 1249.93,
  }], '90021/2026')
  expect(dados.controle).toBe(edital.numeroControlePNCP)
  expect(dados.dados).toEqual({
    orgao: 'Prefeitura fictícia', processo: 'Pregão eletrônico Nº 90021/2026', objeto: 'Fornecimento de papel',
  })
  expect(dados.itens).toEqual([{
    origemId: 'edital:1', grupoEdital: '2', loteEdital: '4', numero: '3', descricao: 'Papel A4\nCom 10 resmas.\nGrupo 2 · Lote 4', quantidade: '10,125',
    unidade: 'CAIXA', valor: '', marca: '', incluir: true,
  }])
  expect(() => totaisProposta(dados.itens)).toThrow('Informe o preço unitário do item 3.')
  expect(totaisProposta([{ ...dados.itens[0], valor: '10,00' }]).total).toBe(101.25)
})

it('mantém ausências em branco e não arredonda quantidades da fonte', () => {
  const dados = oportunidadeParaDocumento({ ...edital, numeroCompra: '', modalidadeNome: '', objetoCompra: '' }, [
    { numeroItem: 1, quantidade: 0, valorUnitarioEstimado: 11 },
    { numeroItem: 2, descricao: 'Descrição', informacaoComplementar: 'Descrição', quantidade: 1.00001, orcamentoSigiloso: true, valorUnitarioEstimado: null },
  ])
  expect(dados.dados.processo).toBe(edital.numeroControlePNCP)
  expect(dados.dados.objeto).toBe('')
  expect(dados.itens[0]).toMatchObject({ numero: '1', descricao: '', unidade: '', quantidade: '', valor: '' })
  expect(dados.itens[1]).toMatchObject({ numero: '2', descricao: 'Descrição', quantidade: '', valor: '' })
  expect(oportunidadeParaDocumento(edital, []).itens).toEqual([])
})

it('mantém numeração e preço do rascunho nas atualizações e reinclusões', async () => {
  const { itensParaProposta, juntarItensDaProposta } = await import('./oportunidadeDocumento')
  const oficiais=oportunidadeParaDocumento(edital,Array.from({length:121},(_,i)=>({numeroItem:i+1,numeroPortal:i+5,descricao:`Material oficial ${i+1}`,quantidade:3,unidadeMedida:'UN',numeroLote:i<60?1:2,valorUnitarioEstimado:90}))).itens
  const processo=[{id:'p-1',origem:'edital',numero_item:1,preco_proposto_unit:7,valor_ref_unit:90,marca_modelo:'Marca do rascunho'},{id:'p-manual',origem:'manual',numero_item:1,quantidade:2,lote:'3',descricao:'Item manual do processo',valor_ref_unit:123}] as unknown as import('@/types/db').ProcessoItem[]
  const fontes=itensParaProposta(oficiais,processo)
  expect(fontes).toHaveLength(122)
  expect(fontes[0]).toMatchObject({numero:'5',loteEdital:'1',valor:'7',marca:'Marca do rascunho'})
  expect(fontes[120]).toMatchObject({numero:'125',loteEdital:'2',valor:''})
  expect(fontes[121]).toMatchObject({numero:'1 / Lote 3',origemId:'processo:p-manual',valor:''})
  const rascunho=[{...fontes[0],valor:'12,50',descricao:'Produto revisado',incluir:false}]
  const tudo=juntarItensDaProposta(rascunho,fontes,()=>{throw Error('sem item fictício')})
  expect(tudo).toHaveLength(122)
  expect(tudo[0]).toEqual(rascunho[0])
  expect(tudo.filter(i=>i.incluir!==false)).toHaveLength(0)
  const reinclusao=tudo.map(i=>i.origemId===rascunho[0].origemId?{...i,incluir:true}:i)
  expect(reinclusao[0].valor).toBe('12,50')
  expect(totaisProposta(reinclusao.filter(i=>i.incluir!==false)).total).toBe(37.5)
})

it('exporta no PDF só os itens marcados, inclusive da última página do editor', async () => {
  const { gerarPdfDocumento } = await import('./documentoPdf')
  const { extractText } = await import('unpdf')
  const { MODELOS_DOCUMENTO, CAMPOS_MODELO } = await import('./documentosPadronizados')
  const oficiais = oportunidadeParaDocumento(edital,Array.from({length:36},(_,i)=>({numeroItem:i+1,descricao:`Produto do certame ${i+1}XY`,unidadeMedida:'UN',quantidade:2,numeroGrupo:1,valorUnitarioEstimado:100})))
  const itens=oficiais.itens.map((i,n)=>({...i,incluir:n===0||n===35,valor:n===0||n===35?'5':''}))
  const d=Object.fromEntries(CAMPOS_MODELO.map(k=>[k,'Dados de teste'])) as import('./documentosPadronizados').DadosDocumento
  const bytes=await gerarPdfDocumento(MODELOS_DOCUMENTO[0],d,itens)
  const texto=(await extractText(bytes)).text.join(' ')
  expect(texto).toContain('Produto do certame 1XY')
  expect(texto).toContain('Produto do certame 36XY')
  expect(texto).not.toContain('Produto do certame 20XY')
})
