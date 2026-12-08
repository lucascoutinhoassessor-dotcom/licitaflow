import { describe, expect, it } from 'vitest'
import { consultarDecisoesOficiais, extrairDecisoesOficiais, urlRelatorioOficial } from './decisoes-oficiais.js'

const cnpj = '11222333000181'
const dados = { idCompra: '17303906900022025', fonte: 'https://www.gov.br/susep/relatorio.pdf/@@display-file/file', titulo: 'Relatório oficial', sha256: 'f'.repeat(64) }
const texto = [
  'RELATÓRIO DA DISPENSA\nUASG 173039 - Órgão\n DISPENSA 90002/2025\n\n',
  'Mensagens do chat do Item 1\n\n 03/06/2025 às 11:30:11   Fornecedor ALFA LTDA, CNPJ 11.222.333/0001-81 teve a proposta desclassificada. Motivo: Só comunicado.\n\n',
  'Eventos do Item 1\n\n',
  '         Fornecedor ALFA LTDA, CNPJ 11.222.333/0001-81 teve a proposta desclassificada, melhor lance:\n 03/06/2025 às 14:02:29\n         Motivo: Requisito técnico não demonstrado.\n\n',
  '\fUASG 173039   DISPENSA 90002/2025\n\n',
  ' 04/06/2025 às 10:09:41   Fornecedor BETA LTDA, CNPJ 44.555.666/0001-81 foi inabilitada.\n\n',
  ' 04/06/2025 às 10:10:41   Fornecedor ALFA LTDA, CNPJ 11.222.333/0001-81 não foi inabilitada.\n\n',
  ' 04/06/2025 às 10:11:41   Fornecedor PESSOA, CPF 123.123.123-99 teve a proposta desclassificada.\n\n',
  'Eventos do Lote 3\n\n 05/06/2025 às 09:30:00   Fornecedor ALFA LTDA, CNPJ 11.222.333/0001-81 teve a proposta recusada.\n',
].join('')

describe('decisões em relatórios oficiais', () => {
  it('exige compra certa e distingue ocorrências de item, lote, chat, hipóteses e motivos ausentes', () => {
    const extraidas = extrairDecisoesOficiais(texto, dados)
    expect(extraidas).toMatchObject([
      { cnpj, escopo: 'item', numero: 1, tipo: 'desclassificacao', data: '2025-06-03', hora: '14:02:29', motivo: 'Requisito técnico não demonstrado.', pagina: 1 },
      { cnpj: '44555666000181', escopo: 'item', numero: 1, tipo: 'inabilitacao', motivo: null, pagina: 2 },
      { cnpj, escopo: 'lote', numero: 3, tipo: 'recusa', motivo: null, pagina: 2 },
    ])
    expect(() => extrairDecisoesOficiais(texto, { ...dados, idCompra: '00000006900022025' })).toThrow(/cabeçalho/)
  })

  it('a consulta por CNPJ usa data do evento e preserva link e item, não importa o histórico todo', () => {
    const raw = JSON.stringify(extrairDecisoesOficiais(texto, dados))
    const r = consultarDecisoesOficiais(raw, { cnpj, de: '2025-06-03', ate: '2025-06-03' })
    expect(r).toEqual({
      estado: 'consultado',
      ocorrencias: [{ cnpj, empresa: 'ALFA LTDA', idCompra: dados.idCompra, itens: 'Item 1', numeroItem: 1, numeroItemPortal: true,
        tipo: 'desclassificacao', data: '03/06/2025 14:02:29', motivo: 'Requisito técnico não demonstrado.', documento: dados.titulo, url: dados.fonte + '#page=1' }],
    })
    expect(consultarDecisoesOficiais(raw, { cnpj, de: '2025-12-08', ate: '2026-12-08' }).ocorrencias).toEqual([])
    expect(consultarDecisoesOficiais(raw, { cnpj }).estado).toBe('sem_periodo')
  })

  it('não aceita links não oficiais nem liga o piloto sem snapshot', () => {
    expect(urlRelatorioOficial('https://www.gov.br.example.com/arquivo.pdf')).toBeNull()
    expect(urlRelatorioOficial('https://www.gov.br:3443/susep/arquivo.pdf')).toBeNull()
    expect(urlRelatorioOficial('https://www.gov.br/susep/pagina')).toBeNull()
    expect(consultarDecisoesOficiais('', { cnpj }).estado).toBe('desativado')
    expect(consultarDecisoesOficiais('{', { cnpj, de: '2025-12-08', ate: '2026-12-08' }).estado).toBe('indisponivel')
  })
})
