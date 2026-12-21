// Integração de leitura. O único banco de escrita é o SQLite em memória.
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as esperar } from 'node:timers/promises'
import { readFileSync, writeFileSync } from 'node:fs'
import { buscarTurso, gravarEditais, ESQUEMA } from '../server/turso.js'
import { buscarCompras, precoValido, linhaDeCompra, resumirLinhas } from '../server/precos.js'
import { prepararIndicePca, combinarIndicePcaAno, buscarIndicePca } from '../server/mercado-pca-produto.js'
const em = new Date().toISOString()
const hoje = new Date(Date.parse(em)-10800000).toISOString().slice(0,10)
const rel = {em, chamadas:[], planos:[]}
const paradas = new Set()
async function consultar(url, opcoes) {
  const host = new URL(url).host
  if (paradas.has(host)) throw new Error('Limite da fonte')
  await esperar(5000)
  const r = await fetch(url, {...opcoes, signal:AbortSignal.timeout(30000), redirect:'error'})
  rel.chamadas.push({url,status:r.status})
  if(r.status===429) paradas.add(host)
  if(!r.ok) throw new Error('HTTP '+r.status)
  return r
}
if (!process.argv.includes("--pca")) try {
  const lista = await buscarCompras('M',310507,{exato:true,de:'2026-01-01',ate:'2026-12-19'},consultar)
  const linhas = lista.todas.map(linhaDeCompra).filter(precoValido)
  const lotes = []
  for(let i=0;i<linhas.length;i+=300) lotes.push(resumirLinhas(linhas,i).compras.length)
  rel.precos = { validas:linhas.length, lotes, parcial:lista.incompleto, ultima:resumirLinhas(linhas).compras[0]?.data }
} catch(e) { rel.precoErro = e.message }
if (!process.argv.includes("--pca")) try {
  const url = 'https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=20261214&dataFinal=20261220&codigoModalidadeContratacao=6&uf=AC&pagina=1&tamanhoPagina=50'
  const fonte = await (await consultar(url)).json()
  if (fonte.data.length !== fonte.totalRegistros || fonte.totalPaginas !== 1) throw new Error('Recorte incompleto')
  const db = new DatabaseSync(':memory:')
  const consultarSql = async (sql,args=[]) => db.prepare(sql).all(...args)
  const pipeline = async comandos => {for(const c of comandos) await consultarSql(...c)}
  const turso={consultar:consultarSql, pipeline, lote:cs=>Promise.all(cs.map(c=>consultarSql(...c))), transacao:async cs=>{
    db.exec('begin')
    try { await pipeline(cs); db.exec('commit') } catch(e) { db.exec('rollback'); throw e }
  }}
  await pipeline(ESQUEMA.map(s=>[s]))
  const metricas={}
  await gravarEditais(turso,fonte.data,em,metricas)
  const repeticao=await gravarEditais(turso,fonte.data)
  const todas=await buscarTurso(turso,{situacao:'publicacoes',inicio:'2026-12-14',fim:'2026-12-20',uf:'AC',modalidades:[6]})
  const abertas=await buscarTurso(turso,{uf:'AC',modalidades:[6]})
  rel.editais={metricas,repeticao,publicadas:todas.data.map(c=>c.numeroControlePNCP),abertas:abertas.data.map(c=>c.numeroControlePNCP)}
  db.close()
} catch(e) {rel.editalErro=e.message}
const geral=prepararIndicePca(JSON.parse(readFileSync('server/dados-pca/indice.json')))
const cnpj='37115375000107'
for(const ano of [2026,2027]) {
  try {
    const path='server/dados-pca/anos/ano-'+ano+'.json'
    const raw=JSON.parse(readFileSync(path))
    const prefixo=cnpj+'/'+ano+'/1'
    const plano=raw.planos.find(p=>p.id===prefixo)
    const itens=await (await consultar('https://pncp.gov.br/api/pncp/v1/orgaos/'+cnpj+'/pca/'+ano+'/1/itens?pagina=1&tamanhoPagina=200')).json()
    if(!Array.isArray(itens)||!itens.length||itens.length>=200||plano?.codigoUnidade!=='440001')throw new Error('Plano incompleto')
    const medir=()=>{
      const anual=prepararIndicePca(raw)
      if(!anual)throw new Error('Arquivo anual inválido')
      const indice=combinarIndicePcaAno(geral,anual,ano,hoje)
      const grupo=buscarIndicePca(indice,{ano,nomeOrgao:cnpj,limiteItens:500},hoje).orgaos[0]
      return { anual:anual.rows.filter(r=>r.item.id.startsWith(prefixo+'/')).length, uniao:indice.rows.filter(r=>r.item.id.startsWith(prefixo+'/')).length,
        retorno:grupo?.itens.filter(i=>i.plano===1).length, limitado:grupo?.itensLimitados }
    }
    const antes=medir(), adicionados=[], semDescricao=[]
    for (const i of itens) {
      if (i.codigoUnidade!=='440001'||i.cnpj!==cnpj || i.anoPca!==ano || i.sequencialPca!==1 || !Number.isSafeInteger(i.numeroItem) || i.numeroItem<=0) throw new Error('Identidade divergente')
      const id=prefixo+'/'+i.numeroItem
      if(raw.itens.some(x=>x.id===id))continue
      const individual=i.descricao?.trim()||i.pdmDescricao?.trim()
      const descricao=individual||i.grupoContratacaoNome?.trim()||i.classificacaoSuperiorNome?.trim()
      if (!descricao) { semDescricao.push({id,campos:Object.keys(i)}); continue }
      raw.itens.push({id,orgao:plano.orgao,uf:plano.uf,esfera:plano.esfera,descricao, ...(!individual?{descricaoDoGrupo:true}:{}),
        unidade:i.nomeUnidade??null, codigoUnidade:i.codigoUnidade, dataAtualizacao:i.dataAtualizacao??null, categoria:i.categoriaItemPcaNome??null,
        classificacao:i.classificacaoSuperiorNome??null,grupo:i.grupoContratacaoNome??null,medida:i.unidadeFornecimento??null,
        codigoItem:i.codigoItem==null?null:String(i.codigoItem),quantidade:i.quantidade??null,valorEstimado:i.valorTotal??null,
        dataDesejada:i.dataDesejada?.slice(0,10)??null,verificadoEm:em})
      adicionados.push(id)
    }
    const depois=medir()
    rel.planos.push({ano,antes,depois,adicionados,semDescricao,oficial:itens.length})
    if(process.argv.includes('--salvar-lacunas') && adicionados.length && depois.anual===itens.length-semDescricao.length) {
      writeFileSync(path,JSON.stringify(raw))
    }
  } catch(e){ rel.planos.push({ano,erro:e.message}) }
}
console.log(JSON.stringify(rel,null,2))
