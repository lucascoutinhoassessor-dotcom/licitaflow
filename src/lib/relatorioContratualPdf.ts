import { PDFDocument, StandardFonts, rgb, type PDFPage, type RGB } from 'pdf-lib'
import { noAppNativo } from './pwa'

type Campo = { rotulo: string; valor: string }
type Indicador = Campo & { detalhe: string; destaque?: 'alerta' | 'recebido' }
type Coluna = { rotulo: string; peso: number; alinhar?: 'direita' }
type Secao = {
  titulo: string
  linhas?: string[]
  vazio?: string
  tabela?: { colunas: Coluna[]; linhas: string[][] }
}
export interface RelatorioContratual {
  titulo: string
  escopo: string
  metadados?: Campo[]
  indicadores?: { titulo: string; grupos: Indicador[][] }
  notas?: { titulo: string; linhas: string[] }
  secoes: Secao[]
}

export async function gerarRelatorioContratual(relatorio: RelatorioContratual): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(relatorio.titulo)
  pdf.setCreator('LicitaForce')
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const forte = await pdf.embedFont(StandardFonts.HelveticaBold)
  const permitidos = new Set(regular.getCharacterSet())
  const limpar = (s: string) => [...s.normalize('NFC').replace(/\u00a0/g, ' ')]
    .map(c => c === '\n' || permitidos.has(c.codePointAt(0)!) ? c : '?').join('')
  const W = 595.28, H = 841.89, M = 46, L = W - M * 2, limite = 60
  const azul = rgb(.055, .125, .235), tinta = rgb(.11, .18, .26), cinza = rgb(.31, .38, .46)
  const leve = rgb(.945, .967, .985), linha = rgb(.85, .895, .937)
  const teal = rgb(.02, .40, .37), aqua = rgb(.38, .89, .79), branco = rgb(1, 1, 1)
  const vermelho = rgb(.65, .16, .16), fundoAlerta = rgb(1, .949, .945)
  const fundoVerde = rgb(.90, .97, .945), cinzaClaro = rgb(.77, .83, .90)
  let p: PDFPage, y: number

  function quebrar(s: string, largura: number, size: number, bold = false) {
    const fonte = bold ? forte : regular, linhas: string[] = []
    for (const paragrafo of limpar(s).split('\n')) {
      let atual = ''
      for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
        if (fonte.widthOfTextAtSize(atual ? atual + ' ' + palavra : palavra, size) <= largura) {
          atual += (atual ? ' ' : '') + palavra
          continue
        }
        if (atual) { linhas.push(atual); atual = '' }
        for (const c of palavra) {
          if (fonte.widthOfTextAtSize(atual + c, size) > largura && atual) { linhas.push(atual); atual = '' }
          atual += c
        }
      }
      linhas.push(atual)
    }
    return linhas
  }
  function texto(s: string, x: number, base: number, size: number, bold = false, cor = tinta) {
    if (s) p.drawText(s, { x, y: base, size, font: bold ? forte : regular, color: cor })
  }
  function caixa(x: number, topo: number, largura: number, altura: number, cor: RGB, borda?: RGB) {
    p.drawRectangle({ x, y: topo - altura, width: largura, height: altura, color: cor,
      ...(borda ? { borderColor: borda, borderWidth: .65 } : {}) })
  }
  function linhas(ls: string[], x: number, base: number, size: number, passo: number, bold = false, cor = tinta) {
    ls.forEach((l, i) => texto(l, x, base - i * passo, size, bold, cor))
  }
  function pagina(inicial = false) {
    p = pdf.addPage([W, H])
    const size = inicial ? 27 : 15, passo = inicial ? 31 : 18
    const titulo = quebrar(relatorio.titulo, L, size, true)
    const altura = (inicial ? 105 : 67) + (titulo.length - 1) * passo
    caixa(0, H, W, altura, azul)
    caixa(0, H - altura, W, 3, aqua)
    texto('LICITAFORCE  /  ACOMPANHAMENTO CONTRATUAL', M, H - (inicial ? 32 : 22), 8.5, true, aqua)
    linhas(titulo, M, H - (inicial ? 68 : 45), size, passo, true, branco)
    y = H - altura - 21
  }
  function espaco(h: number, repeticao?: () => void) {
    if (y - h >= limite) return
    pagina()
    repeticao?.()
  }
  function tituloSecao(t: string) {
    const ls = quebrar(t, L - 11, 12, true)
    espaco(16 * ls.length + 38)
    caixa(M, y - 1, 2, 15, teal)
    linhas(ls, M + 10, y - 11, 12, 16, true, azul)
    y -= 16 * ls.length + 9
  }
  function blocos(linhasDoBloco: string[], realce: boolean) {
    const ls = linhasDoBloco, fundo = realce ? leve : branco
    let de = 0
    while (de < ls.length) {
      espaco(29)
      const qtd = Math.min(ls.length - de, Math.max(1, Math.floor((y - limite - 12) / 13)))
      const altura = qtd * 13 + 12
      caixa(M, y, L, altura, fundo, realce ? linha : undefined)
      linhas(ls.slice(de, de + qtd), M + 10, y - 14, 9.5, 13)
      y -= altura + 4
      de += qtd
    }
  }

  pagina(true)
  if (relatorio.metadados?.length) {
    const cards = relatorio.metadados, w = (L - 10) / 2
    for (let i = 0; i < cards.length; i += 2) {
      const par = cards.slice(i, i + 2).map(c => ({ ...c, ls: quebrar(c.valor, w - 22, 10.5, true) }))
      const h = 31 + Math.max(...par.map(c => c.ls.length)) * 13
      espaco(h + 8)
      par.forEach((c, j) => {
        const x = M + j * (w + 10)
        caixa(x, y, w, h, leve, linha)
        texto(limpar(c.rotulo.toLocaleUpperCase('pt-BR')), x + 11, y - 15, 7.7, true, cinza)
        linhas(c.ls, x + 11, y - 31, 10.5, 13, true, azul)
      })
      y -= h + 8
    }
    y -= 10
  } else if (relatorio.escopo) {
    const escopo = quebrar(relatorio.escopo, L - 22, 9.5)
    blocos(escopo, true)
    y -= 11
  }

  if (relatorio.indicadores?.grupos.length) {
    tituloSecao(relatorio.indicadores.titulo)
    for (const grupo of relatorio.indicadores.grupos) {
      if (!grupo.length) continue
      const gap = 8, w = (L - gap * (grupo.length - 1)) / grupo.length
      const cards = grupo.map(c => {
        const opcoes = [17, 15, 13, 11]
        const valor = limpar(c.valor)
        const size = opcoes.find(s => forte.widthOfTextAtSize(valor, s) <= w - 22) ?? 11
        const ls = quebrar(valor, w - 22, size, true)
        const ds = quebrar(c.detalhe, w - 22, 8)
        return { ...c, size, ls, ds, h: 56 + (ls.length - 1) * (size + 2) + ds.length * 10 }
      })
      const h = Math.max(...cards.map(c => c.h))
      espaco(h + 9)
      cards.forEach((c, i) => {
        const x = M + i * (w + gap)
        const cor = c.destaque === 'alerta' ? vermelho : c.destaque === 'recebido' ? teal : azul
        const fundo = c.destaque === 'alerta' ? fundoAlerta : c.destaque === 'recebido' ? fundoVerde : leve
        caixa(x, y, w, h, fundo, linha)
        caixa(x + 10, y - 8, 17, 2, cor)
        texto(limpar(c.rotulo), x + 10, y - 22, 9, true, cinza)
        linhas(c.ls, x + 10, y - 42, c.size, c.size + 2, true, cor)
        linhas(c.ds, x + 10, y - 55 - (c.ls.length - 1) * (c.size + 2), 8, 10, false, cinza)
      })
      y -= h + 8
    }
    y -= 9
  }

  if (relatorio.notas?.linhas.length) {
    const ls = relatorio.notas.linhas.flatMap(l => quebrar(l, L - 24, 8.5))
    const h = 31 + ls.length * 12
    espaco(h + 13)
    caixa(M, y, L, h, leve, linha)
    caixa(M, y, 2, h, teal)
    texto(limpar(relatorio.notas.titulo), M + 11, y - 15, 9, true, azul)
    linhas(ls, M + 11, y - 30, 8.5, 12, false, cinza)
    y -= h + 15
  }

  for (const secao of relatorio.secoes) {
    const tab = secao.tabela
    if (!tab?.linhas.length || !tab.colunas.length) {
      tituloSecao(secao.titulo)
      if (secao.linhas?.length) {
        for (const [i, linha] of secao.linhas.entries()) {
          blocos(quebrar(linha, L - 20, 9.5), i % 2 === 0)
        }
      } else {
        blocos(quebrar(secao.vazio ?? 'Nenhum registro no recorte.', L - 20, 9.5), true)
      }
      y -= 14
      continue
    }
    const pesos = tab.colunas.reduce((n, c) => n + c.peso, 0)
    let x = M
    const cols = tab.colunas.map(c => {
      const w = L * c.peso / pesos, inicio = x
      x += w
      return { ...c, w, x: inicio, ls: quebrar(c.rotulo, w - 16, 8, true) }
    })
    function cabecalhoTabela(continuacao = false) {
      tituloSecao(secao.titulo + (continuacao ? ' (continuação)' : ''))
      const h = 13 + Math.max(...cols.map(c => c.ls.length)) * 11
      caixa(M, y, L, h, azul)
      for (const c of cols) c.ls.forEach((l, j) => texto(l, c.alinhar === 'direita'
        ? c.x + c.w - 8 - forte.widthOfTextAtSize(l, 8) : c.x + 8, y - 14 - j * 11, 8, true, branco))
      y -= h
    }
    espaco(90)
    cabecalhoTabela()
    tab.linhas.forEach((row, i) => {
      const cs = cols.map((c, j) => quebrar(row[j] ?? '', c.w - 16, 8.5))
      const total = Math.max(...cs.map(c => c.length))
      // Uma fatura comum fica inteira na página. Só descrições maiores que uma página são divididas.
      const alturaCompleta = total * 12 + 12
      if (y - alturaCompleta < limite && alturaCompleta <= H - 170 - limite) {
        pagina()
        cabecalhoTabela(true)
      }
      let de = 0
      while (de < total) {
        espaco(28, () => cabecalhoTabela(true))
        const qtd = Math.min(total - de, Math.max(1, Math.floor((y - limite - 12) / 12)))
        const h = qtd * 12 + 12
        caixa(M, y, L, h, i % 2 ? leve : branco, linha)
        cols.forEach((c, j) => cs[j].slice(de, de + qtd).forEach((l, k) => texto(l, c.alinhar === 'direita'
          ? c.x + c.w - 8 - regular.widthOfTextAtSize(l, 8.5) : c.x + 8, y - 14 - k * 12, 8.5)))
        y -= h
        de += qtd
      }
    })
    y -= 17
  }
  const paginas = pdf.getPages()
  paginas.forEach((atual, i) => {
    atual.drawLine({ start: { x: M, y: 46 }, end: { x: W - M, y: 46 }, color: linha, thickness: .7 })
    atual.drawText('LICITAFORCE  /  RELATÓRIO GERENCIAL', { x: M, y: 31, size: 7.5, font: forte, color: cinza })
    const numero = `Página ${i + 1} de ${paginas.length}`
    atual.drawText(numero, { x: W - M - regular.widthOfTextAtSize(numero, 8), y: 31, size: 8, font: regular, color: cinza })
  })
  return pdf.save()
}

export async function baixarRelatorioContratual(relatorio: RelatorioContratual, nome: string) {
  const bytes = await gerarRelatorioContratual(relatorio)
  const arquivo = (nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 110) || 'relatorio') + '.pdf'
  const tipo = 'application/pdf'

  // A ponte já existe no app. Entrega o PDF diretamente, sem depender de o WebView
  // interceptar um clique sintético e voltar a ler um endereço blob:.
  if (noAppNativo()) {
    const ponte = (window as Window & { LFSite?: { salvar?: (nome: string, mime: string, base64: string) => void } }).LFSite
    if (typeof ponte?.salvar !== 'function' || bytes.length > 40 * 1024 * 1024) throw new Error('PDF indisponível para salvar no app')
    let binario = ''
    for (let i = 0; i < bytes.length; i += 8192) binario += String.fromCharCode(...bytes.subarray(i, i + 8192))
    ponte.salvar(arquivo, tipo, btoa(binario))
    return
  }

  const url = URL.createObjectURL(new Blob([bytes], { type: tipo }))
  const a = document.createElement('a')
  a.href = url
  a.download = arquivo
  document.body.append(a)
  try { a.click() } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}
