import { expect, it } from 'vitest'
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { extractText, getDocumentProxy } from 'unpdf'
import { gerarPdfColetanea, gerarPdfDocumento } from './documentoPdf'
import { CAMPOS_MODELO, type DadosDocumento, type ModeloDocumento } from './documentosPadronizados'

const dados: DadosDocumento = {
  ...Object.fromEntries(CAMPOS_MODELO.map(campo => [campo, ''])) as DadosDocumento,
  razao_social: 'Comercial Aurora Fictícia Ltda.',
  cnpj: '00.000.000/0001-00',
  representante: 'Marina Teste de Souza',
  orgao: 'Unidade de Teste de Compras',
  processo: 'Pregão 123/2026',
  local: 'São Gonçalo/RJ',
  data: '8 de dezembro de 2026',
}
const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/dV0AAAAASUVORK5CYII='
const modelo: ModeloDocumento = {
  id: 'teste-declaracao',
  categoria: 'declaracao',
  nome: 'Declaração de requisitos',
  texto: 'Primeira linha de teste.\nSegunda linha de teste.\n\nTerceiro trecho de {{cnpj}}.',
}

async function fluxos(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map(page => {
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray().map(ref => pdf.context.lookup(ref)) : [contents]
    return streams.filter(s => s instanceof PDFRawStream)
      .map(s => new TextDecoder().decode(decodePDFRawStream(s).decode())).join('\n')
  })
}

it('exibe o título antes da empresa e mantém linhas da declaração com entrelinha 1,5', async () => {
  const pdf = await getDocumentProxy(await gerarPdfDocumento(modelo, dados, []))
  try {
    expect(pdf.numPages).toBe(1)
    const items = (await (await pdf.getPage(1)).getTextContent()).items.filter(i => 'str' in i)
    const obter = (s: string) => {
      const item = items.find(i => i.str.includes(s))
      expect(item).toBeDefined()
      return item!
    }
    expect(obter(modelo.nome).transform[5]).toBeGreaterThan(obter(dados.razao_social).transform[5])
    const primeira = obter('Primeira linha de teste.')
    const segunda = obter('Segunda linha de teste.')
    const terceira = obter('Terceiro trecho de')
    const entrelinha = primeira.transform[5] - segunda.transform[5]
    expect(entrelinha).toBeCloseTo(primeira.height * 1.5, 1)
    expect(segunda.transform[5] - terceira.transform[5]).toBeGreaterThan(entrelinha)
  } finally { await pdf.destroy() }
})

it('desenha logo no cabeçalho e reutiliza a mesma imagem como marca d’água discreta; não inventa logo', async () => {
  const bytes = await gerarPdfDocumento(modelo, dados, [], { logo })
  const [comLogo] = await fluxos(bytes)
  const [semLogo] = await fluxos(await gerarPdfDocumento(modelo, dados, []))
  expect(comLogo.match(/\/Image[^\s]* Do/g)).toHaveLength(2)
  expect(semLogo).not.toMatch(/\/Image[^\s]* Do/)
  const page = (await PDFDocument.load(bytes)).getPages()[0]
  const recursos = page.node.Resources()
  const imagens = recursos?.lookup(PDFName.of('XObject'), PDFDict)?.entries() ?? []
  expect(imagens).toHaveLength(2)
  expect(new Set(imagens.map(([, imagem]) => imagem.toString())).size).toBe(1)
  const estados = recursos?.lookup(PDFName.of('ExtGState'))?.toString() ?? ''
  expect(estados).toMatch(/\/ca\s+0\.0[1-9]\d*/)
})

it('preserva conteúdo, ordem e numeração em coletânea com declaração de várias páginas', async () => {
  const marcadores = Array.from({ length: 75 }, (_, i) => `Cláusula ${String(i + 1).padStart(2, '0')}: informação integral desta declaração.`)
  const longo = { ...modelo, texto: marcadores.join('\n\n') }
  const outro = { ...modelo, id: 'teste-outra', nome: 'Declaração complementar', texto: 'Anexo independente.' }
  const bytes = await gerarPdfColetanea([longo, outro], dados, { logo, mostrarAssinatura: false })
  const { text, totalPages } = await extractText(bytes)
  expect(totalPages).toBeGreaterThan(2)
  expect(text[0]).toContain(longo.nome)
  expect(text.at(-1)).toContain(outro.nome)
  expect(text.join(' ')).not.toContain('ASSINATURA DO REPRESENTANTE')
  expect(text.join(' ')).not.toContain(dados.representante)
  const vistos = text.join(' ').match(/Cláusula \d{2}/g)
  expect(vistos).toEqual(marcadores.map(m => m.slice(0, m.indexOf(':'))))
  text.forEach((pagina, i) => {
    expect(pagina).toContain(`Página ${i + 1} de ${totalPages}`)
    expect(pagina).toContain(`Documento ${i === totalPages - 1 ? 2 : 1} de 2`)
  })
})

it('respeita a opção de assinatura sem retirar a data de emissão', async () => {
  const gerar = (mostrarAssinatura: boolean) => gerarPdfDocumento(modelo, dados, [], { logo, mostrarAssinatura })
  const resultados = await Promise.all([true, false].map(async ativa => (await extractText(await gerar(ativa))).text.join(' ')))
  for (const texto of resultados) expect(texto).toContain(dados.data)
  expect(resultados[0]).toContain('ASSINATURA DO REPRESENTANTE')
  expect(resultados[0]).toContain(dados.representante)
  expect(resultados[1]).not.toContain('ASSINATURA DO REPRESENTANTE')
  expect(resultados[1]).not.toContain(dados.representante)
})
