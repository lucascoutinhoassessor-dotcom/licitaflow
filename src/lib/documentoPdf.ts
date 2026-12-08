import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { gerarDocumento, preencherModelo, totaisProposta, numeroDocumento, validarOpcoesDocumento, type DadosDocumento, type ItemProposta, type ModeloDocumento, type OpcoesDocumento } from './documentosPadronizados'

/** Proposta A4 com identidade do cliente, tabela paginada e totais calculados. */
export function gerarPdfDocumento(modelo: ModeloDocumento, dados: DadosDocumento, itens: ItemProposta[], opcoes: Partial<OpcoesDocumento> = {}): Promise<Uint8Array> {
  return renderizarPdfDocumento(modelo, dados, itens, opcoes, true)
}

async function renderizarPdfDocumento(modelo: ModeloDocumento, d: DadosDocumento, todos: ItemProposta[], parcial: Partial<OpcoesDocumento>, numerar: boolean) {
  gerarDocumento(modelo, d, todos, parcial)
  const o = validarOpcoesDocumento(parcial), itens = todos.filter((i) => i.incluir !== false)
  const pdf = await PDFDocument.create()
  pdf.setTitle(modelo.nome); pdf.setAuthor(d.razao_social); pdf.setSubject(`${d.processo} | ${d.orgao}`)
  const normal = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold), titulo = await pdf.embedFont(StandardFonts.TimesRomanBold)
  const cor = rgb(parseInt(o.cor.slice(1,3),16)/255,parseInt(o.cor.slice(3,5),16)/255,parseInt(o.cor.slice(5,7),16)/255)
  const tinta = rgb(.12,.18,.24), cinza = rgb(.39,.46,.53), claro = rgb(.95,.965,.977), branco = rgb(1,1,1), borda = rgb(.86,.90,.93)
  const W=595.28,H=841.89,M=48,CW=W-M*2
  let p: PDFPage, y=0
  let logo: Awaited<ReturnType<typeof pdf.embedPng>> | undefined
  if(o.logo) {
    try { logo = o.logo.startsWith('data:image/png;') ? await pdf.embedPng(o.logo) : await pdf.embedJpg(o.logo) }
    catch { throw new Error('A logo não pôde ser lida. Envie uma imagem PNG ou JPG válida.') }
  }
  const proposta = modelo.categoria === 'proposta'
  // Ainda ficam 11 pt livres acima do divisor do rodapé (48 pt).
  const rodape = proposta ? 59 : 64
  const areaAssinatura = 80, larguraAssinatura = 284
  const folgaAbaixoDaCaixa = 14, alturaLinhaNaCaixa = 8, recuoDaLinha = 10
  const entrelinha = proposta ? 1.5 : 1.35
  const folgaTexto = proposta ? 8 : 5
  const passoSecao = proposta ? 19 : 18
  const claroNaMarca = .2126 * cor.red + .7152 * cor.green + .0722 * cor.blue > .58
  const tintaMarca = claroNaMarca ? tinta : cor
  const tintaSobreMarca = claroNaMarca ? tinta : branco
  const nomeContinuacao = wrap(modelo.nome, CW, 8.5, proposta)
  const yContinuacao = H - 75 - nomeContinuacao.length * 11
  function wrap(texto: string, largura = CW, size = 10, forte = false, fonte?: PDFFont) {
    const font = fonte ?? (forte ? bold : normal), linhas: string[] = []
    for (const paragrafo of texto.replace(/\t/g, ' ').split('\n')) {
      let atual = ''
      for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
        if (font.widthOfTextAtSize(palavra, size) > largura) {
          if (atual) { linhas.push(atual); atual = '' }
          for (const letra of palavra) {
            if (font.widthOfTextAtSize(atual + letra, size) > largura) { linhas.push(atual); atual = '' }
            atual += letra
          }
        } else if (atual && font.widthOfTextAtSize(atual + ' ' + palavra, size) > largura) {
          linhas.push(atual); atual = palavra
        } else atual += (atual ? ' ' : '') + palavra
      }
      linhas.push(atual)
    }
    return linhas
  }
  function desenhar(texto: string, x: number, yy: number, size = 10, forte = false, color = tinta) {
    if (texto) p.drawText(texto, { x, y: yy, size, font: forte ? bold : normal, color })
  }
  function linha(altura: number) {
    p.drawLine({ start: { x: M, y: altura }, end: { x: W - M, y: altura }, color: borda, thickness: .65 })
  }
  function nova(primeira = false) {
    p = pdf.addPage([W, H])
    p.drawRectangle({ x: 0, y: H - 4, width: W, height: 4, color: cor })
    if (proposta && logo) {
      const marca = logo.scaleToFit(236, 150)
      p.drawImage(logo, { x: (W - marca.width) / 2, y: 425 - marca.height / 2, width: marca.width, height: marca.height, opacity: .055 })
    }
    if (primeira && proposta) {
      let yy = H - 45
      const largura = logo ? CW - 126 : CW
      if (logo) {
        const s = logo.scaleToFit(103, 46)
        p.drawImage(logo, { x: W - M - s.width, y: H - 91 + (46 - s.height) / 2, width: s.width, height: s.height })
      }
      const linhasTitulo = wrap(modelo.nome, largura, 23, true, titulo)
      if (linhasTitulo.length > 3) throw new Error('O título está muito longo. Reduza para caber no cabeçalho da proposta.')
      for (const l of linhasTitulo) {
        p.drawText(l, { x: M, y: yy, font: titulo, size: 23, color: o.estilo === 'classico' ? tinta : tintaMarca })
        yy -= 30
      }
      for (const l of wrap(d.razao_social, largura, 13, true)) {
        desenhar(l, M, yy, 13, true); yy -= 19
      }
      const contatos = [[`CNPJ ${d.cnpj}`, d.email, d.telefone].filter(Boolean).join('  |  '), d.endereco].filter(v => v.trim()).join('\n')
      for (const l of wrap(contatos, largura, 8.5)) {
        desenhar(l, M, yy, 8.5, false, cinza); yy -= 13
      }
      const limite = logo ? Math.min(yy, H - 99) : yy
      linha(limite - 1)
      y = limite - 14
    } else if (primeira) {
      const xEmpresa = logo ? M + 116 : M
      let baseLogo = Infinity
      if (logo) {
        const s = logo.scaleToFit(100, 38)
        baseLogo = H - 29 - (38 + s.height) / 2
        p.drawImage(logo, { x: M, y: baseLogo, width: s.width, height: s.height })
      }
      let yy = H - 37
      for (const l of wrap(d.razao_social, W - M - xEmpresa, 13, true)) {
        desenhar(l, xEmpresa, yy, 13, true, tintaMarca); yy -= 16
      }
      const contatos = [`CNPJ ${d.cnpj}`, [d.email, d.telefone].filter(Boolean).join('  |  '), d.endereco].filter(s => s.trim()).join('\n')
      for (const l of wrap(contatos, W - M - xEmpresa, 8.5)) {
        desenhar(l, xEmpresa, yy, 8.5, false, cinza); yy -= 11
      }
      const topo = Math.min(yy - 3, baseLogo - 12)
      let tamanhoTitulo = 21, linhasTitulo = wrap(modelo.nome, CW - 30, tamanhoTitulo, true, titulo)
      while (linhasTitulo.length > 2 && tamanhoTitulo > 16) {
        tamanhoTitulo--
        linhasTitulo = wrap(modelo.nome, CW - 30, tamanhoTitulo, true, titulo)
      }
      if (linhasTitulo.length > 2) throw new Error('O título está muito longo. Reduza para caber em até duas linhas.')
      const executivo = o.estilo === 'executivo', corTitulo = executivo ? tintaSobreMarca : tintaMarca
      const alturaFaixa = 30 + linhasTitulo.length * (tamanhoTitulo + 2)
      p.drawRectangle({ x: M, y: topo - alturaFaixa, width: CW, height: alturaFaixa, color: executivo ? cor : claro })
      if (!executivo) p.drawRectangle({ x: M, y: topo - alturaFaixa, width: 3, height: alturaFaixa, color: cor })
      desenhar(modelo.categoria === 'proposta' ? 'PROPOSTA  /  LICITAÇÃO' : 'DOCUMENTAÇÃO INSTITUCIONAL', M + 14, topo - 14, 7.5, true, corTitulo)
      let ty = topo - 36
      for (const l of linhasTitulo) {
        p.drawText(l, { x: M + 14, y: ty, font: titulo, size: tamanhoTitulo, color: corTitulo })
        ty -= tamanhoTitulo + 2
      }
      y = topo - alturaFaixa - 19
    } else {
      let topo = H - 36
      if (proposta) {
        for (const l of nomeContinuacao) { desenhar(l, M, topo, 8.5, true, tintaMarca); topo -= 11 }
        desenhar(wrap(d.razao_social, CW, 10, true)[0], M, topo - 3, 10, true, tinta)
        topo -= 14
      } else {
        desenhar(wrap(d.razao_social, CW, 10, true)[0], M, topo, 10, true, tintaMarca)
        topo -= 14
        for (const l of nomeContinuacao) { desenhar(l, M, topo, 8.5, false, cinza); topo -= 11 }
      }
      linha(topo - 2)
      y = yContinuacao
    }
  }
  function espaco(altura: number) {
    if (y - altura < rodape) nova()
  }
  const alturaTexto = (conteudo: string, size: number, forte = false) => wrap(conteudo, CW, size, forte).length * size * entrelinha + folgaTexto
  function texto(conteudo: string, size = 10, forte = false, color = tinta, largura = CW, x = M, reservarFim = 0) {
    const alturaLinha = size * entrelinha
    const linhas = wrap(conteudo, largura, size, forte)
    for (const [i, l] of linhas.entries()) {
      if (reservarFim && i === Math.max(0, linhas.length - 2)) espaco((linhas.length - i) * alturaLinha + folgaTexto + reservarFim)
      espaco(alturaLinha); desenhar(l, x, y, size, forte, color); y -= alturaLinha
    }
    y -= folgaTexto
  }
  function secao(nome: string, reserva = 15) {
    espaco(passoSecao + reserva)
    desenhar(nome.toUpperCase(), M, y, 9, true, tintaMarca)
    y -= passoSecao
  }
  const dataLocal = `${d.local}, ${d.data}.`
  const alturaData = 7 + alturaTexto(dataLocal, 9)
  const identificacaoAssinatura = `Representante / signatário · ${d.razao_social}`
  const alturaAssinatura = proposta
    ? alturaData + 3 + 8 + areaAssinatura + folgaAbaixoDaCaixa + alturaTexto(d.representante, 10, true) + alturaTexto(identificacaoAssinatura, 9)
    : alturaData + 54 + wrap(d.representante, CW, 10, true).length * 13.5 + wrap(d.razao_social, CW, 9).length * 12.15
  const alturaFecho = o.mostrarAssinatura ? alturaAssinatura : alturaData
  const secoesFinais = ([['Condições adicionais', o.observacoes], ['Dados bancários', o.dadosBancarios]] as const).filter(([, v]) => !!v)
  nova(true)
  const larguraData = 132, intervalo = 24, larguraDestino = CW - larguraData - intervalo
  const xData = W - M - larguraData
  desenhar('DESTINATÁRIO', M, y, 8, true, cinza)
  desenhar('EMISSÃO', xData, y, 8, true, cinza)
  y -= proposta ? 18 : 15
  let dadoY = y
  for (const l of wrap(d.orgao, larguraDestino, 10.5, true)) { desenhar(l, M, y, 10.5, true); y -= proposta ? 16 : 14 }
  for (const l of wrap(d.processo, larguraDestino, 9)) { desenhar(l, M, y, 9, false, cinza); y -= proposta ? 14 : 12 }
  for (const l of wrap(d.data, larguraData, 10, true)) { desenhar(l, xData, dadoY, 10, true); dadoY -= proposta ? 16 : 14 }
  for (const l of wrap(d.local, larguraData, 9)) { desenhar(l, xData, dadoY, 9, false, cinza); dadoY -= proposta ? 14 : 12 }
  y = Math.min(y, dadoY) - 3
  linha(y + 3)
  y -= 11

  if (d.objeto.trim() && !/\{\{\s*objeto\s*\}\}/.test(modelo.texto)) { secao('Objeto'); texto(d.objeto, 9, false, cinza) }
  if (modelo.categoria === 'proposta') secao('Apresentação da proposta')
  else y -= 7
  // Evita uma primeira linha solta no fim da página sem indivisibilizar textos longos.
  for (const paragrafo of preencherModelo(modelo.texto, d).split(/\n\s*\n/)) {
    const size = modelo.categoria === 'declaracao' ? 11 : 10
    espaco(Math.min(wrap(paragrafo, CW, size).length, 2) * size * entrelinha + folgaTexto)
    texto(paragrafo, size)
    y -= proposta ? 0 : 8
  }
  const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 }).replace(/\u00a0/g, ' ')
  if (modelo.categoria === 'proposta') {
    const totais = totaisProposta(itens)
    const colunas = [32, CW - 281, 56, 38, 75, 80]
    const rotulos = ['ITEM', 'DESCRIÇÃO / ESPECIFICAÇÃO', 'UNIDADE', 'QTD.', 'UNITÁRIO', 'TOTAL']
    const linhaAltura = 13, linhaFolga = 10, alturaCabecalho = 22, passoAbertura = 16, alturaAbertura = passoAbertura + alturaCabecalho
    const arranjo = itens.map((i, n) => {
      const descricao = i.descricao + (o.mostrarMarca && i.marca ? '\nMarca / modelo: ' + i.marca : '')
      const valores = [i.numero || String(n + 1), descricao, i.unidade, i.quantidade, moeda(numeroDocumento(i.valor)), moeda(totais.itens[n])]
      const celulas = valores.map((v, c) => wrap(v, colunas[c] - 10, c === 1 || c === 2 ? 8.5 : 8, c === 5))
      return { celulas, linhas: Math.max(...celulas.map(c => c.length)) }
    })
    const condicoes = [['Validade da proposta', d.validade], ['Entrega', d.entrega], ['Pagamento', d.pagamento]]
    const larguraCondicao = (CW - 26) / 3
    const valoresCondicao = condicoes.map(([, v]) => wrap(v || 'Conforme edital', larguraCondicao - 4, 9))
    const linhasCondicao = Math.max(...valoresCondicao.map(v => v.length))
    const curta = linhasCondicao <= 7
    const alturaTotal = 32
    const espacoAntesCondicoes = 17, passoCondicoes = 17, entrelinhaCondicoes = 13.5, folgaCondicoes = 16
    const alturaCondicao = espacoAntesCondicoes + passoCondicoes + linhasCondicao * entrelinhaCondicoes + folgaCondicoes
    const alturaSecoes = secoesFinais.reduce((a, [, v]) => a + passoSecao + alturaTexto(v, 10), 0)
    const fechoCurto = alturaSecoes <= 108 ? alturaSecoes + alturaFecho : 0
    const grupoFinal = curta ? alturaTotal + alturaCondicao + fechoCurto : alturaTotal
    const capacidade = (baseY: number) => Math.max(0, Math.floor((baseY - rodape - linhaFolga) / linhaAltura))
    const maxLinhas = capacidade(yContinuacao - alturaAbertura)
    const alturaLinha = (n: number) => n * linhaAltura + linhaFolga

    function iniciarTabela(continuacao: boolean) {
      desenhar(continuacao ? 'ITENS E VALORES  /  CONTINUAÇÃO' : 'ITENS E COMPOSIÇÃO DE VALORES', M, y, 9, true, tintaMarca)
      y -= passoAbertura
      p.drawRectangle({ x: M, y: y - alturaCabecalho + 1, width: CW, height: alturaCabecalho, color: cor })
      let x = M
      rotulos.forEach((r, n) => {
        const alinhado = n >= 3 ? x + colunas[n] - 5 - bold.widthOfTextAtSize(r, 7) : x + 5
        desenhar(r, alinhado, y - 13, 7, true, tintaSobreMarca)
        x += colunas[n]
      })
      y -= alturaCabecalho
    }
    function continuarTabela() { nova(); iniciarTabela(true) }
    // Evita deixar o cabeçalho da primeira tabela órfão sob um texto longo.
    const primeiraLinha = arranjo[0].linhas
    const reservaPrimeira = arranjo.length === 1 && primeiraLinha <= maxLinhas && alturaLinha(primeiraLinha) + grupoFinal <= yContinuacao - alturaAbertura - rodape
      ? grupoFinal : 0
    if (y - alturaAbertura - alturaLinha(primeiraLinha <= maxLinhas ? primeiraLinha : 2) - reservaPrimeira < rodape) nova()
    iniciarTabela(false)
    for (const [n, { celulas, linhas }] of arranjo.entries()) {
      const reservada = n === arranjo.length - 1 && alturaLinha(linhas) + grupoFinal <= yContinuacao - alturaAbertura - rodape ? grupoFinal : 0
      if (linhas <= maxLinhas && y - alturaLinha(linhas) - reservada < rodape) continuarTabela()
      let offset = 0
      while (offset < linhas) {
        if (!capacidade(y)) continuarTabela()
        const quantidade = Math.min(linhas - offset, capacidade(y))
        const altura = alturaLinha(quantidade)
        if (n % 2 === 0) p.drawRectangle({ x: M, y: y - altura, width: CW, height: altura, color: claro })
        let x = M
        celulas.forEach((ls, c) => {
          ls.slice(offset, offset + quantidade).forEach((l, j) => {
            const size = c === 1 || c === 2 ? 8.5 : 8, font = c === 5 ? bold : normal
            const xx = c >= 3 ? x + colunas[c] - 5 - font.widthOfTextAtSize(l, size) : x + 5
            desenhar(l, xx, y - 11 - j * linhaAltura, size, c === 5)
          })
          x += colunas[c]
        })
        y -= altura
        linha(y)
        offset += quantidade
      }
    }

    // A caixa de total e condições curtas avançam juntas quando falta espaço ao fim da tabela.
    espaco(grupoFinal)
    const textoTotal = moeda(totais.total)
    p.drawRectangle({ x: M, y: y - 32, width: CW, height: 27, color: cor })
    desenhar('VALOR TOTAL DA PROPOSTA', M + 12, y - 22, 8, true, tintaSobreMarca)
    desenhar(textoTotal, W - M - 12 - bold.widthOfTextAtSize(textoTotal, 15), y - 23, 15, true, tintaSobreMarca)
    y -= alturaTotal
    y -= espacoAntesCondicoes
    if (curta) {
      desenhar('CONDIÇÕES COMERCIAIS', M, y, 9, true, tintaMarca)
      y -= passoCondicoes
      const topo = y
      condicoes.forEach(([k], n) => {
        const x = M + n * (larguraCondicao + 13)
        desenhar(k, x, topo, 8, true, cinza)
        valoresCondicao[n].forEach((l, j) => desenhar(l, x, topo - 15 - j * entrelinhaCondicoes, 9))
      })
      y = topo - folgaCondicoes - linhasCondicao * entrelinhaCondicoes
    } else {
      secao('Condições comerciais')
      for (const [indice, [k, v]] of condicoes.entries()) {
        const valor = v || 'Conforme edital'
        const reservar = indice === condicoes.length - 1 && !secoesFinais.length ? alturaFecho : 0
        const bloco = alturaTexto(k, 9, true) + alturaTexto(valor, 9) + reservar
        espaco(reservar && bloco <= yContinuacao - rodape ? bloco : 31)
        texto(k, 9, true, tintaMarca); texto(valor, 9, false, tinta, CW, M, reservar)
      }
    }
  }
  for (const [indice, [nome, valor]] of secoesFinais.entries()) {
    const reservar = proposta && indice === secoesFinais.length - 1 ? alturaFecho : 0
    const bloco = passoSecao + alturaTexto(valor, 10) + reservar
    if (reservar && bloco <= yContinuacao - rodape) espaco(bloco)
    secao(nome)
    texto(valor, 10, false, tinta, CW, M, reservar)
  }
  espaco(alturaFecho)
  y -= 7
  texto(dataLocal, 9, false, cinza)
  if (o.mostrarAssinatura) {
    if (proposta) {
      y -= 3
      desenhar('ASSINATURA DO REPRESENTANTE', M, y, 8, true, tintaMarca)
      y -= 8
      // Linha interna para assinatura à mão, com espaço branco acima para assinatura digital.
      p.drawRectangle({ x: M, y: y - areaAssinatura, width: larguraAssinatura, height: areaAssinatura, color: branco, borderColor: borda, borderWidth: .65 })
      const yLinha = y - areaAssinatura + alturaLinhaNaCaixa
      p.drawLine({ start: { x: M + recuoDaLinha, y: yLinha }, end: { x: M + larguraAssinatura - recuoDaLinha, y: yLinha }, color: cinza, thickness: .72 })
      y -= areaAssinatura + folgaAbaixoDaCaixa
    } else {
      y -= 14
      p.drawLine({ start: { x: M, y }, end: { x: M + 255, y }, color: cinza, thickness: .7 })
      y -= 14
    }
    texto(d.representante, 10, true)
    if (proposta) texto(identificacaoAssinatura, 9, false, cinza)
    else {
      texto('Representante / signatário', 8, false, cinza)
      texto(d.razao_social, 9)
    }
  }
  const paginas=pdf.getPages()
  paginas.forEach((pagina,n)=>{p=pagina;p.drawLine({start:{x:M,y:48},end:{x:W-M,y:48},color:borda,thickness:.7});desenhar(`CNPJ ${d.cnpj}`,M,33,7.5,false,cinza);if(numerar)desenhar(`${n+1} / ${paginas.length}`,W-M-34,33,8,false,cinza)})
  return pdf.save()
}

function validarDeclaracoes(modelos: ModeloDocumento[]) {
  if (!modelos.length) throw new Error('Adicione pelo menos uma declaração à coletânea.')
  if (modelos.length > 30) throw new Error('A coletânea pode ter até 30 declarações.')
  if (modelos.some(m => m.categoria !== 'declaracao')) throw new Error('A coletânea aceita somente declarações.')
}

/** Cada documento começa em uma página nova e o rodapé numera o conjunto. */
async function juntarDocumentos(
  titulo: string,
  partes: { modelo: ModeloDocumento; itens: ItemProposta[]; opcoes: Partial<OpcoesDocumento> }[],
  dados: DadosDocumento,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(titulo); pdf.setAuthor(dados.razao_social); pdf.setSubject(`${dados.processo} | ${dados.orgao}`)
  const fonte = await pdf.embedFont(StandardFonts.Helvetica)
  const documentos: number[] = []
  for (const [indice, { modelo, itens, opcoes }] of partes.entries()) {
    if (!modelo.nome.trim() || !modelo.texto.trim()) throw new Error(`Preencha o título e o texto do documento ${indice + 1}.`)
    try {
      const origem = await PDFDocument.load(await renderizarPdfDocumento(modelo, dados, itens, opcoes, false))
      const paginas = await pdf.copyPages(origem, origem.getPageIndices())
      for (const pagina of paginas) { pdf.addPage(pagina); documentos.push(indice + 1) }
    } catch (erro) {
      const motivo = erro instanceof Error ? erro.message : 'Não foi possível gerar o PDF.'
      throw new Error(`${modelo.nome}: ${motivo}`)
    }
  }
  const paginas = pdf.getPages()
  paginas.forEach((p, n) => {
    const numero = `Página ${n + 1} de ${paginas.length}`
    p.drawText(numero, { x: 547.28 - fonte.widthOfTextAtSize(numero, 8), y: 33, size: 8, font: fonte, color: rgb(.39, .46, .53) })
    p.drawText(`Documento ${documentos[n]} de ${partes.length}`, { x: 280, y: 33, size: 7.5, font: fonte, color: rgb(.39, .46, .53) })
  })
  return pdf.save()
}

/** Cada declaração começa em uma nova página; a coletânea tem numeração única. */
export async function gerarPdfColetanea(modelos: ModeloDocumento[], dados: DadosDocumento, opcoes: Partial<OpcoesDocumento> = {}): Promise<Uint8Array> {
  validarDeclaracoes(modelos)
  return juntarDocumentos('Coletânea de declarações', modelos.map(modelo => ({ modelo, itens: [], opcoes })), dados)
}

/** A proposta abre o pacote; os anexos usam a mesma empresa, mas sem suas condições comerciais. */
export async function gerarPdfPacote(proposta: ModeloDocumento, declaracoes: ModeloDocumento[], dados: DadosDocumento, itens: ItemProposta[], opcoes: Partial<OpcoesDocumento> = {}): Promise<Uint8Array> {
  if (proposta.categoria !== 'proposta') throw new Error('Escolha um modelo de proposta para montar o pacote.')
  validarDeclaracoes(declaracoes)
  return juntarDocumentos('Proposta e declarações', [
    { modelo: proposta, itens, opcoes },
    ...declaracoes.map(modelo => ({ modelo, itens: [], opcoes: { ...opcoes, observacoes: '', dadosBancarios: '' } })),
  ], dados)
}
