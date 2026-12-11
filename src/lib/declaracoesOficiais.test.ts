import { expect, it } from 'vitest'
import { extractText } from 'unpdf'
import { gerarPdfColetanea, gerarPdfDocumento } from './documentoPdf'
import { MODELOS_DOCUMENTO, preencherModelo, type DadosDocumento } from './documentosPadronizados'

const dados: DadosDocumento = {
  razao_social: 'Comercial Aurora Fictícia Ltda.',
  cnpj: '00.000.000/0001-00',
  endereco: '', telefone: '', email: '',
  representante: 'Marina Exemplo',
  orgao: 'Unidade de Teste de Compras', processo: 'Pregão 123/2026',
  objeto: '', local: 'São Gonçalo/RJ', data: '8 de dezembro de 2026',
  validade: '', entrega: '', pagamento: '',
}
const catalogo = MODELOS_DOCUMENTO.filter(modelo => modelo.categoria === 'declaracao')
const novas = catalogo.slice(3)
const normalizar = (texto: string) => texto.replace(/\s+/g, ' ').trim()

it('preserva os identificadores do catálogo existente e separa condições dos novos modelos', () => {
  expect(catalogo.slice(0, 3).map(m => m.id)).toEqual(['habilitacao', 'impedimento', 'independente'])
  expect(new Set(MODELOS_DOCUMENTO.map(m => m.id)).size).toBe(MODELOS_DOCUMENTO.length)
  expect(catalogo).toHaveLength(10)
  expect(novas.filter(m => m.condicional).map(m => m.id)).toEqual([
    'reserva-cargos', 'enquadramento-me-epp', 'trabalho-degradante-forcado', 'conhecimento-condicoes-locais',
  ])
  for (const modelo of novas) expect(modelo.quandoUsar).toBeTruthy()
})

it.each(novas.map(modelo => [modelo.id, modelo] as const))('gera PDF da minuta %s sem informação não preenchida', async (_, modelo) => {
  const texto = preencherModelo(modelo.texto, dados)
  const { text, totalPages } = await extractText(await gerarPdfDocumento(modelo, dados, []))
  expect(totalPages).toBe(1)
  expect(normalizar(text[0])).toContain(modelo.nome)
  expect(normalizar(text[0])).toContain(texto)
  expect(text[0]).not.toMatch(/\{\{|\}\}/)
  expect(normalizar(text[0])).not.toContain(modelo.quandoUsar ?? '')
})

it('une as dez declarações na ordem escolhida, sem dados comerciais ou duplicatas', async () => {
  const ordem = [...catalogo].reverse()
  const { text } = await extractText(await gerarPdfColetanea(ordem, dados))
  expect(text).toHaveLength(10)
  ordem.forEach((modelo, n) => {
    expect(normalizar(text[n])).toContain(modelo.nome)
    expect(text[n]).toContain(`Página ${n + 1} de 10`)
    expect(text[n]).toContain(`Documento ${n + 1} de 10`)
    expect(text[n]).not.toContain('VALOR TOTAL DA PROPOSTA')
  })
})

it('vincula a ciência das condições locais ao responsável técnico sem declarar que houve vistoria', () => {
  const modelo = novas.find(m => m.id === 'conhecimento-condicoes-locais')!
  const texto = preencherModelo(modelo.texto, dados)
  expect(texto).toContain(`${dados.representante}, na qualidade de responsável técnico`)
  expect(texto).not.toMatch(/vistoria|visita/i)
  expect(modelo.quandoUsar).toContain('quando o edital prever')
})
