import { expect, it } from 'vitest'
import { PDFDocument, PDFName } from 'pdf-lib'
import { extractText, getDocumentProxy } from 'unpdf'
import { gerarPdfColetanea, gerarPdfDocumento, gerarPdfPacote } from './documentoPdf'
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
it('reúne declarações na ordem escolhida, com dados substituídos e numeração global', async () => {
  const modelos = [MODELOS_DOCUMENTO[3], MODELOS_DOCUMENTO[1], MODELOS_DOCUMENTO[2]]
  const bytes = await gerarPdfColetanea(modelos, dados)
  const { text, totalPages } = await extractText(bytes)
  expect(totalPages).toBe(3)
  for (let n = 0; n < text.length; n++) {
    expect(text[n]).toContain(modelos[n].nome)
    expect(text[n]).toContain(`Página ${n + 1} de 3`)
    expect(text[n]).toContain(`Documento ${n + 1} de 3`)
    expect(text[n]).toContain(dados.cnpj)
    expect(text[n]).not.toContain('{{')
  }
})
it('recusa coletâneas vazias, propostas e declarações incompletas', async () => {
  await expect(gerarPdfColetanea([], dados)).rejects.toThrow('pelo menos')
  await expect(gerarPdfColetanea([MODELOS_DOCUMENTO[0]], dados)).rejects.toThrow('somente declarações')
  await expect(gerarPdfColetanea([{ ...MODELOS_DOCUMENTO[1], texto: '' }], dados)).rejects.toThrow('texto')
  await expect(gerarPdfColetanea([MODELOS_DOCUMENTO[1]], { ...dados, representante: '' })).rejects.toThrow('representante')
})
it('pagina condições comerciais extensas sem perder texto ou ultrapassar as margens', async () => {
  const entrega = ('Entrega em remessas identificadas conforme solicitação da unidade destinatária. ').repeat(100) + 'FIM DAS CONDIÇÕES'
  const bytes = await gerarPdfDocumento(MODELOS_DOCUMENTO[0], { ...dados, entrega }, [{ numero: '1', descricao: 'Material de escritório', marca: '', unidade: 'UN', quantidade: '1', valor: '15,50' }])
  const pdf = await getDocumentProxy(bytes)
  expect(pdf.numPages).toBeGreaterThan(2)
  const textos: string[] = []
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item) || !item.str.trim()) continue
        textos.push(item.str)
        expect(item.transform[4]).toBeGreaterThanOrEqual(47)
        expect(item.transform[4] + item.width).toBeLessThanOrEqual(548)
        expect(item.transform[5]).toBeGreaterThanOrEqual(25)
        expect(item.transform[5]).toBeLessThanOrEqual(815)
      }
    }
    expect(textos.join(' ')).toContain('FIM DAS CONDIÇÕES')
    expect(textos.join(' ')).toContain(dados.representante)
  } finally { await pdf.destroy() }
})

it('coloca a proposta antes das declarações e restringe informações comerciais à proposta', async () => {
  const declaracoes = [MODELOS_DOCUMENTO[3], MODELOS_DOCUMENTO[1]]
  const itens = Array.from({ length: 25 }, (_, n) => ({ numero: String(n + 1), descricao: 'Fornecimento de matéria-prima para a unidade solicitante', unidade: 'UN', quantidade: '1', valor: '75,90', marca: 'Marca de referência' }))
  const proposta = MODELOS_DOCUMENTO[0]
  const opcoes = { dadosBancarios: 'Agência FICTÍCIA', observacoes: 'Garantia COMERCIAL' }
  const paginaProposta = (await PDFDocument.load(await gerarPdfDocumento(proposta, dados, itens, opcoes))).getPageCount()
  expect(paginaProposta).toBeGreaterThan(1)
  const bytes = await gerarPdfPacote(proposta, declaracoes, dados, itens, opcoes)
  const { text, totalPages } = await extractText(bytes)
  expect(totalPages).toBe(paginaProposta + 2)
  expect(text[0]).toContain(proposta.nome)
  expect(text.slice(0, paginaProposta).join(' ')).toContain('Agência FICTÍCIA')
  expect(text.slice(0, paginaProposta).join(' ')).toContain('Garantia COMERCIAL')
  for (let n = 0; n < text.length; n++) {
    expect(text[n]).toContain(`Página ${n + 1} de ${totalPages}`)
    const indiceDocumento = n < paginaProposta ? 1 : n - paginaProposta + 2
    expect(text[n]).toContain(`Documento ${indiceDocumento} de 3`)
    expect(text[n]).not.toMatch(/\b\d+ +\/ +\d+\b/)
    if (n >= paginaProposta) {
      expect(text[n]).toContain(declaracoes[n - paginaProposta].nome)
      expect(text[n]).toContain(dados.cnpj)
      expect(text[n]).not.toContain('Agência FICTÍCIA')
      expect(text[n]).not.toContain('Garantia COMERCIAL')
    }
  }
})
it('evita pacote vazio ou classificação errada e identifica a declaração incompleta', async () => {
  const proposta = MODELOS_DOCUMENTO[0], declaracao = MODELOS_DOCUMENTO[1]
  const itens = [{ numero: '', descricao: 'Item', unidade: 'UN', quantidade: '1', valor: '1', marca: '' }]
  await expect(gerarPdfPacote(proposta, [], dados, itens)).rejects.toThrow('pelo menos uma declaração')
  await expect(gerarPdfPacote(declaracao, [declaracao], dados, itens)).rejects.toThrow('modelo de proposta')
  await expect(gerarPdfPacote(proposta, [proposta], dados, itens)).rejects.toThrow('somente declarações')
  await expect(gerarPdfPacote(proposta, [{ ...declaracao, texto: '{{email}}' }], { ...dados, email: '' }, itens)).rejects.toThrow(`${declaracao.nome}: Preencha o campo email.`)
})
