import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coletarCandidataPca as coletar, artefatoPcaConfirmado } from './coletar-candidata-pca.mjs'

const cnpj = '42498733000148', ano = 2027
const p = { id:`${cnpj}/${ano}/1`, orgao:'PREFEITURA', uf:'RJ', esfera:'M' }
const row = { ...p, id:p.id + '/1', descricao:'ORIGINAL', dataDesejada:'2027-01-01', valorEstimado:5 }
const indice = Buffer.from(JSON.stringify({ versao:1, fonte:'PNCP/PCA', escopo:'parcial',
  dataColeta:'2026-12-09', planos:[p], itens:[row] }))
const agora = new Date('2026-12-10T15:00:00Z')
const unidade = (seq) => ({ cnpj, anoPca:ano, sequencialPca:seq, codigoUnidade:'1',
  razaoSocial:p.orgao, esfera:p.esfera, nomeUnidade:'unidade' })
const item = (n,seq = 1) => ({ ...unidade(seq), numeroItem:n, descricao:'NOVO', valorTotal:7 })

test('adds checked item, keeps the original row, and deduplicates targets', async () => {
  const requests = []
  const fetcher = async (href, init) => {
    const url = new URL(href)
    assert.equal(url.origin,'https://pncp.gov.br')
    assert.equal(init.redirect,'error')
    assert.ok(init.signal)
    requests.push(url.pathname)
    if (url.pathname.endsWith('/unidades')) return Response.json([unidade(1)])
    if (url.pathname.endsWith('/consolidado')) return Response.json({ ...unidade(1),uf:'RJ' })
    return Response.json([item(1),item(2)])
  }
  const result = await coletar(indice, { fetcher, agora, alvos:[{cnpj,ano},{cnpj,ano}] })
  const parsed = JSON.parse(result.indice)
  assert.equal(parsed.dataColeta,'2026-12-10')
  assert.equal(parsed.escopo,'parcial')
  assert.deepEqual(parsed.itens[0], row)
  assert.equal(parsed.itens[1].id,p.id + '/2')
  assert.equal(result.coleta.novosItens,1)
  assert.equal(requests.length,3)
})
test('accepts verified additions from a partial response, with request caps', async () => {
  const requests = []
  const fetcher = async href => {
    const url = new URL(href)
    requests.push(url.pathname)
    if (url.pathname.endsWith('/unidades')) return Response.json([unidade(1),unidade(2),unidade(3)])
    if (url.pathname.endsWith('/consolidado')) {
      const seq = Number(url.pathname.split('/').at(-2))
      return Response.json({ ...unidade(seq), uf:'RJ' })
    }
    if (url.pathname.endsWith('/2/itens')) return Response.json([item(4,2)])
    if (url.searchParams.get('pagina') === '2') return new Response(null,{ status:503 })
    return Response.json(Array.from({length:200},(_,i) => item(i+1)))
  }
  const result = await coletar(indice,{fetcher,agora})
  assert.equal(result.coleta.parciais,1)
  assert.equal(result.coleta.novosPlanos,1)
  assert.equal(result.coleta.novosItens,200)
  assert.deepEqual(artefatoPcaConfirmado(result),{indice:result.indice})
  assert.equal(requests.some(p => p.endsWith('/3/consolidado')), false)
  assert.equal(requests.length,7) // inclui a consulta de unidades da alternativa
  assert.deepEqual(JSON.parse(result.indice).itens[0], row)
})
test('wrong public metadata or unavailable source preserves exact bytes', async () => {
  const fetcher = async href => {
    if (href.includes('/unidades')) return Response.json([unidade(1)])
    if (href.endsWith('/consolidado')) return Response.json({ ...unidade(1),codigoUnidade:'2',uf:'RJ' })
    throw new Error('unexpected request')
  }
  const result = await coletar(indice,{fetcher,agora})
  assert.equal(result.indice, indice)
  assert.equal(result.coleta.indisponiveis,1)
  assert.equal(result.coleta.requisicoes,3) // fallback rejeita lista incompleta
})
test('invalid explicit target and cancellation make no request', async () => {
  let calls = 0
  const fetcher = () => { calls++; throw new Error('unexpected request') }
  await assert.rejects(coletar(indice,{fetcher,agora,alvos:[{cnpj:'https://host/',ano}]}), /Configure/)
  await assert.rejects(coletar(indice,{fetcher,agora,sinal:AbortSignal.abort()}), {name:'AbortError'})
  assert.equal(calls,0)
})

test('atualiza valor, descrição e data de item existente sem precisar de um ID novo', async () => {
  const fetcher = async href => {
    if (href.endsWith('/unidades')) return Response.json([unidade(1)])
    if (href.endsWith('/consolidado')) return Response.json({ ...unidade(1), uf:'RJ' })
    return Response.json([{ ...item(1), dataDesejada:'2027-02-10' }])
  }
  const result = await coletar(indice, { fetcher, agora })
  const parsed = JSON.parse(result.indice)
  assert.equal(parsed.itens.length, 1)
  assert.equal(parsed.itens[0].id, row.id)
  assert.equal(parsed.itens[0].valorEstimado, 7)
  assert.equal(parsed.itens[0].descricao, 'NOVO')
  assert.equal(parsed.itens[0].dataDesejada, '2027-02-10')
  assert.equal(result.coleta.novosItens, 0)
  assert.equal(result.coleta.itensAtualizados, 1)
  assert.deepEqual(artefatoPcaConfirmado(result), { indice:result.indice })
})

test('uma fonte de órgão indisponível não impede atualizar outro órgão da rodada automática', async () => {
  const outroCnpj='12345678000199'
  const outroPlano={...p,id:`${outroCnpj}/${ano}/1`}
  const outroItem={...row,id:outroPlano.id+'/1'}
  const base=JSON.parse(indice)
  base.planos.push(outroPlano);base.itens.push(outroItem)
  const fetcher=async href=>{
    if (!href.includes(outroCnpj)) return new Response(null,{status:503})
    const u={...unidade(1),cnpj:outroCnpj}
    if (href.endsWith('/unidades')) return Response.json([u])
    if (href.endsWith('/consolidado')) return Response.json({...u,uf:'RJ'})
    return Response.json([{...item(1),cnpj:outroCnpj,valorTotal:9,dataDesejada:'2027-03-01'}])
  }
  const r=await coletar(Buffer.from(JSON.stringify(base)),{fetcher,agora})
  assert.equal(r.coleta.tentados,2)
  assert.equal(r.coleta.consultados,1)
  assert.equal(r.coleta.indisponiveis,1)
  assert.equal(JSON.parse(r.indice).itens.find(i=>i.id===outroItem.id).valorEstimado,9)
  assert.deepEqual(artefatoPcaConfirmado(r),{indice:r.indice})
})

test('worker accepts only verified additions from a partial round, not empty or unconfirmed rounds', () => {
  assert.deepEqual(artefatoPcaConfirmado({indice,coleta:{consultados:1,parciais:0,novosItens:0}}),{indice})
  assert.deepEqual(artefatoPcaConfirmado({indice,coleta:{consultados:0,parciais:1,novosItens:1,limiteAtingido:true}}),{indice})
  for(const coleta of [{consultados:0,parciais:1,novosItens:0},{consultados:0,parciais:0,novosItens:0},{consultados:0,parciais:0,novosItens:1}])
    assert.throws(()=>artefatoPcaConfirmado({indice,coleta}),/não confirmou/)
})
test('production entry point keeps verified partial additions instead of masking them as source outage', async () => {
  const {produtorHttp}=await import('../server/mercado-carga-http.js')
  const env={VERCEL_ENV:'production',MERCADO_COLETA_TRANSPORTE:'f'.repeat(40)}
  const fonte = (novo) => async href => {
    const url=new URL(href)
    assert.equal(url.origin,'https://pncp.gov.br')
    if (url.pathname.endsWith('/unidades')) return Response.json([unidade(1),unidade(2),unidade(3)])
    if (url.pathname.endsWith('/consolidado')) {
      const seq=Number(url.pathname.split('/').at(-2))
      return Response.json({...unidade(seq),uf:'RJ'})
    }
    if(url.pathname.endsWith('/1/itens')) return Response.json(novo ? [item(1),item(2)] : [item(1)])
    return new Response(null,{status:503})
  }
  const adicionar=await produtorHttp(env,fonte(true))('pca',{indice})
  assert.equal(JSON.parse(adicionar.indice).itens.length,2)
  await assert.rejects(produtorHttp(env,fonte(false))('pca',{indice}),/não confirmou/)
  assert.equal(JSON.parse(indice).itens.length,1)
})
