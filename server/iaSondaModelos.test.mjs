import {test} from 'vitest'
import assert from 'node:assert/strict'
import {sondarGeminiDeveloper} from './iaSondaModelos.js'
import {atenderIAPlataforma} from './iaPlataforma.js'
import {cifrar} from './iaCliente.js'

const chave='x'.repeat(40)
const segredo='somente-fixture'
const modelo='gemini-3.6-flash'
const item=(nome, supportedGenerationMethods=['generateContent'])=>({ name:'models/'+nome, supportedGenerationMethods })
const resp=(corpo,status=200)=>Response.json(corpo,{status})
const proibido=async()=>{throw Error('unexpected call')}
const sonda=(fetcher,k=chave)=>sondarGeminiDeveloper({chave:k,modelo,fetcher})
const validaGet=(alvo,op)=>{
 const u=new URL(alvo)
 assert.equal(u.origin,'https://generativelanguage.googleapis.com')
 assert.equal(u.pathname,'/v1beta/models')
 assert.equal(u.searchParams.has('key'),false)
 assert.equal(op.method,'GET')
 assert.equal(op.body,undefined)
 assert.equal(op.redirect,'error')
 assert.equal(op.headers['x-goog-api-key'],chave)
}
test('GET oficial paginado: retorna IDs reais, sem dados de chave, billing ou geração',async()=>{
 let n=0
 const r=await sonda(async (url,op)=>{
  validaGet(url,op)
  const u=new URL(url)
  n++
  assert.equal(u.searchParams.get('pageToken'),n===1?null:'cursorAbC')
  return n===1?resp({ models:[item(modelo),item('embedding-01',['embedContent'])],nextPageToken:'cursorAbC'}):
    resp({models:[item(modelo),item('gemini-2.5-flash')]})
 })
 assert.equal(n,2)
 assert.deepEqual(r, {
   estado:'catalogo_confirmado',provedor:'google',somenteMetadados:true,verticeVerificado:false,
   geracaoVerificada:false,gratuidadeVerificada:false,modelos:['gemini-2.5-flash',modelo],origem:'gemini_developer',
   http:200,catalogoCompleto:true,modeloConfiguradoEncontrado:true,
 })
 assert.ok(!JSON.stringify(r).includes(chave))
})

test('erros HTTP nunca retornam catálogo nem trazem mensagens do provedor',async()=>{
 for (const [http,estado] of [[401,'recusado'],[403,'recusado'],[429,'limite_provedor'],[503,'provedor_indisponivel'],[404,'http_inesperado'],[302,'http_inesperado']]){
  let n=0
  const r=await sonda(async(url,op)=>{n++;validaGet(url,op);return resp({error:{message:'segredo fixture '+chave}},http)})
  assert.equal(n,1)
  assert.deepEqual([r.estado,r.http,r.modelos],[estado,http,[]])
  assert.ok(!JSON.stringify(r).includes(chave))
 }
})

test('queda de transporte não tenta Vertex; configuração indicada Vertex não abre conexão',async()=>{
 let n=0
 const r=await sonda(async(url,op)=>{n++;validaGet(url,op);throw Error('segredo fixture '+chave)})
 assert.equal(n,1)
 assert.equal(r.estado,'transporte_indisponivel')
 let chamadas=0
 const v=await sonda(async()=>{chamadas++;throw Error('never')},chave+'|projeto-fixture|global')
 assert.equal(chamadas,0)
 assert.equal(v.estado,'vertex_nao_verificado')
 assert.equal(v.verticeVerificado,false)
 assert.equal((await sonda(proibido,'')).estado,'credencial_indisponivel')
})

test('corpo falso, JSON malformado ou demasiado grande não confirma catálogo',async()=>{
 const casos=[
  new Response('{"models":[]}',{headers:{'content-type':'text/html'}}),
  new Response('{"models"',{headers:{'content-type':'application/json'}}),
  resp({ models:[{name:'models/gemini-2.5'}] }),
  resp({ modelos:[] }),
  resp({ models:[], texto:'x'.repeat(257*1024) }),
 ]
 for (const res of casos) assert.equal((await sonda(async()=>res)).estado,'resposta_invalida')
})

test('só catálogo completo vale: próximo cursor repetido/saturado não entrega resultados parciais',async()=>{
 let n=0
 const repetir=await sonda(async()=>{n++;return resp({models:[item(modelo)],nextPageToken:'repete'})})
 assert.equal(n,2)
 assert.equal(repetir.estado,'catalogo_incompleto')
 assert.deepEqual(repetir.modelos,[])
 n=0
 const longo=await sonda(async()=>resp({models:[item(modelo)],nextPageToken:'cursor'+ ++n}))
 assert.equal(n,6)
 assert.equal(longo.estado,'catalogo_incompleto')
 assert.deepEqual(longo.modelos,[])
 n=0
 const falhou=await sonda(async()=>++n===1?resp({models:[item(modelo)],nextPageToken:'next'}):resp({},503))
 assert.equal(n,2)
 assert.equal(falhou.estado,'provedor_indisponivel')
 assert.deepEqual(falhou.modelos,[])
})

test('lista vazia ou modelo configurado ausente são diferentes de prova de uso',async()=>{
 let r=await sonda(async()=>resp({models:[]}))
 assert.equal(r.estado,'sem_modelos_de_geracao')
 assert.equal(r.catalogoCompleto,true)
 r=await sonda(async()=>resp({models:[item('gemini-2.5-flash')]}))
 assert.equal(r.estado,'catalogo_confirmado')
 assert.equal(r.modeloConfiguradoEncontrado,false)
 assert.equal(r.geracaoVerificada,false)
 assert.equal(r.gratuidadeVerificada,false)
})

function coletorRes(){
 return { status(n){this.codigo=n;return this}, json(x){this.dados=x;return this}, setHeader(k,v){this.headers={k,v}} }
}
const pedido = (destino='agentes', extras={})=>({method:'POST',query:{destino},body:{provedor:'google',acao:'sondar-disponibilidade',...extras}})
const adm=async(c,o)=>{assert.equal(c,'rpc/is_platform_admin');assert.equal(o.metodo,'POST');return resp(true)}
const dados=()=>({ modelo,cifrada:cifrar(chave,segredo) })

test('rota: default desligado e usuário sem permissão não leem banco nem provedor',async()=>{
 const envAnterior=process.env.IA_SONDA_MODELOS_MASTER
 delete process.env.IA_SONDA_MODELOS_MASTER
 const r=coletorRes()
 try{
   await atenderIAPlataforma({req:pedido(),res:r,banco:proibido,fetcher:proibido,comoUsuario:adm,segredo})
 }finally{if(envAnterior!==undefined)process.env.IA_SONDA_MODELOS_MASTER=envAnterior}
 assert.equal(r.codigo,404)
 const r2=coletorRes()
 await atenderIAPlataforma({req:pedido(),res:r2,banco:proibido,fetcher:proibido,comoUsuario:async()=>resp(false),segredo,sondaAtiva:true})
 assert.equal(r2.codigo,403)
 const r3=coletorRes()
 await atenderIAPlataforma({req:pedido(),res:r3,banco:proibido,fetcher:proibido,comoUsuario:adm,segredo,sondaAtiva:true,excedeuLimite:()=>true})
 assert.equal(r3.codigo,429)
})
test('rota: não aceita digitar chave, escolher destino implícito nem URL alternativa',async()=>{
 for(const req of [pedido('agentes',{chave:'nova'}),pedido('agentes',{base:'outra'}),pedido('desconhecido'),pedido('agentes',{provedor:'fila'})]){
  const r=coletorRes()
  await atenderIAPlataforma({req,res:r,banco:proibido,fetcher:proibido,comoUsuario:adm,segredo,sondaAtiva:true})
  assert.equal(r.codigo,400)
 }
})
test('rota: atinge apenas conexão ativa do destino solicitado e usa o segredo existente sem gravar',async()=>{
 for(const [destino,tabela] of [['agentes','ia_chaves_agentes'],['assistente','ia_chaves_plataforma']]){
  const r=coletorRes(), bancos=[]
  let n=0
  const banco=async(...args)=>{bancos.push(args);return resp([dados()])}
  await atenderIAPlataforma({req:pedido(destino),res:r,banco,comoUsuario:adm,segredo,sondaAtiva:true,
   fetcher:async(url,op)=>{validaGet(url,op);n++;return resp({models:[item(modelo)]})}})
  assert.deepEqual(bancos,[[tabela+'?provedor=eq.google&ativa=is.true&select=modelo,cifrada&limit=1']])
  assert.equal(n,1)
  assert.equal(r.codigo,200)
  assert.deepEqual(r.headers,{k:'Cache-Control',v:'no-store'})
  assert.equal(r.dados.estado,'catalogo_confirmado')
  assert.ok(!JSON.stringify(r.dados).includes(chave))
 }
})
test('rota: conexão ausente/segredo inválido não fazem rede no provedor',async()=>{
 for(const [db,estado] of [[[],'sem_conexao_ativa'],[[{modelo,cifrada:'ilegivel-fixture'}],'credencial_indisponivel']]){
  let chamadas=0
  const r=coletorRes()
  await atenderIAPlataforma({req:pedido(),res:r,banco:async()=>resp(db),fetcher:async()=>{chamadas++;return resp({models:[]})},comoUsuario:adm,segredo,sondaAtiva:true})
  assert.equal(chamadas,0)
  assert.equal(r.dados.estado,estado)
 }
})
