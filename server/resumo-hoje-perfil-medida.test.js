import assert from 'node:assert/strict'
import { test,vi } from 'vitest'
import { medirExecucaoPerfil } from './resumo-hoje-perfil-medida.js'

const prazo = (ler, ms) => {
 let timer
 return Promise.race([Promise.resolve().then(ler), new Promise((_,rej)=>{
  timer=setTimeout(()=>rej(Object.assign(new Error('not for log'),{name:'TimeoutError'})),ms)
 })]).finally(()=>clearTimeout(timer))
}

test('sucesso rotineiro não gera log; amostra preserva resultado e só inclui medidas', async()=>{
 const logs=[]
 const dados={ linhas:[{n:2,org:'SUPER-PRIVATE-ORG'}],busca:'CONFIDENTIAL-TERM',http:200,linhasLidas:13 }
 const registrar=e=>logs.push(e)
 assert.equal(await medirExecucaoPerfil(async()=>dados,prazo,100,{registrar,aleatorio:()=>0.9}),dados)
 assert.deepEqual(logs,[])
 let t=20
 assert.equal(await medirExecucaoPerfil(async()=>{ t+=7; return dados },prazo,100,{agora:()=>t,registrar,aleatorio:()=>0}),dados)
 assert.deepEqual(logs,[{estado:'amostra',orcamentoMs:100,duracaoMs:7,linhasLidas:13,http:200}])
})

test('preserva timeout, sem dados sensíveis; registra se pipeline ignorar abort e responder depois',async()=>{
 const logs=[]
 let responder
 const ler=()=>new Promise(resolve=>{responder=resolve})
 await assert.rejects(medirExecucaoPerfil(ler,prazo,8,{registrar:e=>logs.push(e),aleatorio:()=>0.9}),{name:'TimeoutError'})
 assert.equal(logs.length,1);assert.equal(logs[0].estado,'prazo');assert.equal(logs[0].orcamentoMs,8)
 responder({linhas:[{n:2}],busca:'CONFIDENTIAL-TERM',http:200,linhasLidas:14})
 await new Promise(setImmediate)
 assert.equal(logs.length,2);assert.equal(logs[1].estado,'resposta_tardia');assert.equal(logs[1].linhasLidas,14)
 assert.equal(JSON.stringify(logs).includes('CONFIDENTIAL-TERM'),false)
})

test('abort do cliente permanece erro; metadados originados de payload não são confiáveis',async()=>{
 const logs=[], registrar=e=>logs.push(e)
 const falha=Object.assign(new Error('CONFIDENTIAL-TERM'),{name:'AbortError',org:'PRIVATE-ID'})
 await assert.rejects(medirExecucaoPerfil(async()=>{throw falha},prazo,100,{registrar}),error=>error===falha)
 const resultado={http:'PRIVATE-ID',linhasLidas:'CONFIDENTIAL-TERM'}
 assert.equal(await medirExecucaoPerfil(async()=>resultado,prazo,100,{registrar,aleatorio:()=>0}),resultado)
 assert.deepEqual(logs.map(x=>Object.keys(x)),[['estado','orcamentoMs','duracaoMs'],['estado','orcamentoMs','duracaoMs']])
})

import { clienteTurso,perfilHoje } from './turso.js'

test('a leitura real do perfil usa uma só viagem, SELECT, sinal de prazo e sem telemetria no retorno',async()=>{
 const log=vi.spyOn(console,'info').mockImplementation(()=>{})
 const sorteio=vi.spyOn(Math,'random').mockReturnValue(0)
 let chamadas=0
 const fetcher=async (_url, req)=>{
  chamadas++
  assert.equal(req.signal.aborted,false)
  const comandos=JSON.parse(req.body).requests
  assert.equal(comandos.length,2)
  assert.match(comandos[0].stmt.sql,/^select count\(/i)
  assert.equal(comandos[1].type,'close')
  return Response.json({results:[
   {type:'ok',response:{type:'execute',result:{cols:[{name:'n'}],rows:[[{type:'integer',value:'2'}]],rows_read:37}}},
   {type:'ok',response:{type:'close'}},
  ]})
 }
 try {
  const turso=clienteTurso({TURSO_DATABASE_URL:'libsql://perfil-fixture.invalid',TURSO_AUTH_TOKEN:'synthetic'},fetcher)
  const perfil=await perfilHoje(turso,'CONFIDENTIAL-TERM',new Date('2026-12-21T16:00:00Z'),[6],{ms:1000})
  assert.equal(chamadas,1)
  assert.deepEqual(perfil,{data:'2026-12-21',compativeis:2,limitado:false})
  assert.equal(log.mock.calls.length,1)
  assert.equal(log.mock.calls[0][1].linhasLidas,37)
  assert.equal(log.mock.calls[0][1].http,200)
  assert.equal(JSON.stringify(log.mock.calls).includes('CONFIDENTIAL-TERM'),false)
 } finally { log.mockRestore(); sorteio.mockRestore() }
})
