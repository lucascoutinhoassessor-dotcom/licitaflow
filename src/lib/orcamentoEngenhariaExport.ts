import {strToU8, zipSync} from 'fflate'
import {PDFDocument, StandardFonts, rgb, type PDFPage} from 'pdf-lib'
import {formatarMoeda, formatarPercentual, type OrcamentoCalculado} from './orcamentoEngenharia'

import { CAMPOS_BDI, FORMULA_BDI, formatarTaxaBdi } from './memoriaBdi'

export type IdentidadeOrcamento = {titulo:string; empresa:string; cnpj:string; logo?:{ bytes:Uint8Array; tipo:'png'|'jpg'; largura:number; altura:number }}
type Celula = string | number | { formula:string; valor:number }
const xml = (s: string) => Array.from(s).filter((c) => {
  const n=c.codePointAt(0)!
  return n===9 || n===10 || n===13 || (n>=32 && !(n>=0xd800 && n<=0xdfff) && n!==0xfffe && n!==0xffff)
}).join('').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const cabec = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const baseRel = 'http://schemas.openxmlformats.org/package/2006/relationships'
const arquivo = (p:string, s:string, files:Record<string,Uint8Array>) => { files[p] = strToU8(cabec+s) }
const letra = (i:number) => String.fromCharCode(65+i)
const NOME_MEMORIA = 'Memória BDI'
const FORMULA_XLSX_BDI = 'IF(OR(COUNT(B4:B10)<>7,MIN(B4:B10)<0,B10>=1),NA(),(1+SUM(B4:B7))*(1+B8)*(1+B9)/(1-B10)-1)'
const cabecalhos = [
  ['Código','Serviço','Unidade','Quantidade','Materiais / un.','Mão de obra / un.','Equipamentos / un.','Outros / un.','Custo direto / un.','Total sem BDI','Total com BDI','Etapa'],
  ['Classe','Serviço','Valor (R$)','Participação','Acumulado'],
  ['Etapa','Serviço','Quantidade física','Unidade','Valor previsto','Total da etapa','Total acumulado'],
]

function planilha(linhas:Celula[][], estilos:(lin:number,col:number)=>number, widths:number[], desenho=false) {
  return `<worksheet xmlns="${ns}" xmlns:r="${rel}"><cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${linhas.map((cells,i) => `<row r="${i+1}">${cells.map((v,j)=>{
    const cr = `${letra(j)}${i+1}`
    const a = `r="${cr}" s="${estilos(i,j)}"`
    return typeof v === 'number' ? `<c ${a}><v>${v}</v></c>` : typeof v === 'string' ? `<c ${a} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>` : `<c ${a}><f>${xml(v.formula)}</f><v>${v.valor}</v></c>`
  }).join('')}</row>`).join('')}</sheetData>${desenho?'<drawing r:id="rId1"/>':''}</worksheet>`
}

export function exportarOrcamentoXlsx(modelo:OrcamentoCalculado, identificacao:IdentidadeOrcamento) {
  if (modelo.erros.length) throw new Error('Orçamento incompleto')
  const f:Record<string,Uint8Array> = {}
  const memoria = modelo.memoriaBdi
  const nomes = ['Orçamento','Curva ABC','Cronograma', ...(memoria ? [NOME_MEMORIA] : [])]
  const a = modelo.linhas.map((x,i):Celula[] => {
    const l = i+7
    return [x.codigo,x.descricao,x.unidade,x.qtd,x.materiais,x.maoObra,x.equipamentos,x.outros,
      {formula:`ROUND(SUM(E${l}:H${l}),4)`,valor:x.unitario},
      {formula:`ROUND(D${l}*I${l},2)`,valor:x.direto},
      {formula:`ROUND(D${l}*I${l}*(1+$B$4),2)`,valor:x.total},x.mes]
  })
  const prefixo = [[identificacao.titulo], [identificacao.empresa], ['CNPJ',identificacao.cnpj]]
  const total = a.length+6
  const orcamento:Celula[][] = [...prefixo,['BDI',memoria ? {formula:`'${NOME_MEMORIA}'!B11`,valor:modelo.bdi} : modelo.bdi],['Custos informados manualmente. Curva ABC e cronograma são retratos desta exportação.'],cabecalhos[0],...a,
    ['TOTAL','','','','','','','','',{formula:`SUM(J7:J${total})`,valor:modelo.direto},{formula:`SUM(K7:K${total})`,valor:modelo.total}]]
  const abc:Celula[][] = [[identificacao.titulo],['Retrato da Curva ABC no momento da exportação'],cabecalhos[1],
    ...modelo.abc.map(x=>[x.faixa,x.descricao,x.total,x.participacao,x.acumulado])]
  const cron:Celula[][] = [[identificacao.titulo],['Retrato do cronograma no momento da exportação'],cabecalhos[2],
    ...modelo.cronograma.flatMap(x=> [[x.mes,x.servicos.length?'Total da etapa':'Sem serviços','','','',x.valor,x.acumulado],
      ...x.servicos.map(y=>[x.mes,y.descricao,y.qtd,y.unidade,y.total])])]
  const logo = identificacao.logo
  const tipo = logo?.tipo
  arquivo('xl/worksheets/sheet1.xml',planilha(orcamento,(i,j)=> i===0||i===5?1:i===3&&j===1?(memoria?5:3):i>=6&&j>=4&&j<=8?4:i>=6&&(j===9||j===10)?2:0,[16,46,12,12,17,17,17,16,18,17,17,10],!!logo),f)
  arquivo('xl/worksheets/sheet2.xml',planilha(abc,(i,j)=>i===0||i===2?1:i>=3&&j===2?2:i>=3&&j>=3?3:0,[11,58,18,18,18]),f)
  arquivo('xl/worksheets/sheet3.xml',planilha(cron,(i,j)=>i===0||i===2?1:i>=3&&j>=4?2:0,[12,58,20,12,18,18,18]),f)
  if (memoria) {
    const linhas:Celula[][] = [['Memória de cálculo do BDI'],[identificacao.empresa],['Componente','Taxa'],
      ...CAMPOS_BDI.map(([chave,sigla,rotulo])=>[`${sigla} · ${rotulo}`,memoria.taxas[chave]]),
      ['BDI calculado',{formula:FORMULA_XLSX_BDI,valor:modelo.bdi}],
      ['Taxas informadas pelo usuário. Confira o edital e o regime aplicável.'],
      ['Referência da fórmula: CAIXA, FT 02.03 – Atendimento de Suspensivas de Engenharia.']]
    arquivo('xl/worksheets/sheet4.xml',planilha(linhas,(i,j)=> i===0||i===2?1:j===1&&i>=3&&i<=10?5:0,[71,17]),f)
  }
  if (logo) {
    const relDraw = `<Relationships xmlns="${baseRel}"><Relationship Id="rId1" Type="${rel}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`
    arquivo('xl/worksheets/_rels/sheet1.xml.rels',relDraw,f)
    arquivo('xl/drawings/_rels/drawing1.xml.rels',`<Relationships xmlns="${baseRel}"><Relationship Id="rId1" Type="${rel}/image" Target="../media/logo.${tipo}"/></Relationships>`,f)
    const dn='http://schemas.openxmlformats.org/drawingml/2006'
    const escala=Math.min(160/logo.largura,44/logo.altura)
    const cx=Math.round(9525*logo.largura*escala),cy=Math.round(9525*logo.altura*escala)
    arquivo('xl/drawings/drawing1.xml',`<xdr:wsDr xmlns:xdr="${dn}/spreadsheetDrawing" xmlns:a="${dn}/main" xmlns:r="${rel}"><xdr:oneCellAnchor><xdr:from><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Logo da empresa"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`,f)
    f[`xl/media/logo.${tipo}`] = logo.bytes
  }
  arquivo('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${logo?`<Default Extension="${tipo}" ContentType="image/${tipo==='jpg'?'jpeg':'png'}"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`:''}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${nomes.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,f)
  arquivo('_rels/.rels',`<Relationships xmlns="${baseRel}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,f)
  arquivo('xl/_rels/workbook.xml.rels',`<Relationships xmlns="${baseRel}">${nomes.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="sty" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,f)
  arquivo('xl/workbook.xml',`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${nomes.map((s,i)=>`<sheet name="${s}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`,f)
  arquivo('xl/styles.xml',`<styleSheet xmlns="${ns}"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.0000"/><numFmt numFmtId="166" formatCode="0.0000%"/></numFmts><fonts count="2"><font><name val="Arial"/><sz val="11"/></font><font><name val="Arial"/><sz val="11"/><b/><color rgb="FFFFFFFF"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF12364C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf xfId="0" numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/><xf xfId="0" numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/><xf xfId="0" numFmtId="10" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/><xf xfId="0" numFmtId="165" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/><xf xfId="0" numFmtId="166" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,f)
  return zipSync(f)
}

export async function exportarOrcamentoPdf(modelo:OrcamentoCalculado, id:IdentidadeOrcamento) {
  if (modelo.erros.length) throw new Error('Orçamento incompleto')
  const pdf = await PDFDocument.create()
  const normal = await pdf.embedFont(StandardFonts.Helvetica)
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold)
  const azul=rgb(.05,.20,.30), cinza=rgb(.23,.31,.36)
  const img=id.logo && (id.logo.tipo==='png'? await pdf.embedPng(id.logo.bytes) : await pdf.embedJpg(id.logo.bytes))
  const limpo=(s:string)=>Array.from(s.replace(/\s+/g,' ')).map(c=>{try{normal.encodeText(c);return c}catch{return '?'}}).join('')
  const corte=(s:string,w:number,t:number)=>{
    let a=limpo(s)
    if(normal.widthOfTextAtSize(a,t)<=w)return a
    while(a.length && normal.widthOfTextAtSize(a+'…',t)>w)a=a.slice(0,-1)
    return a+'…'
  }
  let pg:PDFPage
  let y=0
  const escrever=(s:string,x:number,width:number,size=10,b=false)=>pg.drawText(corte(s,width,size),{x,y,size,font:b?negrito:normal,color:b?azul:cinza})
  const pagina=(sec:string)=>{
    pg=pdf.addPage([595.28,841.89])
    pg.drawRectangle({x:34,y:803,width:527,height:4,color:rgb(.02,.42,.39)})
    y=775; escrever(id.titulo,34,img?395:525,18,true)
    y-=21; escrever(id.empresa,34,img?395:525,11,true)
    y-=16; escrever(id.cnpj?`CNPJ ${id.cnpj}`:'Orçamento técnico',34,420,10)
    if(img){const f=Math.min(1,110/img.width,48/img.height);pg.drawImage(img,{x:555-img.width*f,y:743,width:img.width*f,height:img.height*f})}
    y-=34; escrever(sec,34,525,14,true);y-=22
  }
  const secao=(nome:string)=>{
    if(y<150){pagina(nome);return}
    y-=15
    escrever(nome,34,525,13,true)
    y-=22
  }
  const resumo=(s:string)=>{escrever(s,34,525);y-=17}
  const tabela=(sec:string, heads:string[], larguras:number[], linhas:string[][])=>{
    const largura=(s:string)=>normal.widthOfTextAtSize(s,8.7)
    const quebrar=(s:string,max:number)=>{
      let linha=''
      const linhas=[]
      for(const termo of limpo(s).trim().split(' ')){
        if(linha && largura(linha+' '+termo)>max){linhas.push(linha);linha=''}
        if(linha)linha+=' '
        for(const char of termo){
          if(linha && largura(linha+char)>max){linhas.push(linha);linha=''}
          linha+=char
        }
      }
      return [...linhas,linha]
    }
    const linha=(values:string[][],title=false)=>{
      let x=34
      if(title)pg.drawRectangle({x,y:y-5,width:525,height:19,color:rgb(.88,.93,.95)})
      const inicial=y
      values.forEach((s,i)=>{s.forEach((txt,j)=>{y=inicial-j*12;escrever(txt,x+4,larguras[i]-8,8.7,title)});x+=larguras[i]})
      y=inicial-19-(Math.max(...values.map(v=>v.length))-1)*12
    }
    const cabecalho=heads.map(x=>[x])
    linha(cabecalho,true)
    linhas.forEach(cells=>{
      const combinadas=cells.map((s,i)=>quebrar(s,larguras[i]-9))
      if(y-12*(Math.max(...combinadas.map(x=>x.length))-1)<58){pagina(sec+' · continuação');linha(cabecalho,true)}
      linha(combinadas)
    })
  }
  const nomeServico=(x:{codigo:string;descricao:string})=>x.codigo.trim()?x.codigo.trim()+' · '+x.descricao:x.descricao
  pagina('Orçamento e composição de preço')
  resumo(`Sem BDI: ${formatarMoeda(modelo.direto)}   |   BDI: ${formatarPercentual(modelo.bdi)}   |   Total: ${formatarMoeda(modelo.total)}`)
  tabela('Orçamento e composição de preço',['Serviço','Qtd / un.','Unit. direto','Sem BDI','Com BDI'],[215,74,72,82,82],
    modelo.linhas.map(x=>[nomeServico(x),`${x.qtd} ${x.unidade}`,formatarMoeda(x.unitario),formatarMoeda(x.direto),formatarMoeda(x.total)]))
  secao('Composição dos custos unitários')
  tabela('Composição dos custos unitários',['Serviço','Materiais','Mão de obra','Equipamentos','Outros'],[185,85,85,85,85],
    modelo.linhas.map(x=>[nomeServico(x),...[x.materiais,x.maoObra,x.equipamentos,x.outros].map(formatarMoeda)]))
  secao('Curva ABC por valor')
  tabela('Curva ABC',['Classe','Serviço','Valor','Participação','Acumulado'],[45,240,90,75,75],
    modelo.abc.map(x=>[x.faixa,nomeServico(x),formatarMoeda(x.total),formatarPercentual(x.participacao),formatarPercentual(x.acumulado)]))
  secao('Cronograma físico-financeiro')
  tabela('Cronograma físico-financeiro',['Mês','Serviço','Qtd / un.','Previsto','Acumulado'],[40,215,70,100,100],
    modelo.cronograma.flatMap(x=>[[String(x.mes),x.servicos.length?'Total da etapa':'Sem serviços','',formatarMoeda(x.valor),formatarMoeda(x.acumulado)],
      ...x.servicos.map(u=>['',nomeServico(u),`${u.qtd} ${u.unidade}`,formatarMoeda(u.total),''])]))
  if (modelo.memoriaBdi) {
    const memoria = modelo.memoriaBdi
    pagina('Memória de cálculo do BDI')
    resumo(FORMULA_BDI.replace(/−/g,'-'))
    tabela('Memória de cálculo do BDI',['Componente','Taxa informada'],[371,154],
      CAMPOS_BDI.map(([chave,sigla,rotulo])=>[`${sigla} · ${rotulo}`,formatarTaxaBdi(memoria.taxas[chave])]))
    resumo(`BDI calculado: ${formatarTaxaBdi(memoria.bdi)}`)
    resumo('Referência da fórmula: CAIXA, FT 02.03 – Atendimento de Suspensivas de Engenharia.')
    resumo('Taxas informadas pelo usuário. Confira o edital e o regime aplicável.')
  }
  const pgs=pdf.getPages()
  pgs.forEach((p,i)=>p.drawText(`LicitaForce · orçamento preliminar · custos informados manualmente   |   ${i+1} / ${pgs.length}`,{x:34,y:31,size:8,font:normal,color:cinza}))
  return pdf.save()
}
