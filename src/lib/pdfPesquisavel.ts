import { degrees, PDFDocument, popGraphicsState, pushGraphicsState, setCharacterSqueeze, setTextRenderingMode, StandardFonts, TextRenderingMode, type PDFFont } from 'pdf-lib'
import type { TextoReconhecidoPdf } from '@/lib/pdfOcr'

/** Troca os caracteres que a fonte padrão do PDF não grava por equivalentes simples (o texto é só para busca). */
export function textoGravavel(texto: string, aceitos: ReadonlySet<number>) {
  let saida = ''
  for (const ch of texto.normalize('NFC')) {
    const codigo = ch.codePointAt(0) ?? 0
    if (aceitos.has(codigo)) { saida += ch; continue }
    const simples = ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
    saida += [...simples].every(c => aceitos.has(c.codePointAt(0) ?? 0)) ? simples : /\s/.test(ch) ? ' ' : '?'
  }
  return saida.replace(/\s+/g, ' ').trim()
}

export interface ResultadoPdfPesquisavel {
  bytes: Uint8Array
  /** Páginas que receberam a camada de texto reconhecido. */
  paginas: number[]
}

function escreverLinhaInvisivel(pagina: ReturnType<PDFDocument['getPage']>, fonte: PDFFont, texto: string, l: { x: number; y: number; angulo: number; largura: number; altura: number }) {
  const tamanho = Math.max(1, Math.min(l.altura * 0.85, 200))
  const larguraNatural = fonte.widthOfTextAtSize(texto, tamanho)
  if (!(larguraNatural > 0)) return
  // Estica ou comprime a linha para ocupar a largura lida: a seleção e o destaque da busca caem sobre a imagem certa.
  const escala = Math.max(10, Math.min(1000, (l.largura / larguraNatural) * 100))
  pagina.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible), setCharacterSqueeze(escala))
  pagina.drawText(texto, { x: l.x, y: l.y, size: tamanho, font: fonte, rotate: degrees(l.angulo) })
  pagina.pushOperators(popGraphicsState())
}

/**
 * Gera uma CÓPIA do PDF com o texto reconhecido gravado como camada invisível sobre cada página digitalizada.
 * A imagem não muda; o arquivo original não é tocado. Páginas que já tinham texto nativo não recebem nada.
 */
export async function criarPdfPesquisavel(original: Uint8Array, registros: ReadonlyMap<number, TextoReconhecidoPdf>): Promise<ResultadoPdfPesquisavel> {
  const doc = await PDFDocument.load(original.slice(), { updateMetadata: false })
  const fonte = await doc.embedFont(StandardFonts.Helvetica)
  const aceitos = new Set(fonte.getCharacterSet())
  const paginas: number[] = []
  for (const [numero, leitura] of [...registros].sort((a, b) => a[0] - b[0])) {
    if (!Number.isInteger(numero) || numero < 1 || numero > doc.getPageCount() || !leitura.linhas?.length) continue
    const pagina = doc.getPage(numero - 1)
    let escreveu = false
    for (const l of leitura.linhas) {
      const texto = textoGravavel(l.texto, aceitos)
      if (!texto) continue
      escreverLinhaInvisivel(pagina, fonte, texto, l)
      escreveu = true
    }
    if (escreveu) paginas.push(numero)
  }
  if (!paginas.length) throw new Error('Nenhuma página reconhecida para gravar.')
  doc.setProducer('LicitaForce · OCR local')
  return { bytes: await doc.save(), paginas }
}

/** Texto reconhecido de todas as páginas lidas, em ordem, para baixar como .txt. */
export function textoOcrDoDocumento(registros: ReadonlyMap<number, TextoReconhecidoPdf>) {
  return [...registros]
    .filter(([, r]) => r.texto.trim())
    .sort((a, b) => a[0] - b[0])
    .map(([n, r]) => `--- Página ${n} ---\n${r.texto.trim()}`)
    .join('\n\n') + '\n'
}

/** Intervalos legíveis das páginas: [1,2,3,7] → "1–3 e 7". */
export function descreverPaginas(paginas: readonly number[]) {
  const ordenadas = [...new Set(paginas)].sort((a, b) => a - b)
  const faixas: string[] = []
  for (let i = 0; i < ordenadas.length; i++) {
    const inicio = ordenadas[i]
    while (i + 1 < ordenadas.length && ordenadas[i + 1] === ordenadas[i] + 1) i++
    faixas.push(ordenadas[i] === inicio ? String(inicio) : `${inicio}–${ordenadas[i]}`)
  }
  return faixas.length > 1 ? `${faixas.slice(0, -1).join(', ')} e ${faixas.at(-1)}` : faixas[0] ?? ''
}
