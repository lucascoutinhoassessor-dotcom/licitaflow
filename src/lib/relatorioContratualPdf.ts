import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib'

export interface RelatorioContratual {
  titulo: string
  escopo: string
  secoes: { titulo: string; linhas: string[]; vazio?: string }[]
}

export async function gerarRelatorioContratual(relatorio: RelatorioContratual): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(relatorio.titulo)
  const regular = await pdf.embedFont(StandardFonts.Helvetica), forte = await pdf.embedFont(StandardFonts.HelveticaBold)
  const permitidos = new Set(regular.getCharacterSet())
  const limpar = (s: string) => [...s.normalize('NFC').replace(/\u00a0/g, ' ')]
    .map(c => c === '\n' || permitidos.has(c.codePointAt(0)!) ? c : '?').join('')
  const W = 595.28, H = 841.89, M = 46, largura = W - M * 2
  const azul = rgb(.09, .2, .32), texto = rgb(.12, .17, .22), cinza = rgb(.33, .39, .46), borda = rgb(.85, .89, .93)
  let p: PDFPage, y: number
  function escrever(s: string, size = 10, negrito = false, cor = texto) {
    if (s) p.drawText(s, { x: M, y, size, font: negrito ? forte : regular, color: cor })
    y -= size * 1.5
  }
  function quebrar(s: string, size = 10, negrito = false) {
    const fonte = negrito ? forte : regular, linhas: string[] = []
    for (const paragrafo of limpar(s).split('\n')) {
      let linha = ''
      for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
        if (fonte.widthOfTextAtSize(linha ? linha + ' ' + palavra : palavra, size) <= largura) {
          linha += (linha ? ' ' : '') + palavra
          continue
        }
        if (linha) { linhas.push(linha); linha = '' }
        for (const caractere of palavra) {
          if (fonte.widthOfTextAtSize(linha + caractere, size) > largura) { linhas.push(linha); linha = '' }
          linha += caractere
        }
      }
      linhas.push(linha)
    }
    return linhas
  }
  function pagina(inicial = false) {
    p = pdf.addPage([W, H])
    p.drawRectangle({ x: 0, y: H-5, width: W, height: 5, color: azul })
    y = H - 42
    escrever('LICITAFORCE  /  ACOMPANHAMENTO CONTRATUAL', 8, true, cinza)
    for (const l of quebrar(relatorio.titulo, inicial ? 20 : 13, true)) escrever(l, inicial ? 20 : 13, true, azul)
    if (inicial) for (const l of quebrar(relatorio.escopo, 9)) escrever(l, 9, false, cinza)
    y -= 13
  }
  pagina(true)
  for (const secao of relatorio.secoes) {
    if (y < 110) pagina()
    for (const l of quebrar(secao.titulo, 11, true)) escrever(l, 11, true, azul)
    const lista = secao.linhas.length ? secao.linhas : [secao.vazio ?? 'Nenhum registro no recorte.']
    for (const item of lista) {
      const linhas = quebrar(item)
      if (y - Math.min(2, linhas.length) * 15 < 58) pagina()
      for (const l of linhas) {
        if (y < 58) pagina()
        escrever(l)
      }
      y -= 4
    }
    y -= 12
  }
  const paginas = pdf.getPages()
  paginas.forEach((atual, i) => {
    atual.drawLine({ start: { x: M, y: 46 }, end: { x: W - M, y: 46 }, color: borda, thickness: .7 })
    const numero = `Página ${i + 1} de ${paginas.length}`
    atual.drawText(numero, { x: W - M - regular.widthOfTextAtSize(numero, 8), y: 31, size: 8, font: regular, color: cinza })
  })
  return pdf.save()
}

export async function baixarRelatorioContratual(relatorio: RelatorioContratual, nome: string) {
  const bytes = await gerarRelatorioContratual(relatorio)
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = (nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 110) || 'relatorio') + '.pdf'
  document.body.append(a)
  try { a.click() } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}
