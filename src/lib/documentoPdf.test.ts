import { expect, it, vi } from 'vitest'
import { PDFDocument, PDFName, PDFPage } from 'pdf-lib'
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
  expect(pdf.numPages).toBeGreaterThan(1)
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
    const textoCompleto = textos.join(' ').replace(/\s+/g, ' ')
    expect(textoCompleto).toContain('FIM DAS CONDIÇÕES')
    expect(textoCompleto.match(/\bremessas\b/g)).toHaveLength(100)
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

const dadosComerciais = {
  ...dados,
  razao_social: 'Horizonte Suprimentos e Serviços Ltda.',
  cnpj: '00.000.000/0000-00',
  endereco: 'Rua Exemplo, 10, Centro, São Gonçalo / RJ',
  email: 'propostas@horizonte.exemplo',
  telefone: '(21) 0000-0000',
  representante: 'Mariana Exemplo',
  orgao: 'Secretaria Municipal de Administração e Planejamento',
  processo: 'Pregão Eletrônico nº 027/2026',
  objeto: 'Fornecimento de materiais de escritório conforme o instrumento.',
  local: 'São Gonçalo / RJ',
  data: '08/12/2026',
  validade: '60 dias corridos',
  entrega: 'Até 15 dias úteis',
  pagamento: 'Até 30 dias após o recebimento',
}
const linhaProposta = {
  numero: '1', descricao: 'Papel sulfite A4, branco, 75 g/m², resma de 500 folhas.',
  unidade: 'Unidade', quantidade: '10', valor: '28,75', marca: 'Referência / Linha A',
}

it('mantém unidade por extenso e aproxima total e condições da tabela em uma proposta curta', async () => {
  const bytes = await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosComerciais, [linhaProposta])
  const pdf = await getDocumentProxy(bytes)
  try {
    expect(pdf.numPages).toBe(1)
    const itensPagina = (await (await pdf.getPage(1)).getTextContent()).items
      .filter(i => 'str' in i && i.str.trim())
    const busca = (s: string) => itensPagina.find(i => 'str' in i && i.str === s)
    const unidade = busca('Unidade'), total = busca('VALOR TOTAL DA PROPOSTA'), condicoes = busca('CONDIÇÕES COMERCIAIS')
    expect(unidade).toBeDefined()
    expect(busca('R$ 287,50')).toBeDefined()
    expect(total).toBeDefined()
    expect(condicoes).toBeDefined()
    if (!unidade || !total || !condicoes || !('transform' in unidade) || !('transform' in total) || !('transform' in condicoes)) throw new Error('Seções ausentes')
    expect(unidade.transform[5] - total.transform[5]).toBeGreaterThan(0)
    expect(unidade.transform[5] - total.transform[5]).toBeLessThan(55)
    expect(total.transform[5] - condicoes.transform[5]).toBeLessThan(35)
    const texto = itensPagina.map(i => 'str' in i ? i.str : '').join(' ')
    expect(texto).toContain('instrumento, em atendimento')
    expect(texto).not.toContain('instrumento.,')
  } finally { await pdf.destroy() }
})

it('conserva linhas extensas que cabem em uma página e repete o cabeçalho quando a tabela continua', async () => {
  const itens = Array.from({ length: 27 }, (_, i) => ({
    ...linhaProposta, numero: String(i + 1), unidade: i % 2 === 0 ? 'Unidade' : 'Embalagem', descricao: `Material de escritório e especificação ordinária ${i + 1}.`,
  }))
  itens[13].descricao = 'COMEÇO DA LINHA ESPECIAL ' + 'Material de papelaria com especificação complementar, sujeito à conferência de medidas. '.repeat(20) + 'FIM DA LINHA ESPECIAL'
  const { text } = await extractText(await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosComerciais, itens))
  expect(text.length).toBeGreaterThan(1)
  const paginaDaLinha = text.findIndex(p => p.includes('COMEÇO DA LINHA ESPECIAL'))
  expect(paginaDaLinha).toBeGreaterThan(0)
  expect(text[paginaDaLinha].replace(/\s+/g, ' ')).toContain('FIM DA LINHA ESPECIAL')
  expect(text[paginaDaLinha]).toContain('DESCRIÇÃO / ESPECIFICAÇÃO')
  expect(text[paginaDaLinha]).toMatch(/ITENS E VALORES\s*\/\s*CONTINUAÇÃO/)
  expect(text.join(' ')).toContain('VALOR TOTAL DA PROPOSTA')
  expect(text.join(' ')).toContain('Embalagem')
})

it('divide uma descrição maior que uma página, sem perder o final ou os cabeçalhos', async () => {
  const item = { ...linhaProposta, descricao: 'INÍCIO DO ITEM ' + 'Especificação técnica complementar conferida no termo de referência do edital. '.repeat(130) + 'FIM DO ITEM' }
  const { text } = await extractText(await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosComerciais, [item]))
  const inicio = text.findIndex(p => p.includes('INÍCIO DO ITEM'))
  const fim = text.findIndex(p => p.includes('FIM DO ITEM'))
  expect(inicio).toBeGreaterThanOrEqual(0)
  expect(fim).toBeGreaterThan(inicio)
  for (const pagina of text.slice(inicio, fim + 1)) expect(pagina).toContain('DESCRIÇÃO / ESPECIFICAÇÃO')
})

const itensRevisao = (n: number) => Array.from({length:n}, (_, i) => ({
  ...linhaProposta, numero: String(i + 1), marca: 'Linha Clássica', unidade: i % 2 ? 'Embalagem' : 'Unidade',
  descricao: `Produto número ${i + 1}: papel sulfite A4 branco, 75 g/m², resma de 500 folhas. Para uso em impressora e cópia institucional.`,
}))
const opcoesRevisao = {
  observacoes: 'Produtos entregues em embalagens originais, devidamente identificadas. Garantia conforme as condições previstas no edital.',
  dadosBancarios: 'Banco Exemplo · Agência 0000 · Conta 00000-0',
}
const dadosRevisao = {
  ...dadosComerciais, orgao: 'Fundação Exemplo de Administração Pública', processo: 'Pregão Eletrônico nº 00184/2026',
  objeto: 'Fornecimento de materiais de escritório conforme as condições e especificações técnicas descritas no Termo de Referência.',
  pagamento: 'Até 30 dias após o recebimento.',
}

it('mantém título, texto com entrelinha maior e fechamento juntos na proposta detalhada de três itens', async () => {
  const bytes = await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosRevisao, itensRevisao(3), opcoesRevisao)
  const { text, totalPages } = await extractText(bytes)
  expect(totalPages).toBe(1)
  const pagina = text[0], fechamento = text[0]
  expect(pagina.trimStart().startsWith('Proposta comercial')).toBe(true)
  expect(pagina.indexOf(dadosRevisao.razao_social)).toBeGreaterThan(pagina.indexOf('Proposta comercial'))
  expect(pagina).toContain('Produto número 1')
  expect(pagina).toContain('Produto número 2')
  expect(fechamento).toContain('Produto número 3')
  expect(fechamento).toContain('R$ 862,50')
  expect(fechamento).toContain('CONDIÇÕES COMERCIAIS')
  expect(fechamento).toContain('CONDIÇÕES ADICIONAIS')
  expect(fechamento).toContain('DADOS BANCÁRIOS')
  expect(fechamento).toContain('ASSINATURA DO REPRESENTANTE')
  expect(fechamento).toContain('Mariana Exemplo')
})

it('mantém a última parte da tabela, valor e condições junto da assinatura na proposta de várias páginas', async () => {
  const { text } = await extractText(await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosRevisao, itensRevisao(15), opcoesRevisao))
  expect(text.length).toBeGreaterThan(1)
  expect(text[0].trimStart().startsWith('Proposta comercial')).toBe(true)
  const ultima = text.at(-1)!
  expect(ultima).toContain('Produto número 15')
  expect(ultima).toContain('VALOR TOTAL DA PROPOSTA')
  expect(ultima).toContain('CONDIÇÕES COMERCIAIS')
  expect(ultima).toContain('Dados bancários'.toUpperCase())
  expect(ultima).toContain('ASSINATURA DO REPRESENTANTE')
})

it('não adiciona área de assinatura quando a opção está desmarcada', async () => {
  const { text } = await extractText(await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosRevisao, itensRevisao(3), {...opcoesRevisao, mostrarAssinatura:false}))
  expect(text.join(' ')).not.toContain('ASSINATURA DO REPRESENTANTE')
  expect(text.join(' ')).toContain(dadosRevisao.data)
})

it('traça a linha manuscrita dentro da caixa, próxima à borda inferior, e preserva o tamanho da caixa', async () => {
  const retangulos = vi.spyOn(PDFPage.prototype, 'drawRectangle')
  const linhas = vi.spyOn(PDFPage.prototype, 'drawLine')
  try {
    const bytes = await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosRevisao, itensRevisao(1), opcoesRevisao)
    const caixa = retangulos.mock.calls.flat().find(c => c?.height === 80 && c?.width === 284)
    expect(caixa).toBeDefined()
    expect(linhas.mock.calls.flat()).toEqual(expect.arrayContaining([expect.objectContaining({
      start: { x: caixa!.x! + 10, y: caixa!.y! + 8 },
      end: { x: caixa!.x! + 274, y: caixa!.y! + 8 },
    })]))
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
    retangulos.mockClear()
    linhas.mockClear()
    await gerarPdfDocumento(MODELOS_DOCUMENTO[0], dadosRevisao, itensRevisao(3), {...opcoesRevisao, mostrarAssinatura:false})
    expect(retangulos.mock.calls.flat().some(c => c?.height === 80 && c?.width === 284)).toBe(false)
    expect(linhas.mock.calls.flat().some(l => l && l.end.x - l.start.x === 264)).toBe(false)
  } finally {
    retangulos.mockRestore()
    linhas.mockRestore()
  }
})

it('dá mais entrelinha ao texto da proposta sem reduzir a fonte', async () => {
  const modelo = {...MODELOS_DOCUMENTO[0], texto: 'Linha de conferência 1\nLinha de conferência 2'}
  const pdf = await getDocumentProxy(await gerarPdfDocumento(modelo, dadosRevisao, itensRevisao(1), opcoesRevisao))
  try {
    const itens = (await (await pdf.getPage(1)).getTextContent()).items
    const primeira = itens.find(i => 'str' in i && i.str === 'Linha de conferência 1')
    const segunda = itens.find(i => 'str' in i && i.str === 'Linha de conferência 2')
    if (!primeira || !segunda || !('transform' in primeira) || !('transform' in segunda)) throw new Error('Linhas ausentes')
    expect(primeira.transform[5] - segunda.transform[5]).toBeCloseTo(15)
    expect(primeira.transform[3]).toBeCloseTo(10)
    expect(segunda.transform[3]).toBeCloseTo(10)
  } finally { await pdf.destroy() }
})

it('justifica as linhas internas dos parágrafos e não estica a última linha nem as quebras manuais', async () => {
  const frase = 'A equipe confirma os requisitos e as condições do fornecimento conforme o edital. '
  const modelo = {...MODELOS_DOCUMENTO[0], texto: frase.repeat(5).trim() + '\nQuebra manual.\n\nParágrafo final curto.'}
  const pdf = await getDocumentProxy(await gerarPdfDocumento(modelo, dadosRevisao, itensRevisao(1), opcoesRevisao))
  try {
    const page = await pdf.getPage(1)
    const itens = (await page.getTextContent()).items
    const linhaCheia = itens.find(i => 'str' in i && i.str.startsWith('A equipe confirma'))
    const curta = itens.find(i => 'str' in i && i.str === 'Parágrafo final curto.')
    const manual = itens.find(i => 'str' in i && i.str === 'Quebra manual.')
    for (const linha of [linhaCheia, curta, manual]) expect(linha).toBeDefined()
    if (!linhaCheia || !curta || !manual || !('width' in linhaCheia) || !('width' in curta) || !('width' in manual)) throw new Error('Linhas de QA ausentes')
    expect(linhaCheia.transform[4] + linhaCheia.width).toBeGreaterThan(543)
    expect(linhaCheia.transform[4] + linhaCheia.width).toBeLessThanOrEqual(548)
    expect(curta.width).toBeLessThan(140)
    expect(manual.width).toBeLessThan(100)
  } finally {
    await pdf.destroy()
  }
})
