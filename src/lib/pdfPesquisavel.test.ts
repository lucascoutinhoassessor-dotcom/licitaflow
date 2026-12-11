// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { linhasParaPdf, type TextoReconhecidoPdf } from './pdfOcr'
import { criarPdfPesquisavel, descreverPaginas, textoGravavel, textoOcrDoDocumento } from './pdfPesquisavel'

async function pdfEmBranco(paginas: number) {
  const doc = await PDFDocument.create()
  for (let i = 0; i < paginas; i++) doc.addPage([600, 800])
  return doc.save()
}

async function textoDasPaginas(bytes: Uint8Array) {
  const tarefa = getDocument({ data: bytes.slice() })
  const pdf = await tarefa.promise
  const saida: string[] = []
  const modos: number[][] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const pg = await pdf.getPage(n)
    const c = await pg.getTextContent()
    saida.push(c.items.flatMap(i => 'str' in i ? [i.str] : []).join(' ').replace(/\s+/g, ' ').trim())
    const ops = await pg.getOperatorList()
    modos.push(ops.fnArray.flatMap((f, i) => f === OPS.setTextRenderingMode ? [ops.argsArray[i][0] as number] : []))
  }
  await tarefa.destroy()
  return Object.assign(saida, { modos })
}

const leitura = (texto: string, linhas: TextoReconhecidoPdf['linhas']): TextoReconhecidoPdf => ({ texto, confianca: 90, limitado: false, linhas })

describe('cópia pesquisável do PDF', () => {
  it('converte as caixas lidas na imagem para pontos da página, com escala e giro', () => {
    // Página 600x800 lida a 2x sem giro: y da imagem cresce para baixo, o do PDF para cima.
    const semGiro = linhasParaPdf([{ text: ' Pregão   eletrônico ', bbox: { x0: 100, y0: 200, x1: 500, y1: 240 } }], (x, y) => [x / 2, 800 - y / 2])
    expect(semGiro).toEqual([{ texto: 'Pregão eletrônico', x: 50, y: 680, angulo: 0, largura: 200, altura: 20 }])
    // Giro de 90°: a linha de base sobe pela página.
    const girada = linhasParaPdf([{ text: 'Ata', bbox: { x0: 0, y0: 0, x1: 100, y1: 10 } }], (x, y) => [y, x])
    expect(girada[0]).toMatchObject({ angulo: 90, largura: 100, altura: 10 })
    expect(linhasParaPdf([{ text: '  ', bbox: { x0: 0, y0: 0, x1: 9, y1: 9 } }, { text: 'x', bbox: { x0: 5, y0: 5, x1: 5, y1: 9 } }], (x, y) => [x, y])).toEqual([])
  })

  it('troca só o que a fonte do PDF não grava e mantém os acentos do português', () => {
    const aceitos = new Set([...'abcdeçãoéíõú Aa?-'].map(c => c.codePointAt(0)!))
    expect(textoGravavel('ação  é', aceitos)).toBe('ação é')
    expect(textoGravavel('aĉe ≥ b', aceitos)).toBe('ace ? b')
  })

  it('grava o texto reconhecido sem tocar no original e o leitor encontra o texto na cópia', async () => {
    const original = await pdfEmBranco(3)
    const copiaDoOriginal = original.slice()
    const registros = new Map<number, TextoReconhecidoPdf>([
      [3, leitura('Valor global R$ 1.234,56', [{ texto: 'Valor global R$ 1.234,56', x: 60, y: 500, angulo: 0, largura: 260, altura: 14 }])],
      [1, leitura('Edital de licitação nº 12/2026\nPregão eletrônico', [
        { texto: 'Edital de licitação nº 12/2026', x: 50, y: 700, angulo: 0, largura: 300, altura: 18 },
        { texto: 'Pregão eletrônico ≥ menor preço', x: 50, y: 300, angulo: 90, largura: 280, altura: 12 },
      ])],
      [2, leitura('', [])],
    ])
    const r = await criarPdfPesquisavel(original, registros)
    expect(r.paginas).toEqual([1, 3])
    expect(original).toEqual(copiaDoOriginal)
    expect([...await textoDasPaginas(original)]).toEqual(['', '', ''])
    const textos = await textoDasPaginas(r.bytes)
    expect(textos[0]).toContain('Edital de licitação nº 12/2026')
    expect(textos[0]).toContain('Pregão eletrônico ? menor preço')
    expect(textos[1]).toBe('')
    expect(textos[2]).toContain('Valor global R$ 1.234,56')
    // Todo texto gravado é invisível (modo 3): a página continua mostrando só a imagem original.
    expect(textos.modos[0]).toEqual([3, 3])
    expect(textos.modos[2]).toEqual([3])
  })

  it('recusa quando nenhuma página tem texto reconhecido com posição', async () => {
    await expect(criarPdfPesquisavel(await pdfEmBranco(1), new Map([[1, leitura('só texto', undefined)]]))).rejects.toThrow('Nenhuma página')
  })

  it('monta o .txt e descreve as páginas', () => {
    expect(textoOcrDoDocumento(new Map([[4, leitura('quatro', [])], [2, leitura(' dois ', [])], [3, leitura('  ', [])]]))).toBe('--- Página 2 ---\ndois\n\n--- Página 4 ---\nquatro\n')
    expect(descreverPaginas([7, 1, 2, 3, 9, 10])).toBe('1–3, 7 e 9–10')
    expect(descreverPaginas([5])).toBe('5')
  })
})
