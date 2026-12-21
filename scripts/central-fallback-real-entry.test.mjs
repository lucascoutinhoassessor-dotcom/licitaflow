// Executar com node --experimental-vm-modules --test scripts/central-fallback-real-entry.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm'

const root=new URL('../',import.meta.url)
const grupo='120363000000000001@g.us', grupoDesconhecido='120363000000000009@g.us'
const org='00000000-0000-4000-8000-000000000001'
const autor='5521000000002', outro='5521000000003', dono='5521000000001'
const chaveLegado='1'.repeat(64),chavePiloto='2'.repeat(64),hash=s=>createHash('sha256').update(s).digest('hex')
const envelope={tipo:'pergunta',grupo,evento:'turno_0001',instancia:'licitaforce',autor,pergunta:'falar com atendente'}
const fontes=new Map(['push.js','centralPush.mjs','centralGrupoPiloto.mjs','centralPonte.mjs'].map(f=>[f,readFileSync(new URL('server/'+f,root),'utf8')]))
fontes.set('consultora.js',readFileSync(new URL('server/consultora.js',root),'utf8'))
const virtuais=new Map()
for(const fonte of fontes.values())for(const linha of fonte.matchAll(/^import (.*?) from ['"]([^'"]+)['"]/gm)){
 const [,tokens,spec]=linha
 if(spec.startsWith('node:')||fontes.has(spec.slice(2)))continue
 const nomes=virtuais.get(spec)||new Set()
 if(!tokens.trim().startsWith('{'))nomes.add('default')
 for(const n of (tokens.match(/\{([^}]+)\}/)?.[1]||'').split(',').map(x=>x.trim().split(/\s+/)[0]).filter(Boolean))nomes.add(n)
 virtuais.set(spec,nomes)
}
async function simular({ativa='1',whatsapp=ativa,rotavalida=true,revogada=false,envPiloto=grupo}={}){
 const registrar=[],acesso={grupo,org_id:org,instancia:'licitaforce',numeros:[autor,dono],dono}
 const ambiente={SUPABASE_URL:'https://teste.invalid',SUPABASE_ANON_KEY:'anon_fixture',SUPABASE_SERVICE_ROLE_KEY:'svc_fixture',
  VERCEL_ENV:'production',LF_CENTRAL_ATIVA:ativa,LF_CENTRAL_WHATSAPP_ATIVO:whatsapp,LF_CENTRAL_GRUPO_PILOTO:envPiloto,LF_CENTRAL_FREE_PILOT_ORG:org,LF_CENTRAL_PILOT_TOKEN_SHA256:hash(chavePiloto)}
 const contexto=createContext({process:{env:ambiente},Buffer,Date,Response,AbortSignal,URL,setTimeout,console,fetch:()=>{throw Error('rede proibida no teste')}})
 const porNome=new Map([...fontes].map(([nome,fonte])=>[nome,new SourceTextModule(fonte,{context:contexto,identifier:nome,async importModuleDynamically(spec){
  const modulo=resolver(spec);if (!modulo) throw Error("módulo ausente"); if(modulo.status==="unlinked") await modulo.link(resolver);if(modulo.status==="linked") await modulo.evaluate();return modulo
 }})]))
 const stub=(m)=>m==='criarCredencialCentral'?()=>({obter:async()=>null}):
  m==='criarMotorCentral'?()=>async()=>{registrar.push('motor');return null}:()=>undefined
 const fake=(values,nomes=Object.keys(values))=>new SyntheticModule(nomes,function(){
  for(const n of nomes)this.setExport(n,values[n]||stub(n))
 },{context:contexto})
 porNome.set('node:crypto',fake({createHash,createHmac,randomBytes,timingSafeEqual}))
 for(const [n,all] of virtuais)porNome.set(n,fake({},[...all]))
 const resolver=spec=>porNome.get(spec.startsWith('./')&&fontes.has(spec.slice(2))?spec.slice(2):spec)
 const push=porNome.get('push.js')
 await push.link(resolver)
 await push.evaluate()
 const fetcher=async (url,options)=>{
  assert.equal(new URL(url).origin,'https://teste.invalid')
  const p=new URL(url).pathname
  const body=JSON.parse(options.body??'{}')
  const a=p.split('/').at(-1);registrar.push(a)
  if(a==='consultora_ponte')return Response.json([{assinatura:hash(chaveLegado)}])
  if(a==='consultora_acesso')return Response.json(body.p_grupo===grupo?acesso:null)
  if(a==='consultora_reservar')return Response.json(true)
  if(a==='central_rota')return Response.json(!rotavalida?{central:false}:revogada?{bloqueado:true}:{central:true,sal:'teste',canal:org,empresa:org,usuario:org,nome:'teste'})
  if(a==='consultora_historico'||a==='consultora_grupos')return Response.json(null)
  throw new Error('rota simulada inesperada: '+a)
 }
 const handler=push.namespace.criarHandler({fetcher})
 return {registrar,executar:async (acao,dados={},token=acao==='whatsapp-consultora'?chaveLegado:chavePiloto)=>{
  const resposta={setHeader(){},status(n){this.codigo=n;return this},json(j){this.jsonBody=j;return this}}
  await handler({method:'POST',headers:{[acao==='whatsapp-consultora'?'x-consultora':'x-central-pilot']:token},
   body:{...envelope,...(acao==='whatsapp-central-piloto'?{protocolo_grupo:'central-piloto-v1'}:{}),...dados,acao}},resposta)
  return {status:resposta.codigo,body:JSON.parse(JSON.stringify(resposta.jsonBody))}
 }}
}
test('piloto desligado não atinge o banco e a ação antiga continua respondendo sem participantes',async()=>{
 const s=await simular({ativa:'0'});assert.equal((await s.executar('whatsapp-central-piloto')).status,404);assert.deepEqual(s.registrar,[])
 const r=await s.executar('whatsapp-consultora')
 assert.equal(r.status,200);assert.match(r.body.texto,/pedido de atendimento/)
 assert.deepEqual(s.registrar,['consultora_ponte','consultora_acesso','consultora_reservar','consultora_acesso','consultora_historico','consultora_grupos'])
})
test('habilitar a Central deixa o piloto fechado até sua liberação própria',async()=>{
 const s=await simular({whatsapp:'0'})
 assert.equal((await s.executar('whatsapp-central-piloto')).status,404)
 assert.deepEqual(s.registrar,[])
})
test('grupo desconhecido no piloto é bloqueado antes do banco; legado desconhecido continua ignorando',async()=>{
 const s=await simular()
 const r=await s.executar('whatsapp-central-piloto',{grupo:grupoDesconhecido});assert.equal(r.status,404);assert.deepEqual(s.registrar,[])
 const l=await s.executar('whatsapp-consultora',{grupo:grupoDesconhecido});assert.deepEqual(l,{status:200,body:{ignorar:true}})
 assert.deepEqual(s.registrar,['consultora_ponte','consultora_acesso'])
})
test('grupo autorizado, participante inválido ou revogado não dispara motor nem reenfileira no legado',async()=>{
 for(const [opts,part] of [[{},[autor,dono,outro]],[{},undefined],[{revogada:true},[autor,dono]],[{rotavalida:false},[autor,dono]]]){
  const s=await simular(opts)
  const r=await s.executar('whatsapp-central-piloto',{presentes:part})
  assert.ok([200,404].includes(r.status));assert.equal(r.body.ignorar,true)
  assert.deepEqual(s.registrar,['consultora_acesso','central_rota'])
 }
})
