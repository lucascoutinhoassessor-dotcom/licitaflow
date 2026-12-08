import { describe, expect, it } from 'vitest'
import { CAMPOS_MODELO, MODELOS_DOCUMENTO, gerarDocumento, nomeArquivoDocumento, preencherModelo, totaisProposta, type DadosDocumento } from './documentosPadronizados'
const dados = Object.fromEntries(CAMPOS_MODELO.map((k) => [k, k === 'razao_social' ? 'Cliente <script>alert(1)</script>' : `valor de ${k}`])) as DadosDocumento
const item = { numero: '1', descricao: 'Papel A4', unidade: 'CX', marca: 'Marca', quantidade: '3', valor: '0,10' }
describe('documentos padronizados', () => {
  it('substitui os campos de cada cliente e recusa dados ausentes ou campos desconhecidos', () => {
    expect(preencherModelo('{{ cnpj }} — {{processo}}', dados)).toBe('valor de cnpj — valor de processo')
    expect(() => preencherModelo('{{cnpj}}', { ...dados, cnpj: '' })).toThrow('cnpj')
    expect(() => preencherModelo('{{segredo}}', dados)).toThrow('desconhecido')
  })
  it('totaliza por item em centavos e aceita quatro casas no unitário', () => {
    expect(totaisProposta([item, { ...item, quantidade: '1.000', valor: '0,1234' }])).toEqual({ itens: [0.3, 123.4], total: 123.7 })
    for (const v of ['', '-1', 'NaN', 'Infinity', '1.2.3', '1e3']) expect(() => totaisProposta([{ ...item, valor: v }])).toThrow()
    expect(() => totaisProposta([{ ...item, quantidade: '0' }])).toThrow()
    expect(() => totaisProposta([])).toThrow()
  })
  it('arredonda frações de centavo de forma exata, inclusive 10,075', () => {
    expect(totaisProposta([{ ...item, quantidade: '1', valor: '10,075' }]).total).toBe(10.08)
    expect(totaisProposta([{ ...item, quantidade: '1', valor: '2,675' }]).total).toBe(2.68)
    expect(totaisProposta([{ ...item, quantidade: '1.000', valor: '0,0005' }]).total).toBe(0.5)
  })
  it('gera a proposta com itens, total e assinatura sem executar HTML dos dados', () => {
    const html = gerarDocumento(MODELOS_DOCUMENTO[0], dados, [item])
    expect(html).toContain('Papel A4')
    expect(html).toContain('Valor total:')
    expect(html).toContain('valor de representante')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('{{')
  })
  it('declarações reutilizam dados e dispensam a planilha de itens', () => {
    const html = gerarDocumento(MODELOS_DOCUMENTO[1], dados, [])
    expect(html).toContain('valor de orgao')
    expect(html).not.toContain('<table>')
    expect(() => gerarDocumento(MODELOS_DOCUMENTO[1], { ...dados, representante: '' }, [])).toThrow('representante')
  })
  it('inclui somente os itens escolhidos e aplica identidade e opções de apresentação', () => {
    const html = gerarDocumento(MODELOS_DOCUMENTO[0], dados, [item, { ...item, descricao: 'Item excluído', valor: '', incluir: false }], { cor: '#175247', mostrarMarca: false, mostrarAssinatura: false, dadosBancarios: 'Banco do cliente' })
    expect(html).toContain('#175247')
    expect(html).toContain('Banco do cliente')
    expect(html).not.toContain('Item excluído')
    expect(html).not.toContain('<div class="assinatura">')
    expect(() => gerarDocumento(MODELOS_DOCUMENTO[0], dados, [item], { logo: 'https://logo-externa.test/x.png' })).toThrow('logo')
    expect(() => gerarDocumento(MODELOS_DOCUMENTO[0], dados, [item], { cor: 'red; background: url(x)' })).toThrow('Cor')
  })
})

it('identifica o PDF pelo título e processo sem introduzir delimitadores de arquivo', () => {
  expect(nomeArquivoDocumento('Proposta e declarações', 'PE 009/2026', 'pdf')).toBe('proposta-e-declaracoes-pe-009-2026.pdf')
  expect(nomeArquivoDocumento(' ../ ', ' -- ', 'html')).toBe('documento.html')
  expect(nomeArquivoDocumento('a'.repeat(100), 'b'.repeat(100), 'pdf')).toHaveLength(125)
})

it('evita imprimir ponto seguido de vírgula ao encaixar um objeto no texto da proposta', () => {
  const original = { ...dados, objeto: 'Material conforme instrumento.' }
  expect(preencherModelo('Proposta para {{objeto}}, conforme edital.', original)).toBe('Proposta para Material conforme instrumento, conforme edital.')
  expect(preencherModelo('Objeto: {{objeto}}.', original)).toBe('Objeto: Material conforme instrumento.')
  expect(preencherModelo('Objeto: {{objeto}}', original)).toBe('Objeto: Material conforme instrumento.')
  expect(preencherModelo('Contratação para {{objeto}}, conforme edital.', { ...dados, objeto: 'Fornecimento à Indústria S.A.' })).toContain('Indústria S.A.,')
  expect(original.objeto).toBe('Material conforme instrumento.')
})
