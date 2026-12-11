// PNCP Manual 9.16: exportação oficial por órgão/ano, reconciliada com 9.4 e 9.6.
import { UFS_PCA } from '../server/mercado-pca-produto.js'
const prefixo = 'https://pncp.gov.br/api/pncp/v1/orgaos'
const campos = ['UASG','Id do item no PCA','Categoria do Item','Nome da Futura Contratação',
  'Código da Classificação Superior (Classe/Grupo)','Nome da Classificação Superior (Classe/Grupo)',
  'Nome do PDM do Item','Código do Item','Descrição do Item','Unidade de Fornecimento',
  'Quantidade Estimada','Valor Total Estimado (R$)','Data Desejada']
const limiteLinhas = 15_000
const limitePlanos = 8
const falha = () => { throw new Error('Exportação PCA não pôde ser conciliada.') }
const num = x => {
  if (!x.trim()) return null
  if (!/^(?:\d{1,16}|\d{1,3}(?:\.\d{3}){1,5})(?:,\d{1,8})?$/.test(x.trim())) falha()
  const n = Number(x.trim().replaceAll('.','').replace(',','.'))
  return n > 0 ? n : null
}
const data = x => {
  if (!x.trim()) return null
  const m = /^(\d{2})\/(\d{2})\/(20\d{2})$/.exec(x.trim())
  if (!m) falha()
  const d = [m[3],m[2],m[1]].join('-')
  if (!Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10) !== d) falha()
  return d
}

// CSV delimitado por ; com aspas, aspas escapadas e campos multilinha.
// Qualquer truncamento, coluna divergente ou aspas inválidas invalida o recorte.
export function lerCsvPca(s) {
  const rows = []
  let row = [], value = '', estado = 'inicio'
  const campo = () => {
    if (value.length > 24_000 || row.length >= 128) falha()
    row.push(value); value = ''; estado = 'inicio'
  }
  const linha = () => {
    campo()
    if (row.length !== 1 || row[0] !== '') {
      if (rows.length > limiteLinhas) falha()
      rows.push(row)
    }
    row = []
  }
  for (let i=0; i<s.length; i++) {
    const c = s[i]
    if (c === '\0') falha()
    if (estado === 'aspas') {
      if (c === '"') {
        if (s[i+1] === '"') { value += '"'; i++ }
        else estado = 'fechado'
      } else value += c
      continue
    }
    if (c === ';') { campo(); continue }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && s[i+1] === '\n') i++
      linha(); continue
    }
    if (estado === 'fechado') falha()
    // Aspa no meio de campo NÃO cotado é literal (ex.: medida 24").
    if (c === '"' && estado === 'inicio') estado = 'aspas'
    else { estado = 'texto'; value += c }
  }
  if (estado === 'aspas') falha()
  if (row.length || estado !== 'inicio') linha()
  return rows
}

async function baixado(fetcher, url, sinal, csv=false) {
  const limite = csv ? 6 * 1024 * 1024 : 256 * 1024
  const signal = AbortSignal.any([sinal,AbortSignal.timeout(csv ? 26_000 : 8_000)])
  signal.throwIfAborted()
  const r = await fetcher(url,{headers:{Accept:csv?'text/csv, application/octet-stream':'application/json'},
    redirect:'error',signal})
  if (r.status !== 200 || !r.body || Number(r.headers.get('content-length')) > limite) falha()
  const reader=r.body.getReader(), chunks=[]
  let bytes=0
  for (;;) {
    const {done,value}=await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes>limite) { await reader.cancel(); falha() }
    chunks.push(value)
  }
  signal.throwIfAborted()
  const text = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))
  return csv ? text : JSON.parse(text)
}

function planoValido(x, cnpj, ano) {
  return x && x.cnpj === cnpj && x.anoPca === ano && Number.isSafeInteger(x.sequencialPca) &&
    x.sequencialPca > 0 && x.sequencialPca <= 999_999_999_999 &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(x.codigoUnidade ?? '') &&
    typeof x.razaoSocial === 'string' && x.razaoSocial.trim() && x.razaoSocial.length <= 255 &&
    Number.isSafeInteger(x.quantidade) && x.quantidade >= 0 && x.quantidade <= limiteLinhas &&
    new RegExp('^'+cnpj+'-0-0{0,11}'+x.sequencialPca+'/'+ano+'$').test(x.numeroControlePNCP ?? '')
}
export async function consultarCsvPca(cnpj,ano,{fetcher=fetch,sinal=AbortSignal.timeout(46_000)}={}) {
  if (!/^\d{14}$/.test(cnpj) || !Number.isInteger(ano) || ano<2022 || ano>2099) falha()
  const base = `${prefixo}/${cnpj}/pca/${ano}`
  const unidades = await baixado(fetcher,base+'/consolidado/unidades?pagina=1&tamanhoPagina=50',sinal)
  if (!Array.isArray(unidades) || !unidades.length || unidades.length>limitePlanos ||
      unidades.some(u=>!planoValido(u,cnpj,ano) || !['F','E','M','D'].includes(u.esfera)) ||
      new Set(unidades.map(u=>u.codigoUnidade)).size!==unidades.length ||
      new Set(unidades.map(u=>u.sequencialPca)).size!==unidades.length) falha()
  const esperado = unidades.reduce((n,u)=>n+u.quantidade,0)
  if (!esperado || esperado>limiteLinhas) falha()
  const rows = lerCsvPca(await baixado(fetcher,base+'/csv',sinal,true)), head=rows.shift()
  if (!head || new Set(head).size!==head.length || !campos.every(x=>head.includes(x)) || rows.length!==esperado) falha()
  const indices=Object.fromEntries(campos.map(x=>[x,head.indexOf(x)]))
  const porUnidade=new Map(unidades.map(u=>[u.codigoUnidade,{u,n:0}]))
  const drafts=[], ids=new Set()
  for (const row of rows) {
    if (row.length!==head.length) falha()
    const c=x=>row[indices[x]].trim()
    const entry=porUnidade.get(c('UASG')), numero=c('Id do item no PCA')
    if (!entry || !/^[1-9]\d{0,11}$/.test(numero)) falha()
    const id=`${cnpj}/${ano}/${entry.u.sequencialPca}/${numero}`
    if (ids.has(id)) falha()
    ids.add(id); entry.n++
    const pdm=c('Nome do PDM do Item'), grupo=c('Nome da Futura Contratação')
    const propria=c('Descrição do Item') || pdm, descricao=propria||grupo
    if (!descricao || descricao.length>2048) falha()
    drafts.push({id, codigoUnidade:entry.u.codigoUnidade, descricao, ...(!propria ? {descricaoDoGrupo:true} : {}),
      pdmDescricao:pdm, grupo, codigoItem:c('Código do Item'), categoria:c('Categoria do Item'),
      codigoClasse:c('Código da Classificação Superior (Classe/Grupo)'), classificacao:c('Nome da Classificação Superior (Classe/Grupo)'),
      medida:c('Unidade de Fornecimento'), quantidade:num(c('Quantidade Estimada')),
      valorEstimado:num(c('Valor Total Estimado (R$)')), dataDesejada:data(c('Data Desejada'))})
  }
  if ([...porUnidade.values()].some(({u,n})=>u.quantidade!==n)) falha()
  const verificados=new Map()
  for (let i=0;i<unidades.length;i+=2) {
    await Promise.all(unidades.slice(i,i+2).map(async u=>{
      const m=await baixado(fetcher,base+'/'+u.sequencialPca+'/consolidado',sinal)
      if (!planoValido(m,cnpj,ano) || m.sequencialPca!==u.sequencialPca || m.quantidade!==u.quantidade ||
          m.codigoUnidade!==u.codigoUnidade || m.numeroControlePNCP!==u.numeroControlePNCP ||
          m.razaoSocial!==u.razaoSocial || !UFS_PCA.has(m.uf)) falha()
      verificados.set(u.codigoUnidade,{plano:{id:`${cnpj}/${ano}/${u.sequencialPca}`, uf:m.uf, esfera:u.esfera, orgao:u.razaoSocial},
        unidade:typeof m.nomeUnidade==='string'?m.nomeUnidade.slice(0,255):null})
    }))
  }
  sinal.throwIfAborted()
  return {cnpj,estado:'consultado',planosVerificados:[...verificados.values()].map(x=>x.plano),
    itens:drafts.map(({codigoUnidade,...item})=>{
      const {plano:{uf,esfera,orgao},unidade}=verificados.get(codigoUnidade)
      return {...item,uf,esfera,orgao,unidade}
    })}
}
