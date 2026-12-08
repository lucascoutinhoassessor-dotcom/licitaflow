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
    numero: '3', descricao: 'Papel A4\nCom 10 resmas.\nGrupo 2 · Lote 4', quantidade: '10,125',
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
