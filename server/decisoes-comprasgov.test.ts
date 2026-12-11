import { describe, expect, it } from 'vitest'
import { decisoesComprasGov } from './decisoes-comprasgov.js'
import { cnpjValido, resumirParticipacaoEmpresa } from './atas.js'

const cnpj = '11222333000181'
const outro = '19131243000197'
const termo = [
  'TERMO DE JULGAMENTO UASG 453230 PREGÃO 90025/2026',
  'Mensagens do chat da compra 27/03/2026 às 09:30:01 Fornecedor Alfa, CNPJ 11.222.333/0001-81 foi inabilitado. Motivo: Texto fora dos eventos.',
  'Eventos do Item 4 Data/Hora Descrição',
  '13/03/2026 às 11:10:10 Fornecedor Alfa, CNPJ 11.222.333/0001-81 enviou anexo.',
  '27/03/2026 às 10:02:38 Fornecedor Alfa, CNPJ 11.222.333/0001-81 foi inabilitado. Motivo: Atestado ausente.',
  '27/03/2026 às 10:03:38 Convocação de fornecedor cancelada. Motivo: Proposta desclassificada.',
  '27/03/2026 às 10:04:38 Fornecedor Beta, CNPJ 19.131.243/0001-97 teve a proposta desclassificada, melhor lance: R$ 22,5000. Motivo: Marca divergente.',
  'Eventos do Grupo 4 Data/Hora Descrição',
  '30/03/2026 às 10:02:38 Fornecedor Alfa, CNPJ 11.222.333/0001-81 teve a proposta desclassificada.',
].join('\n')

describe('motivos estruturados do Compras.gov por empresa', () => {
  it('separa decisão de aviso, de outro fornecedor e de outro item ou grupo', () => {
    const eventos = decisoesComprasGov(termo, cnpjValido)
    expect(eventos).toMatchObject([
      { cnpj, nome: 'Alfa', tipo: 'item', numero: 4, situacao: 'inabilitacao', data: '27/03/2026 10:02:38', motivo: 'Atestado ausente.' },
      { cnpj: outro, nome: 'Beta', tipo: 'item', numero: 4, situacao: 'desclassificacao', motivo: 'Marca divergente.' },
      { cnpj, tipo: 'grupo', numero: 4, situacao: 'desclassificacao', motivo: null },
    ])
  })
  it('mostra só as decisões do CNPJ pesquisado, mesmo sem resultados homologados', () => {
    const decisoes = decisoesComprasGov(termo, cnpjValido).map(d => ({ ...d, documento: 'Termo', url: null }))
    const r = resumirParticipacaoEmpresa(cnpj, 'Alfa', [], [{
      id_compra: '45323005900252026', arquivo: 'Termo',
      resultado: { decisoes, ocorrencias: [{ tipo: 'inabilitacao', cnpj, itens: null, motivo: 'Citação duplicada.' }] },
    }])
    expect(r.ocorrencias).toMatchObject([
      { tipo: 'inabilitacao', itens: 'Item 4', motivo: 'Atestado ausente.', numeroItemPortal: true },
      { tipo: 'desclassificacao', itens: 'Grupo/Lote 4', motivo: '' },
    ])
    expect(r.propostas).toBe(0)
  })
})

it('deduplica cópias da mesma decisão e preserva decisões com horários distintos', () => {
  const [d] = decisoesComprasGov(termo, cnpjValido)
  const decisao = { ...d, documento: 'Termo', url: null }
  const a = { id_compra: '45323005900252026', arquivo: 'Termo', resultado: { decisoes: [decisao, decisao] } }
  const b = { ...a, resultado: { decisoes: [{ ...decisao, data: '27/03/2026 10:30:00' }] } }
  expect(resumirParticipacaoEmpresa(cnpj, 'Alfa', [], [a, b]).ocorrencias).toHaveLength(2)
})

it('reconhece Relatório da Dispensa com decisão no quadro certo, sem converter chat em ocorrência', () => {
  const texto = `RELATÓRIO DA DISPENSA UASG 173039 DISPENSA 90002/2025
  Mensagens do chat do Item 1
  03/06/2025 às 14:01:00 Fornecedor Beta, CNPJ 17.325.418/0001-07 foi inabilitada. Motivo: Mensagem simulada.
  Eventos do Item 1 Data/Hora Descrição
  03/06/2025 às 14:02:29 Fornecedor Alfa, CNPJ 48.040.995/0001-40 teve a proposta desclassificada, melhor lance: R$ 379,9000. Motivo: Comprovação não apresentada.
  03/06/2025 às 14:27:22 Fornecedor Beta, CNPJ 17.325.418/0001-07 convocado.
  Eventos do Item 2
  Mensagens do chat do Item 2 Responsável Data/Hora Mensagem
  04/06/2025 às 09:00:00 Fornecedor Beta, CNPJ 17.325.418/0001-07 foi inabilitada. Motivo: Mensagem simulada.
  11 de 19 04/06/2025 14:35 UASG 173039 DISPENSA 90002/2025 Data/Hora Descrição
  04/06/2025 às 10:09:41 Fornecedor Alfa, CNPJ 48.040.995/0001-40 foi inabilitada.
  `
  expect(decisoesComprasGov(texto, () => true)).toEqual([
    { tipo: 'item', numero: 1, cnpj: '48040995000140', nome: 'Alfa', situacao: 'desclassificacao', data: '03/06/2025 14:02:29', motivo: 'Comprovação não apresentada.' },
    { tipo: 'item', numero: 2, cnpj: '48040995000140', nome: 'Alfa', situacao: 'inabilitacao', data: '04/06/2025 10:09:41', motivo: null },
  ])
  const cruzado = texto.replace('UASG 173039 DISPENSA 90002/2025 Data/Hora', 'UASG 173040 DISPENSA 90003/2025 Data/Hora')
  expect(decisoesComprasGov(cruzado, () => true).map(o => o.numero)).toEqual([1])
  expect(decisoesComprasGov(texto.replace('RELATÓRIO DA DISPENSA', 'MINUTA DE EDITAL'), () => true)).toEqual([])
})
