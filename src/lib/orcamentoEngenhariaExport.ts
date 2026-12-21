import {strToU8, zipSync} from 'fflate'
import {PDFDocument, StandardFonts, rgb, type PDFPage} from 'pdf-lib'
import {formatarMoeda, formatarPercentual, nomeRegimeReferencia, situacaoCustoReferencia, type OrcamentoCalculado} from './orcamentoEngenharia'

import { CAMPOS_BDI, FORMULA_BDI, REFERENCIA_BDI, formatarTaxaBdi } from './memoriaBdi'

export type IdentidadeOrcamento = {titulo:string; empresa:string; cnpj:string; processo?:string; logo?:{ bytes:Uint8Array; tipo:'png'|'jpg'; largura:number; altura:number }}
type Celula = string | number | { formula:string; valor:number|string }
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
const CALCULO_XLSX_BDI = '(1+SUM(B4:B7))*(1+B8)*(1+B9)/(1-B10)-1'
const FORMULA_XLSX_BDI = 'IF(OR(COUNT(B4:B10)<>7,MIN(B4:B10)<0,B10>=1),NA(),IF('+CALCULO_XLSX_BDI+'>10,NA(),'+CALCULO_XLSX_BDI+'))'
const cabecalhos = [
  ['Código','Serviço','Unidade','Quantidade','Materiais / un.','Mão de obra / un.','Equipamentos / un.','Outros / un.','Custo direto / un.','Total sem BDI','Total com BDI','Etapa','BDI próprio (%)','BDI aplicado (%)'],
  ['Classe','Serviço','Valor (R$)','Participação','Acumulado'],
]

type OpcaoFolha = { cabecalho?: number; filtro?: string; titulo?: string; mesclas?: string[]; desenho?: boolean; ocultar?: number[] }
const fx = (formula:string, valor:number): Celula => ({formula,valor})
const lx = (celula:string) => "'Orçamento'!" + celula
const nomeGrupo = (x:{codigo:string; descricao:string; unidade:string}) =>
  JSON.stringify([x.codigo.trim().toLowerCase(),x.descricao.toLowerCase(),x.unidade.toLowerCase()])

function planilha(linhas:Celula[][], estilos:(lin:number,col:number)=>number, widths:number[], op:OpcaoFolha={}) {
  const mesclas=[...(op.titulo?[op.titulo]:[]),...(op.mesclas??[])]
  const ultima = Math.max(widths.length,...linhas.map(x=>x.length))-1
  const colunas=widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"'+
    (op.ocultar?.includes(i)?' hidden="1"':'')+'/>').join('')
  const painel=op.cabecalho ? '<pane ySplit="'+op.cabecalho+'" topLeftCell="A'+(op.cabecalho+1)+'" activePane="bottomLeft" state="frozen"/>' : ''
  const selecao=op.cabecalho ? '<selection pane="bottomLeft" activeCell="A'+(op.cabecalho+1)+'" sqref="A'+(op.cabecalho+1)+'"/>' : ''
  const corpo=linhas.map((cells,i) => '<row r="'+(i+1)+'"'+(i===0?' ht="28" customHeight="1"':i+1===op.cabecalho?' ht="30" customHeight="1"':'')+'>'+cells.map((v,j)=>{
    const a = 'r="'+letra(j)+(i+1)+'" s="'+estilos(i,j)+'"'
    return typeof v==='number' ? '<c '+a+'><v>'+v+'</v></c>' : typeof v==='string' ? '<c '+a+' t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>' : '<c '+a+(typeof v.valor==='string'?' t="str"':'')+'><f>'+xml(v.formula)+'</f><v>'+xml(String(v.valor))+'</v></c>'
  }).join('')+'</row>').join('')
  return '<worksheet xmlns="'+ns+'" xmlns:r="'+rel+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:'+letra(ultima)+linhas.length+
    '"/><sheetViews><sheetView showGridLines="0" workbookViewId="0">'+painel+selecao+'</sheetView></sheetViews><sheetFormatPr defaultRowHeight="17"/><cols>'+colunas+
    '</cols><sheetData>'+corpo+'</sheetData>'+(op.filtro?'<autoFilter ref="'+op.filtro+'"/>':'')+(mesclas.length?'<mergeCells count="'+mesclas.length+'">'+mesclas.map(ref=>'<mergeCell ref="'+ref+'"/>').join('')+'</mergeCells>':'')+
    '<printOptions horizontalCentered="1"/><pageMargins left="0.35" right="0.35" top="0.5" bottom="0.45" header="0.25" footer="0.25"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'+
    (op.desenho?'<drawing r:id="rId1"/>':'')+'</worksheet>'
}

function desenharResumo(f:Record<string,Uint8Array>,aba:number,modelo:OrcamentoCalculado) {
  const dn='http://schemas.openxmlformats.org/drawingml/2006'
  const categoria = '<c:cat><c:strRef><c:f>Resumo!$A$5:$A$6</c:f><c:strCache><c:ptCount val="2"/>'+
    '<c:pt idx="0"><c:v>Valor sem BDI</c:v></c:pt><c:pt idx="1"><c:v>Acréscimo do BDI</c:v></c:pt></c:strCache></c:strRef></c:cat>'
  const valor = '<c:val><c:numRef><c:f>Resumo!$B$5:$B$6</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/>'+
    '<c:pt idx="0"><c:v>'+modelo.direto+'</c:v></c:pt><c:pt idx="1"><c:v>'+modelo.acrescimo+'</c:v></c:pt></c:numCache></c:numRef></c:val>'
  const titulo = '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Composição do valor final</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>'
  arquivo('xl/charts/chart1.xml','<c:chartSpace xmlns:c="'+dn+'/chart" xmlns:a="'+dn+'/main"><c:chart>'+titulo+
    '<c:plotArea><c:layout/><c:doughnutChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/>'+categoria+valor+
    '</c:ser><c:holeSize val="62"/></c:doughnutChart></c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>',f)
  arquivo('xl/worksheets/_rels/sheet'+aba+'.xml.rels','<Relationships xmlns="'+baseRel+'"><Relationship Id="rId1" Type="'+rel+'/drawing" Target="../drawings/drawing2.xml"/></Relationships>',f)
  arquivo('xl/drawings/_rels/drawing2.xml.rels','<Relationships xmlns="'+baseRel+'"><Relationship Id="rId1" Type="'+rel+'/chart" Target="../charts/chart1.xml"/></Relationships>',f)
  arquivo('xl/drawings/drawing2.xml','<xdr:wsDr xmlns:xdr="'+dn+'/spreadsheetDrawing" xmlns:a="'+dn+'/main" xmlns:c="'+dn+'/chart" xmlns:r="'+rel+'">'+
    '<xdr:oneCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'+
    '<xdr:ext cx="4200000" cy="2350000"/><xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="4" name="Composição do valor final"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>'+
    '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="4200000" cy="2350000"/></xdr:xfrm><a:graphic><a:graphicData uri="'+dn+'/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic>'+
    '</xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>',f)
}

export function exportarOrcamentoXlsx(modelo:OrcamentoCalculado, identificacao:IdentidadeOrcamento) {
  if (modelo.erros.length) throw new Error('Orçamento incompleto')
  const f:Record<string,Uint8Array> = {}
  const memoria = modelo.memoriaBdi
  const comReferencia=modelo.linhas.some(x=>x.procedencia)
  const origemCustos=comReferencia?'Arquivo próprio e/ou custos informados manualmente':'Custos informados manualmente'
  const nomes = ['Orçamento','Curva ABC','Cronograma', ...(memoria ? [NOME_MEMORIA] : []), 'Resumo','Composição de custos','Referências utilizadas']
  const abaResumo = nomes.indexOf('Resumo')+1
  const abaCustos = nomes.indexOf('Composição de custos')+1
  const abaRefs = nomes.indexOf('Referências utilizadas')+1
  const a = modelo.linhas.map((x,i):Celula[] => {
    const l = i+7
    const taxa = 'IF(M'+l+'="",$B$4,M'+l+')'
    return [x.codigo,x.descricao,x.unidade,x.qtd,x.materiais,x.maoObra,x.equipamentos,x.outros,
      fx('ROUND(SUM(E'+l+':H'+l+'),4)',x.unitario),fx('ROUND(D'+l+'*I'+l+',2)',x.direto),
      fx('ROUND(D'+l+'*I'+l+'*(1+N'+l+'),2)',x.total),x.mes,x.bdiProprioFracao??'',
      fx('IF($D$4<>1,0,IF(OR(NOT(ISNUMBER('+taxa+')),'+taxa+'<0,'+taxa+'>10),NA(),'+taxa+'))',x.bdiEfetivo)]
  })
  const prefixo = [[identificacao.titulo], [identificacao.empresa], ['CNPJ',identificacao.cnpj]]
  const total = a.length+6, linhaTotal=total+1
  const notas = 'Edite as células azuis. BDI próprio vazio usa o geral; 0% isenta o item. Informe custos sem BDI embutido.'
  const orcamento:Celula[][] = [...prefixo,['BDI geral',memoria ? fx("'"+NOME_MEMORIA+"'!B11",modelo.bdi) : modelo.bdi,'Aplicar BDI (1/0)',modelo.aplicarBdi?1:0], [notas],cabecalhos[0],...a,
    ['TOTAL','','','','','','','','',fx('SUM(J7:J'+total+')',modelo.direto),fx('SUM(K7:K'+total+')',modelo.total)]]
  const grupos = new Map<string,number[]>()
  modelo.linhas.forEach((l,i)=>{const chave=nomeGrupo(l);grupos.set(chave,[...(grupos.get(chave)??[]),i+7])})
  const fimAbc = modelo.abc.length+3
  const abc:Celula[][] = [[identificacao.titulo],['Recalcula a ordem por valor. Para alterar o agrupamento de serviços, reexporte após editar o orçamento.'],
    [...cabecalhos[1],'','Serviço vinculado','Chave inicial','Valor vinculado','Ordem'],
    ...modelo.abc.map((x,i)=>{
      const n=i+4, membros=grupos.get(nomeGrupo(x))??[]
      const part=lx('$K$'+linhaTotal)
      return [
        '—', x.descricao,fx('INDEX($I$4:$I$'+fimAbc+',MATCH(ROW()-3,$J$4:$J$'+fimAbc+',0))',x.total),
        fx('IF('+part+'>0,C'+n+'/'+part+',0)',x.participacao),
        fx('IF('+part+'>0,SUM($C$4:C'+n+')/'+part+',0)',x.acumulado),
        '',x.descricao,nomeGrupo(x),fx('SUM('+membros.map(m=>lx('K'+m)).join(',')+')',x.total),
        fx('RANK(I'+n+',$I$4:$I$'+fimAbc+',0)+COUNTIF($I$4:I'+n+',I'+n+')-1',i+1),
      ] as Celula[]
    })]
  // Fórmulas avaliadas pelo leitor; o cache textual mantém o resultado legível antes do recálculo.
  const textoFormula = (formula:string, valor:string) => ({formula,valor})
  modelo.abc.forEach((x,i)=>{
    const n=i+4
    abc[i+3][0]=textoFormula('IF('+lx('$K$'+linhaTotal)+'=0,"—",IF(SUM($C$4:C'+n+')-C'+n+'<'+lx('$K$'+linhaTotal)+'*0.8,"A",IF(SUM($C$4:C'+n+')-C'+n+'<'+lx('$K$'+linhaTotal)+'*0.95,"B","C")))',x.faixa)
    abc[i+3][1]=textoFormula('INDEX($G$4:$G$'+fimAbc+',MATCH(ROW()-3,$J$4:$J$'+fimAbc+',0))',x.descricao)
    const membros=grupos.get(nomeGrupo(x))??[]
    abc[i+3][6]=textoFormula(lx('B'+membros[0]),x.descricao)
  })
  const cron:Celula[][] = [[identificacao.titulo],['As linhas acompanham quantidade, etapa e valor do orçamento. O quadro à direita soma cada mês.'],
    ['Mês','Serviço','Quantidade física','Unidade','Valor previsto','','Mês','Total do mês','Acumulado','Participação'],
    ...Array.from({length:60},(_,i)=>{
      const n=i+4, l=i+7, x=modelo.linhas[i], mes=modelo.cronograma[i]
      const valores = x ? [fx(lx('L'+l),x.mes),textoFormula(lx('B'+l),x.descricao),fx(lx('D'+l),x.qtd),textoFormula(lx('C'+l),x.unidade),fx(lx('K'+l),x.total)] : ['','','','','']
      return [...valores,'',i+1,fx('ROUND(SUMIF('+lx('$L$7:$L$'+total)+',G'+n+','+lx('$K$7:$K$'+total)+'),2)',mes?.valor??0),
        fx('SUM($H$4:H'+n+')',mes?.acumulado??modelo.total),fx('IF('+lx('$K$'+linhaTotal)+'>0,H'+n+'/'+lx('$K$'+linhaTotal)+',0)',mes?.participacao??0)]
    })]
  const resumo:Celula[][] = [[identificacao.titulo],['Empresa',identificacao.empresa],['CNPJ',identificacao.cnpj],
    ['Processo',identificacao.processo||'Não informado'],['Valor sem BDI',fx(lx('J'+linhaTotal),modelo.direto)],
    ['Acréscimo do BDI',fx('ROUND(B7-B5,2)',modelo.acrescimo)],['Valor final',fx(lx('K'+linhaTotal),modelo.total)],
    ['Taxa geral',fx('IF('+lx('D4')+'=1,'+lx('B4')+',0)',modelo.bdi)],
    ['Método',textoFormula('IF('+lx('D4')+'<>1,"Sem BDI",IF(COUNTIF('+lx('$N$7:$N$'+total)+',"<>"&B8)>0,"BDI diferenciado por item","'+
      (memoria?'BDI geral calculado pelos componentes':'Taxa geral de BDI')+'"))',
      !modelo.aplicarBdi?'Sem BDI':modelo.bdiDiferenciado?'BDI diferenciado por item':memoria?'BDI geral calculado pelos componentes':'Taxa geral de BDI')],
    ['Fonte dos custos',origemCustos],['Para editar','Use a aba Orçamento. As células azuis são editáveis.']]
  const composicao:Celula[][] = [[identificacao.titulo],['Composição unitária pelos custos informados. Não representa uma composição analítica de catálogo.'],
    ['Código','Serviço','Unidade','Materiais','Mão de obra','Equipamentos','Outros','Total unitário'],
    ...modelo.linhas.map((x,i)=>{
      const n=i+7
      return [textoFormula('IF('+lx('A'+n)+'="","",'+lx('A'+n)+')',x.codigo),textoFormula(lx('B'+n),x.descricao),textoFormula(lx('C'+n),x.unidade),
        fx(lx('E'+n),x.materiais),fx(lx('F'+n),x.maoObra),fx(lx('G'+n),x.equipamentos),fx(lx('H'+n),x.outros),fx(lx('I'+n),x.unitario)]
    })]
  const referencias:Celula[][] = [[identificacao.titulo],['Campo','Registro'],
    ['Origem dos custos',comReferencia?'Arquivo próprio ou informação manual. Sem base oficial vinculada.':'Informação manual do usuário; nenhuma base oficial vinculada a este orçamento.'],
    ['Competência e regime',comReferencia?'Veja os dados declarados no arquivo de cada linha abaixo. Sem BDI não equivale a sem desoneração.':'Não informados. Sem BDI não equivale a sem desoneração.'],
    ...(comReferencia?[['Registro da exportação','O status de custo abaixo corresponde à geração. Alterações feitas diretamente no Excel não alteram esta trilha.']]:[]),
    ...modelo.linhas.flatMap((x,i)=>{
      const p=x.procedencia
      return p?[
        ['Linha '+(i+1)+' – arquivo próprio',p.arquivo], ['Código e serviço de origem',p.codigo+' · '+p.descricao],
        ['Unidade e categoria de origem',p.unidade+(p.categoria?' · '+p.categoria:'')],
        ['UF · competência · regime',p.uf+' · '+p.competencia+' · '+nomeRegimeReferencia(p.regime)],
        ['Custo unitário original (R$)',Number(p.custoDecimal)],
        ['Custo unitário adotado (R$)',x.unitario], ['Status de custo na geração',situacaoCustoReferencia(x)],
      ]:[]
    }),
    ...(memoria?[['Metodologia do BDI','CAIXA, FT 02.03 – Atendimento de Suspensivas de Engenharia. '+REFERENCIA_BDI]]:[])]
  const logo = identificacao.logo
  const tipo = logo?.tipo
  arquivo('xl/worksheets/sheet1.xml',planilha(orcamento,(i,j)=>
    i===0?6:i===5?1:i===linhaTotal-1?(j>=9&&j<=10?10:9):i===3?(j===1?(memoria?5:11):j===3?7:0):i>=6?(j<4||j===11?7:j<=7?8:j===8?12:j===12?11:j===13?5:2):0,
    [15,48,13,13,17,17,17,15,17,17,17,10,17,17],{cabecalho:6,filtro:'A6:N'+total,titulo:'A1:H1',mesclas:['A2:H2','A5:H5'],desenho:!!logo}),f)
  arquivo('xl/worksheets/sheet2.xml',planilha(abc,(i,j)=>i===0?6:i===2?1:i>=3&&j===2?2:i>=3&&j>=3&&j<=4?3:0,
    [11,57,18,16,16,10,26,26,18,16],{cabecalho:3,filtro:'A3:E'+fimAbc,titulo:'A1:E1',mesclas:['A2:E2'],ocultar:[5,6,7,8,9]}),f)
  arquivo('xl/worksheets/sheet3.xml',planilha(cron,(i,j)=>i===0?6:i===2?1:i>=3&&(j===4||j===7||j===8)?2:i>=3&&j===9?3:0,
    [11,44,16,12,17,4,11,17,17,16],{cabecalho:3,filtro:'A3:E'+(3+modelo.linhas.length),titulo:'A1:J1',mesclas:['A2:J2']}),f)
  if (memoria) {
    const linhas:Celula[][] = [['Memória de cálculo do BDI'],[identificacao.empresa],['Componente','Taxa'],
      ...CAMPOS_BDI.map(([chave,sigla,rotulo])=>[sigla+' · '+rotulo,memoria.taxas[chave]]),
      ['BDI calculado',fx(FORMULA_XLSX_BDI,modelo.bdi)],
      ['Taxas informadas pelo usuário. Confira o edital e o regime aplicável.'],
      ['Referência da fórmula: CAIXA, FT 02.03 – Atendimento de Suspensivas de Engenharia.']]
    arquivo('xl/worksheets/sheet4.xml',planilha(linhas,(i,j)=>i===0?6:i===2?1:j===1&&i>=3&&i<=9?11:j===1&&i===10?5:0,[71,20],
      {cabecalho:3,titulo:'A1:B1'}),f)
  }
  arquivo('xl/worksheets/sheet'+abaResumo+'.xml',planilha(resumo,(i,j)=>i===0?6:i===6?(j===1?10:9):j===1&&i>=4&&i<=5?2:j===1&&i===7?5:0,
    [30,53,14,14,14,14,14,14,14,14],{titulo:'A1:J1',desenho:true}),f)
  arquivo('xl/worksheets/sheet'+abaCustos+'.xml',planilha(composicao,(i,j)=>i===0?6:i===2?1:i>=3&&j>=3?12:0,
    [16,50,12,16,16,16,16,17],{cabecalho:3,titulo:'A1:H1',mesclas:['A2:H2'],filtro:'A3:H'+(3+a.length)}),f)
  arquivo('xl/worksheets/sheet'+abaRefs+'.xml',planilha(referencias,(i,j)=>i===0?6:i===1?1:j===1&&typeof referencias[i][j]==='number'?12:0,[32,100],{titulo:'A1:B1'}),f)
  desenharResumo(f,abaResumo,modelo)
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
  arquivo('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${logo?`<Default Extension="${tipo}" ContentType="image/${tipo==='jpg'?'jpeg':'png'}"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`:''}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/drawings/drawing2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>${nomes.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,f)
  arquivo('_rels/.rels',`<Relationships xmlns="${baseRel}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,f)
  arquivo('xl/_rels/workbook.xml.rels',`<Relationships xmlns="${baseRel}">${nomes.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="sty" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,f)
  arquivo('xl/workbook.xml',`<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView activeTab="${abaResumo-1}"/></bookViews><sheets>${nomes.map((s,i)=>`<sheet name="${s}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets><definedNames>${[6,3,3].map((row,i)=>`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${nomes[i]}'!${row}:${row}</definedName>`).join('')}</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,f)
  const fonte = (tam:number, cor:string, bold=false) => '<font><name val="Arial"/><sz val="'+tam+'"/><color rgb="'+cor+'"/>'+(bold?'<b/>':'')+'</font>'
  const fill = (cor:string) => '<fill><patternFill patternType="solid"><fgColor rgb="'+cor+'"/><bgColor indexed="64"/></patternFill></fill>'
  const xf = (fmt=0,font=0,fillId=0,wrap=false,vertical='center') =>
    '<xf xfId="0" numFmtId="'+fmt+'" fontId="'+font+'" fillId="'+fillId+'" borderId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="'+vertical+'"'+
    (wrap?' wrapText="1"':'')+'/></xf>'
  const formatos=['&quot;R$&quot; #,##0.00','#,##0.0000','0.0000%','&quot;R$&quot; #,##0.0000']
    .map((fmt,i)=>'<numFmt numFmtId="'+(164+i)+'" formatCode="'+fmt+'"/>').join('')
  const fontes=[fonte(10,'FF12364C'),fonte(10,'FFFFFFFF',true),fonte(15,'FFFFFFFF',true),fonte(10,'FF0E4C92'),fonte(10,'FF075E54',true)]
  const fundos=['<fill><patternFill patternType="none"/></fill>','<fill><patternFill patternType="gray125"/></fill>',fill('FF12364C'),fill('FFEAF4FE'),fill('FFDDF5EE')]
  const celulas=[xf(0,0,0,true),xf(0,1,2,true),xf(164),xf(10),xf(165),xf(166),xf(0,2,2),xf(0,3,3,true),
    xf(167,3,3),xf(0,4,4),xf(164,4,4),xf(166,3,3),xf(167)]
  arquivo('xl/styles.xml','<styleSheet xmlns="'+ns+'"><numFmts count="4">'+formatos+'</numFmts><fonts count="'+fontes.length+'">'+fontes.join('')+
    '</fonts><fills count="'+fundos.length+'">'+fundos.join('')+'</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="'+celulas.length+'">'+celulas.join('')+
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',f)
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
    if(id.processo){y-=16;escrever('Processo: '+id.processo,34,img?395:525,10)}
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
  resumo(`Sem BDI: ${formatarMoeda(modelo.direto)}   |   BDI geral: ${formatarPercentual(modelo.bdi)}   |   Total: ${formatarMoeda(modelo.total)}`)
  if (modelo.bdiDiferenciado) resumo('As taxas por item substituem a taxa geral.')
  tabela('Orçamento e composição de preço',['Serviço','Qtd / un.','Direto un.','Sem BDI','BDI aplicado','Total final'],[175,62,68,77,66,77],
    modelo.linhas.map(x=>[nomeServico(x),`${x.qtd} ${x.unidade}`,formatarMoeda(x.unitario),formatarMoeda(x.direto),formatarTaxaBdi(x.bdiEfetivo),formatarMoeda(x.total)]))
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
  const refs=modelo.linhas.flatMap((x,i)=>x.procedencia?[{linha:i+1,valor:x,p:x.procedencia}]:[])
  if(refs.length){
    secao('Referências do orçamento')
    resumo('Arquivo próprio, sem catálogo oficial vinculado. Regime de custos e BDI são independentes.')
    tabela('Referências do orçamento',['Linha e origem','Referência declarada','Custo unitário e status'],[194,160,171],
      refs.map(({linha,valor,p})=>[
        'Linha '+linha+' · '+p.codigo+' · '+p.descricao+' · '+p.unidade+(p.categoria?' · '+p.categoria:'')+' · '+p.arquivo,
        p.uf+' · '+p.competencia+' · '+nomeRegimeReferencia(p.regime),
        'Original: '+p.custoDecimal+' BRL · Adotado: '+valor.unitario.toLocaleString('pt-BR',{maximumFractionDigits:4})+' BRL · '+situacaoCustoReferencia(valor),
      ]))
  }
  const pgs=pdf.getPages()
  pgs.forEach((p,i)=>p.drawText(`LicitaForce · orçamento preliminar · ${refs.length?'arquivo próprio e/ou custos manuais':'custos informados manualmente'}   |   ${i+1} / ${pgs.length}`,{x:34,y:31,size:8,font:normal,color:cinza}))
  return pdf.save()
}
