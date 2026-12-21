import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createContext,SourceTextModule,SyntheticModule} from 'node:vm'
const fonte=readFileSync(new URL('../server/push.js',import.meta.url),'utf8')
const imports=new Map()
for(const [,nomes,spec] of fonte.matchAll(/^import (.*?) from ['"]([^'"]+)['"]/gm)){
 const set=imports.get(spec)||new Set()
 if(!nomes.trim().startsWith('{'))set.add('default')
 for(const n of (nomes.match(/\{([^}]+)\}/)?.[1]||'').split(',').map(x=>x.trim().split(/\s+/)[0]).filter(Boolean))set.add(n)
 imports.set(spec,set)
}
test('Central fecha antes da autenticação no Preview, sem env ou desligada e não afeta ação velha',async()=>{
 for(const env of [{}, {VERCEL_ENV:'production',LF_CENTRAL_ATIVA:'0'},{VERCEL_ENV:'preview',LF_CENTRAL_ATIVA:'1'}]){
  let rede=0, configuracao=0
  const context=createContext({process:{env:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',...env}},fetch:()=>{throw Error('rede vedada')},console,AbortSignal,Response})
  const stubs=new Map([...imports].map(([p,nomes])=>[p,new SyntheticModule([...nomes],function(){
   for(const k of nomes)this.setExport(k,k==='criarCredencialCentral'?()=>({obter:async()=>{configuracao++;return null}}):()=>undefined)
  },{context})]))
  const m=new SourceTextModule(fonte,{context});await m.link(id=>stubs.get(id));await m.evaluate()
  const handler=m.namespace.criarHandler({fetcher:async()=>{rede++;throw Error('rede inesperada')}})
  for(const acao of ['whatsapp-central-piloto','central-chat','central_credencial_gratuita','wpp_central_canal']){
   const res={setHeader(){},status(n){this.codigo=n;return this},json(x){return x}}
   await handler({method:'POST',headers:{},body:{acao}},res)
   assert.equal(res.codigo,acao==='whatsapp-central-piloto'?404:409)
  }
  assert.equal(rede,0)
  assert.equal(configuracao,0)
 }
})

test('ações comerciais seguem o fluxo existente, inclusive no Preview e com opt-in',async()=>{
 for (const versao of ['production','preview']) {
   const chamadas=[]
   const context=createContext({process:{env:{VERCEL_ENV:versao,LF_CENTRAL_ATIVA:'1',SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture'}},fetch:()=>{throw Error('rede vedada')},console,AbortSignal,Response})
   const legados=new Set(['eventoConsultora','administrarConsultora','executarWhatsappMaster','processarWhatsapp','atualizarEnderecoEvolution'])
   const stubs=new Map([...imports].map(([p,nomes])=>[p,new SyntheticModule([...nomes],function(){
     for(const k of nomes)this.setExport(k,legados.has(k)?async()=>{chamadas.push(k);return {status:200,json:{legado:k}}}:()=>undefined)
   },{context})]))
   const m=new SourceTextModule(fonte,{context,importModuleDynamically(){throw Error('módulo central não pode carregar no legado')}})
   await m.link(id=>stubs.get(id));await m.evaluate()
   const handler=m.namespace.criarHandler({fetcher:async (url)=>{
     assert.ok(url.startsWith('https://fixture.invalid/'))
     if(url.endsWith('/auth/v1/user')) return Response.json({id:'fixture'})
     if(url.endsWith('/is_platform_admin')) return Response.json(true)
     throw Error('chamada imprevista '+url)
   }})
   for(const [acao,alvo] of [['whatsapp-consultora','eventoConsultora'],['wpp_consultora','administrarConsultora'],['wpp_status','executarWhatsappMaster']]){
     const res={setHeader(){},status(n){this.codigo=n;return this},json(x){return x}}
     const out=await handler({method:'POST',headers:{authorization:'Bearer fixture'},body:{acao}},res)
     assert.equal(res.codigo,200)
     assert.equal(out.legado,alvo)
   }
   assert.deepEqual(chamadas,['eventoConsultora','administrarConsultora','executarWhatsappMaster'])
 }
})
