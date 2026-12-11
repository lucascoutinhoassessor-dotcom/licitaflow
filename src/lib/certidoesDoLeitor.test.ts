import { describe, expect, it } from 'vitest'
import { certidaoDaExigencia, type ExigenciaHabilitacao } from './certidoesDoLeitor'
import type { DocumentoLido } from './leitor'

const edital: DocumentoLido = { id: 'arquivo', lido: true, url: 'https://pncp.gov.br', titulo: 'Edital' }
const titulo = 'Certidão Negativa de Débitos Trabalhistas'
const exigencia = (h: Partial<ExigenciaHabilitacao> = {}): ExigenciaHabilitacao => ({
  categoria: 'fiscal_trabalhista', exigencia: titulo, detalhe: 'Conferir item 10.2.',
  trecho: { conferido: true, documento: 'arquivo', pagina: 2, texto: '10.2. Apresentar Certidão Negativa de Débitos Trabalhistas.' }, ...h,
})
describe('vinculação de certidões do Leitor', () => {
  it('identifica o tipo em título e no trecho comprovado do próprio documento', () => {
    expect(certidaoDaExigencia(exigencia(), [edital])).toEqual({ nome: 'CNDT (Débitos Trabalhistas)', comparavel: true })
  })
  it('não compara citações não comprovadas, lidas por imagem, fonte ausente ou fonte não lida', () => {
    for (const conferido of [false, null]) {
      const h = exigencia()
      expect(certidaoDaExigencia({ ...h, trecho: { ...h.trecho, conferido } }, [edital])?.comparavel).toBe(false)
    }
    for (const fonte of [{ ...edital, id: 'outra' }, { ...edital, lido: false }, { ...edital, escaneado: true }])
      expect(certidaoDaExigencia(exigencia(), [fonte])?.comparavel).toBe(false)
  })
  it('reconhece a descrição por extenso usada nas duas concorrências de teste', () => {
    const h = exigencia()
    const federal = { ...h, exigencia: 'CND Federal', trecho: { ...h.trecho, texto: 'Apresentação de Certidão Conjunta de Débitos relativos a Tributos Federais e a Dívida Ativa da União.' } }
    const cndt = { ...h, trecho: { ...h.trecho, texto: 'Prova de inexistência de débitos perante a Justiça do Trabalho, mediante a apresentação de certidão negativa.' } }
    expect(certidaoDaExigencia(federal, [edital])?.comparavel).toBe(true)
    expect(certidaoDaExigencia(cndt, [edital])?.comparavel).toBe(true)
  })
  it('não transforma declarações, títulos combinados ou categorias erradas em certidões', () => {
    expect(certidaoDaExigencia(exigencia({ categoria: 'declaracoes' }), [edital])).toBeNull()
    expect(certidaoDaExigencia(exigencia({ categoria: 'economico_financeira' }), [edital])).toBeNull()
    expect(certidaoDaExigencia(exigencia({ exigencia: 'CNDT e FGTS' }), [edital])).toBeNull()
    expect(certidaoDaExigencia(exigencia({ exigencia: 'Declaração sobre CNDT' }), [edital])).toBeNull()
  })
  it('não compara título sem confirmação do tipo na fonte ou trecho que aponta para vários tipos', () => {
    const h = exigencia()
    for (const texto of ['10.2. Contrato social.', '10.2. Apresentar CNDT e certificado de regularidade do FGTS.'])
      expect(certidaoDaExigencia({ ...h, trecho: { ...h.trecho, texto } }, [edital])?.comparavel).toBe(false)
  })
})
