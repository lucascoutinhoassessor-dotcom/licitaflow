import { expect, it } from 'vitest'
import { PDFDocument, PDFName } from 'pdf-lib'
import { gerarPdfDocumento } from './documentoPdf'
import { CAMPOS_MODELO, MODELOS_DOCUMENTO, type DadosDocumento } from './documentosPadronizados'
const dados = Object.fromEntries(CAMPOS_MODELO.map((k) => [k, `Informação: ${k}`])) as DadosDocumento
it('exporta PDFs A4 legíveis com páginas adicionais para propostas longas', async () => {
  const itens = Array.from({ length: 50 }, (_, i) => ({ numero: String(i + 1), descricao: 'Papel sulfite A4 branco para impressão e cópias', unidade: 'CX', marca: 'Modelo de referência', quantidade: '3', valor: '123,4567' }))
  const bytes = await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dados, itens)
  const pdf = await PDFDocument.load(bytes)
  expect(pdf.getPageCount()).toBeGreaterThan(1)
  expect(pdf.getTitle()).toBe('Proposta comercial')
  for (const p of pdf.getPages()) expect(p.getSize().width).toBeCloseTo(595.28)
})
it('gera a declaração sem exigir preços ou itens', async () => {
  const pdf = await PDFDocument.load(await gerarPdfDocumento(MODELOS_DOCUMENTO[1], dados, []))
  expect(pdf.getPageCount()).toBe(1)
})
it('incorpora a logo e ignora itens desmarcados sem preço', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/dV0AAAAASUVORK5CYII='
  const item = { numero: '1', descricao: 'Item selecionado', unidade: 'UN', marca: '', quantidade: '1', valor: '10,50' }
  const pdf = await PDFDocument.load(await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dados, [item, { ...item, incluir: false, valor: '' }], { logo: png }))
  expect(pdf.getPageCount()).toBeGreaterThan(0)
  expect(pdf.getPages()[0].node.Resources()?.get(PDFName.of('XObject'))).toBeDefined()
})
