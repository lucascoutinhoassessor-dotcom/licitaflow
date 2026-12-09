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
