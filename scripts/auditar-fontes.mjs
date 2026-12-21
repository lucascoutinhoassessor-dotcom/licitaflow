// Reproduz os recortes do relatório. Sem credenciais, sem escrita no banco.
import { setTimeout as esperar } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { resumirHistorico, mesesDisponiveis } from '../server/mercado-historico.js'
const rel = { em: new Date().toISOString(), consultas: [], mensal: [], editais: [], resultados: [], planos: [] }
const parados = new Set()
async function obter(url) {
  const host = new URL(url).host
  if (parados.has(host)) return null
  const log = { url }
  rel.consultas.push(log)
  await esperar(4800)
  try {
    const r = await fetch(url, {signal: AbortSignal.timeout(35000), redirect: 'error'})
    log.status = r.status
    if (r.status === 429) parados.add(host)
    if (r.status === 204) return []
    if (r.ok) return await r.json()
  } catch (e) { log.erro = e.cause?.code ?? e.name }
  return null
}
for (const mes of mesesDisponiveis()) {
  const {geral,indicadores} = resumirHistorico({de:mes+'-01',ate:mes+'-31'})
  rel.mensal.push({mes, ate:geral.ate, itens:geral.itens, compras:indicadores?.compras, empresas:indicadores?.empresas})
}
if (!process.argv.includes('--pca')) for (const [de,ate,m,uf] of [['20261218','20261218',6,'AC'],['20261214','20261220',6,'AC'],['20261218','20261218',8,'AC'],['20261201','20261220',4,'AC'],['20261101','20261130',12,'AC'],['20250101','20251231',12,'AC'],['20261219','20261219',6,'SP']]) {
  const url = 'https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?'+new URLSearchParams({dataInicial:de,dataFinal:ate,codigoModalidadeContratacao:m,uf,pagina:1,tamanhoPagina:50})
  const j = await obter(url)
  if (!j) continue
  const rows = j.data ?? j
  if (!Array.isArray(rows)) continue
  const ids = rows.map(x=>({id:x.numeroControlePNCP,s:x.situacaoCompraId,uf:x.unidadeOrgao.ufSigla,municipio:x.unidadeOrgao.municipioNome,unidade:x.unidadeOrgao.codigoUnidade,orgao:x.orgaoEntidade.cnpj,publicada:x.dataPublicacaoPncp,ate:x.dataEncerramentoProposta,atualizada:x.dataAtualizacaoGlobal}))
  rel.editais.push({de,ate,m,uf,total:j.totalRegistros??0,ids})
}
if (!process.argv.includes('--pca')) for (const dia of ['2026-12-18','2026-12-19','2026-12-13','2026-12-12','2026-11-15','2025-12-14','2024-12-15']) {
  const url='https://dadosabertos.compras.gov.br/modulo-contratacoes/3_consultarResultadoItensContratacoes_PNCP_14133?'+new URLSearchParams({pagina:1,tamanhoPagina:500,situacaoCompraItemResultadoId:1,dataResultadoPncpInicial:dia,dataResultadoPncpFinal:dia,valorTotalHomologadoInicial:'0.00',valorTotalHomologadoFinal:'10000000000000.00'})
  const j=await obter(url)
  if(!Array.isArray(j?.resultado)) continue
  const unicos = new Map()
  for(const r of j.resultado) {
    const k = [r.numeroControlePNCPCompra,r.numeroItemPncp,r.sequencialResultado]
    if (k.some(v=>v==null)||r.dataResultadoPncp?.slice(0,10)!==dia) continue
    const chave=k.join('|'), antes=unicos.get(chave)
    if (!antes || (antes.dataAtualizacaoPncp||antes.dataInclusaoPncp||'') < (r.dataAtualizacaoPncp||r.dataInclusaoPncp||'')) unicos.set(chave,r)
  }
  const ativos=[...unicos.values()].filter(r=>r.situacaoCompraItemResultadoId===1&&!r.dataCancelamentoPncp&&!r.indicadorSubcontratacao&&!r.moedaEstrangeiraId&&[null,undefined,1].includes(r.ordemClassificacaoSrp)&&r.valorTotalHomologado!=null&&'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ').includes(r.unidadeOrgaoUfSigla))
  let banco=null
  try { banco=JSON.parse(gunzipSync(readFileSync('dados-mercado/dias/'+dia+'.json.gz'))).total_api } catch { /* só arquivo mensal */ }
  const tela=resumirHistorico({de:dia,ate:dia}).geral.itens
  rel.resultados.push({dia,total:j.totalRegistros,banco,tela,ativos:unicos.size===j.totalRegistros?ativos.length:null,amostra:ativos[0]?.numeroControlePNCPCompra})
}
for(const ano of [2025,2026,2027,2028]) {
  const cnpj='37115375000107', seq=1
  const raiz='https://pncp.gov.br/api/pncp/v1/orgaos/'+cnpj+'/pca/'+ano
  const unidades=await obter(raiz+'/consolidado/unidades?pagina=1&tamanhoPagina=50')
  if(!Array.isArray(unidades))continue
  const plano=unidades.find(p=>p.sequencialPca===seq)
  const itens=plano?await obter(raiz+'/1/itens?pagina=1&tamanhoPagina=200'):null
  const id=cnpj+'/'+ano+'/1/'
  let local=[]
  try{local=JSON.parse(readFileSync('server/dados-pca/anos/ano-'+ano+'.json')).itens.filter(x=>x.id.startsWith(id))}catch{ /* ausente */ }
  const ids=new Set(local.map(x=>x.id))
  rel.planos.push({ano,cnpj,planosLidos:unidades.length,unidade:plano?.codigoUnidade,anual:local.length,primeiraPagina:itens?.length,comuns:itens?.filter(x=>ids.has(id+x.numeroItem)).length})
}
if (process.argv.includes('--pca')) {
  const {urlCompras, resumirPrecos} = await import('../server/precos.js')
  const url = urlCompras('M',310507,{exato:true,de:'2026-01-01',ate:'2026-12-19'})
  const j = await obter(url)
  if (j?.resultado) rel.precos = { total:j.totalRegistros, paginas:j.totalPaginas, recebidos:j.resultado.length,
    validos:resumirPrecos(j.resultado).total, exibidos:resumirPrecos(j.resultado).compras.length }
}
console.log(JSON.stringify(rel,null,2))
