import { open, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const TETO_BYTES=2*1024*1024, TETO_SEMENTES=20
const codigoDigitos=(x,n=12) => typeof x==='string' && /^\d+$/.test(x) && x.length<=n && Number(x)>0
const horaCivil=/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?$/
const cnpjValido = x => {
  if (typeof x !== 'string' || !/^\d{14}$/.test(x) || [...new Set(x)].length < 2) return false
  let base=x.slice(0,12)
  for(let n=12;n<14;n++) {
    let soma=0,p=2
    for(let i=base.length-1;i>=0;i--) { soma+=Number(base[i])*p; p=p===9?2:p+1 }
    const r=soma%11, dv=r<2?0:11-r
    if(Number(x[n])!==dv) return false
    base+=dv
  }
  return true
}

export function extrairSementesPgc({ano,tipo,classe,paginas,codigoItem,tamanhoPagina=10}) {
  if(!Number.isInteger(ano)||ano<2020||ano>2099 || !['M','S'].includes(tipo) ||
     !Number.isInteger(classe)||classe<1 || !Array.isArray(paginas)||!paginas.length||paginas.length>(codigoItem?3:2) ||
     (codigoItem != null && !codigoDigitos(codigoItem)) ||
     (!codigoItem && tamanhoPagina!==10) || (codigoItem && ![10,500].includes(tamanhoPagina))) throw new Error('Parâmetros do piloto inválidos.')
  const sementes=new Map(), docs=new Set(), info={}
  let semVinculo=0, descricoesInadequadas=0, foraDoCodigo=0, lidas=0, linhasDaParticao=0, duplicadas=0
  for (let n=0;n<paginas.length;n++) {
    const p=paginas[n]
    if (!p || !Array.isArray(p.resultado)||p.resultado.length>tamanhoPagina ||
        !Number.isInteger(p.totalRegistros)||p.totalRegistros<=0||
        p.totalPaginas!==Math.ceil(p.totalRegistros/tamanhoPagina)||p.paginasRestantes!==p.totalPaginas-n-1||
        p.resultado.length!==Math.min(tamanhoPagina,p.totalRegistros-n*tamanhoPagina)||
        (n && p.totalRegistros!==info.totalRegistros)) throw new Error('A paginação da fonte não foi comprovada.')
    info.totalRegistros=p.totalRegistros
    for (const i of p.resultado) {
      linhasDaParticao++
      if(i?.anoPcaProjetoCompra!==ano||i.tipoItem!==tipo||
         (tipo==='M'?i.codigoClasseMaterial:i.codigoGrupoServico)!==classe) throw new Error('O retorno não corresponde ao filtro.')
      if (codigoItem!=null && i.codigoItemCatalogo!==codigoItem) {foraDoCodigo++;continue}
      if(++lidas>TETO_SEMENTES) throw new Error('Recorte de candidatos acima do limite do piloto.')
      if(!cnpjValido(i.orgao)||!codigoDigitos(i.codigoUasg,8)|| !Number.isSafeInteger(i.numeroItemPncp)||i.numeroItemPncp<1||
         !horaCivil.test(i.dataHoraPublicacaoPncp??'')||!Number.isFinite(Date.parse(i.dataHoraPublicacaoPncp+'Z'))) {semVinculo++;continue}
      const descricao=typeof i.descricaoItemCatalogo==='string'?i.descricaoItemCatalogo.trim():''
      if(!descricao||descricao.length>2048 || !codigoDigitos(i.codigoItemCatalogo)) {descricoesInadequadas++;continue}
      const id=`${i.orgao}/${ano}/${i.codigoUasg}/${i.numeroItemPncp}`
      if(docs.has(id)) {duplicadas++;continue}
      docs.add(id)
      if(sementes.size>=TETO_SEMENTES&&!sementes.has(i.orgao)) continue
      const s=sementes.get(i.orgao)??{cnpj:i.orgao, ano, candidatos:[]}
      s.candidatos.push({codigoUnidade:i.codigoUasg,numeroItem:i.numeroItemPncp,codigoCatalogo:i.codigoItemCatalogo,descricao})
      sementes.set(i.orgao,s)
    }
  }
  return {versao:1, fonte:'Compras.gov.br/PGC', escopo:'sementes-nao-verificadas-no-PNCP', ano,tipo,classe,
    totalRegistrosFonte:info.totalRegistros, lidas,semVinculo,descricoesInadequadas,foraDoCodigo,linhasDaParticao,duplicadas,
    codigoItemExato:codigoItem??null,particaoPgcCompleta:linhasDaParticao===info.totalRegistros,
    sementes:[...sementes.values()]}
}
async function lerLocal(path){
  const f=await open(path,'r')
  try{
    const info=await f.stat()
    if(!info.isFile()||!info.size||info.size>TETO_BYTES)throw new Error('Arquivo fora do orçamento.')
    const b=await f.readFile()
    if(b.length!==info.size)throw new Error('Arquivo mudou durante a leitura.')
    return JSON.parse(b.toString('utf8'))
  }finally{await f.close()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [, , ano, tipo, classe, destino, ...fontes]=process.argv
  if(!destino||fontes.length<1||fontes.length>2)throw new Error('Uso: ANO TIPO CLASSE SAIDA PAGINA1 [PAGINA2]')
  const paginas=await Promise.all(fontes.map(lerLocal))
  await writeFile(destino,JSON.stringify(extrairSementesPgc({ano:Number(ano),tipo,classe:Number(classe),paginas})),{flag:'wx'})
}
