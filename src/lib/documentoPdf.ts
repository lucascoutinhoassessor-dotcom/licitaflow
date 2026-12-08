import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib'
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
  function wrap(texto: string, largura=CW, size=10, forte=false) {
    const font=forte?bold:normal, linhas:string[]=[]
    for(const paragrafo of texto.replace(/\t/g,' ').split('\n')) {
      let atual=''
      for(const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
        if(font.widthOfTextAtSize(palavra,size)>largura) {
          if(atual){linhas.push(atual);atual=''}
          for(const letra of palavra){if(font.widthOfTextAtSize(atual+letra,size)>largura){linhas.push(atual);atual=''};atual+=letra}
        } else if(atual && font.widthOfTextAtSize(atual+' '+palavra,size)>largura){linhas.push(atual);atual=palavra}
        else atual+=(atual?' ':'')+palavra
      }
      linhas.push(atual)
    }
    return linhas
  }
  function desenhar(texto:string,x:number,yy:number,size=10,forte=false,color=tinta){if(texto)p.drawText(texto,{x,y:yy,size,font:forte?bold:normal,color})}
  function nova(primeira=false) {
    p=pdf.addPage([W,H])
    p.drawRectangle({x:0,y:H-5,width:W,height:5,color:cor})
    if(primeira) {
      const xEmpresa=logo?208:M
      if(logo){const s=logo.scaleToFit(138,62);p.drawImage(logo,{x:M,y:750+(62-s.height)/2,width:s.width,height:s.height})}
      let yy=791
      for(const l of wrap(d.razao_social,W-M-xEmpresa,13,true)){desenhar(l,xEmpresa,yy,13,true,cor);yy-=17}
      for(const l of wrap(`CNPJ ${d.cnpj}\n${d.endereco}\n${[d.email,d.telefone].filter(Boolean).join(' | ')}`,W-M-xEmpresa,8.5)){desenhar(l,xEmpresa,yy-3,8.5,false,cinza);yy-=12}
      const topoFaixa=Math.min(724,yy-10), baseFaixa=topoFaixa-96
      const executivo=o.estilo==='executivo'
      p.drawRectangle({x:0,y:baseFaixa,width:W,height:96,color:executivo?cor:claro})
      desenhar(modelo.categoria==='proposta'?'FORNECIMENTO & SOLUÇÕES':'DOCUMENTAÇÃO INSTITUCIONAL',M,topoFaixa-20,8,true,executivo?branco:cor)
      let tamanhoTitulo=25,linhasTitulo=wrap(modelo.nome,CW,tamanhoTitulo,true)
      while(linhasTitulo.length>2&&tamanhoTitulo>16){tamanhoTitulo--;linhasTitulo=wrap(modelo.nome,CW,tamanhoTitulo,true)}
      if(linhasTitulo.length>2)throw new Error('O título está muito longo. Reduza para caber em até duas linhas.')
      let ty=topoFaixa-46
      for(const l of linhasTitulo.slice(0,2)){p.drawText(l,{x:M,y:ty,font:titulo,size:tamanhoTitulo,color:executivo?branco:cor});ty-=tamanhoTitulo+2}
      y=baseFaixa-24
    } else {
      desenhar(wrap(d.razao_social,CW,10,true)[0],M,797,10,true,cor)
      let topo=780
      for(const l of wrap(modelo.nome,CW,8.5)){desenhar(l,M,topo,8.5,false,cinza);topo-=12}
      p.drawLine({start:{x:M,y:topo-1},end:{x:W-M,y:topo-1},color:borda,thickness:.7})
      y=topo-23
    }
  }
  function espaco(altura:number){if(y-altura<70)nova()}
  function texto(texto:string,size=10,forte=false,color=tinta,largura=CW,x=M) {
    for(const l of wrap(texto,largura,size,forte)){espaco(size*1.5);desenhar(l,x,y,size,forte,color);y-=size*1.5}
    y-=6
  }
  function secao(nome:string){espaco(32);y-=7;desenhar(nome.toUpperCase(),M,y,9,true,cor);y-=18}
  nova(true)
  const destino=wrap(d.orgao,CW-145,11,true), processo=wrap(d.processo,CW-145,9)
  desenhar('DESTINATÁRIO',M,y,8,true,cinza);desenhar('EMISSÃO',W-M-105,y,8,true,cinza);y-=18
  const inicioMeta=y
  destino.forEach(l=>{desenhar(l,M,y,11,true);y-=16})
  processo.forEach(l=>{desenhar(l,M,y,9,false,cinza);y-=13})
  desenhar(d.data,W-M-105,inicioMeta,10,true)
  let ly=inicioMeta-16
  for(const l of wrap(d.local,105,8.5)){desenhar(l,W-M-105,ly,8.5,false,cinza);ly-=12}
  y=Math.min(y,ly)-15
  p.drawLine({start:{x:M,y:y+4},end:{x:W-M,y:y+4},color:borda,thickness:.7})
  if(d.objeto.trim()&&!/\{\{\s*objeto\s*\}\}/.test(modelo.texto)){secao('Objeto');texto(d.objeto,9,false,cinza)}
  if(modelo.categoria==='proposta')secao('Apresentação da proposta')
  else y-=15
  // Parágrafos separados mantêm a leitura de declarações extensas e evitam
  // deixar apenas a primeira linha de um parágrafo no fim da página.
  for(const paragrafo of preencherModelo(modelo.texto,d).split(/\n\s*\n/)) {
    const size=modelo.categoria==='declaracao'?11:10
    espaco(Math.min(wrap(paragrafo,CW,size).length,2)*size*1.5+6)
    texto(paragrafo,size)
    if(modelo.categoria==='declaracao')y-=7
  }
  const moeda=(v:number)=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:4}).replace(/\u00a0/g,' ')
  if(modelo.categoria==='proposta') {
    const totais=totaisProposta(itens)
    secao('Itens e composição de valores')
    const colunas=[28,235.28,26,36,84,90], rotulos=['ITEM','DESCRIÇÃO / ESPECIFICAÇÃO','UN.','QTD.','UNITÁRIO','TOTAL']
    function cabecalho(){espaco(46);p.drawRectangle({x:M,y:y-23,width:CW,height:28,color:cor});let x=M;rotulos.forEach((r,n)=>{desenhar(r,x+5,y-12,7,true,branco);x+=colunas[n]});y-=23}
    cabecalho()
    itens.forEach((i,n)=>{
      const descricao=i.descricao+(o.mostrarMarca&&i.marca?'\nMarca / modelo: '+i.marca:'')
      const valores=[i.numero||String(n+1),descricao,i.unidade,i.quantidade,moeda(numeroDocumento(i.valor)),moeda(totais.itens[n])]
      const celulas=valores.map((v,c)=>wrap(v,colunas[c]-10,c===1?8.5:8,c===5))
      const linhas=Math.max(...celulas.map(c=>c.length))
      if(linhas*13+18<630 && y-(linhas*13+18)<80){nova();secao('Itens e valores - continuação');cabecalho()}
      let offset=0
      while(offset<linhas) {
        if(y<112){nova();secao('Itens e valores - continuação');cabecalho()}
        const disponiveis=Math.max(1,Math.floor((y-80-18)/13)), quantidade=Math.min(linhas-offset,disponiveis), altura=quantidade*13+18
        if(n%2===0)p.drawRectangle({x:M,y:y-altura,width:CW,height:altura,color:claro})
        let x=M
        celulas.forEach((ls,c)=>{ls.slice(offset,offset+quantidade).forEach((l,j)=>{
          const size=c===1?8.5:8,font=c===5?bold:normal
          const xx=c>=3?x+colunas[c]-5-font.widthOfTextAtSize(l,size):x+5
          desenhar(l,xx,y-14-j*13,size,c===5)
        });x+=colunas[c]})
        y-=altura
        p.drawLine({start:{x:M,y},end:{x:W-M,y},color:borda,thickness:.5})
        offset+=quantidade
      }
    })
    espaco(85);y-=15
    p.drawRectangle({x:M+160,y:y-50,width:CW-160,height:50,color:cor})
    desenhar('VALOR TOTAL DA PROPOSTA',M+176,y-17,8,true,branco)
    desenhar(moeda(totais.total),M+176,y-38,19,true,branco);y-=75
    const condicoes=[['Validade da proposta',d.validade],['Entrega',d.entrega],['Pagamento',d.pagamento]]
    const larguraCondicao=(CW-28)/3
    const valoresCondicao=condicoes.map(([,v])=>wrap(v||'Conforme edital',larguraCondicao,9))
    const alturaCondicao=Math.max(...valoresCondicao.map(v=>v.length))*13+25
    if(alturaCondicao>135) {
      secao('Condições comerciais')
      for(const [k,v] of condicoes){espaco(45);texto(k,9,true,cor);texto(v||'Conforme edital',9)}
    } else {
      espaco(alturaCondicao+40);secao('Condições comerciais')
      const topo=y
      condicoes.forEach(([k],n)=>{const x=M+n*(larguraCondicao+14);desenhar(k,x,topo,8,true,cinza);valoresCondicao[n].forEach((l,j)=>desenhar(l,x,topo-18-j*13,9))})
      y=topo-alturaCondicao
    }
  }
  if(o.observacoes){secao('Condições adicionais');texto(o.observacoes)}
  if(o.dadosBancarios){secao('Dados bancários');texto(o.dadosBancarios)}
  const alturaAssinatura=90+wrap(d.representante,CW,10,true).length*15+wrap(d.razao_social,CW,9).length*13.5+wrap(`${d.local}, ${d.data}.`,CW,9).length*13.5
  espaco(o.mostrarAssinatura?alturaAssinatura:35);y-=12;texto(`${d.local}, ${d.data}.`,9,false,cinza)
  if(o.mostrarAssinatura){y-=24;p.drawLine({start:{x:M,y},end:{x:M+300,y},color:cinza,thickness:.7});y-=18;texto(d.representante,10,true);texto('Representante / signatário',8,false,cinza);texto(d.razao_social,9)}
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
