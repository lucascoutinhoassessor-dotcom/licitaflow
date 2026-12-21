// Harness local: serve a rota React real de Planilhas e um adaptador HTTP de teste.
import { createServer as http } from 'node:http'
import { createServer as viteDev } from 'vite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
const db=new PGlite()
const ids={o:'00000000-0000-0000-0000-000000000001',a:'00000000-0000-0000-0000-00000000000a',b:'00000000-0000-0000-0000-00000000000b',
 owner:'00000000-0000-0000-0000-000000000014',member:'00000000-0000-0000-0000-000000000016'}
const {o,a,b,owner,member}=ids
const migration=readFileSync(resolve('docs/engenharia/candidato-persistencia.sql'),'utf8')
const helper=(file,start,end)=>start+readFileSync(resolve('supabase/migrations',file),'utf8').split(start)[1].split(end)[0]
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable set search_path='' as $$
   select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
  $$;
  create table public.organizations(id uuid primary key, plano text not null, suspensa boolean not null default false);
  create table public.empresas(id uuid primary key, org_id uuid not null references public.organizations(id), ativa boolean not null default true,
    razao_social text not null, cnpj text not null);
  create table public.memberships (org_id uuid references public.organizations(id), user_id uuid references auth.users(id), papel text, primary key(org_id,user_id));
  create table public.plataforma_modulos(id text primary key, estado text, orgs_teste uuid[] not null default '{}', planos text[] not null default '{}');
  create function public.teste_encerrado(uuid) returns boolean language sql stable set search_path='' as $$ select false $$;
`)
await db.exec(helper('20261125000001_checkout_acesso.sql','create or replace function public.is_member','-- Retorna'))
await db.exec(helper('20261113000001_tenancy.sql','create or replace function public.can_write','-- ===='))
await db.exec(helper('20261204220000_funcionalidades_planos.sql','create or replace function public.modulo_liberado','create or replace function public.modulos_da_org'))
await db.query("insert into public.organizations values($1,'normal')",[o])
await db.query("insert into auth.users values($1),($2)",[owner,member])
await db.query("insert into public.memberships values($1,$2,'owner'),($1,$3,'membro')",[o,owner,member])
await db.query("insert into public.empresas values($1,$3,true,'Alfa','12345678000199'),($2,$3,true,'Beta','12345678000299')",[a,b,o])
await db.exec("insert into public.plataforma_modulos values ('planilhas','liberado','{}','{}'),('recurso-planilhas-engenharia','liberado','{}','{}')")
await db.exec(migration)
const comSessao=(id,fn)=>db.transaction(async tx=>{
 await tx.exec('set local role authenticated')
 await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[id])
 return fn(tx)
})
await comSessao(owner,tx=>tx.query('select public.planilhas_engenharia_acesso($1,$2,$3,true)',[o,a,member]))
const respostas=new Map(),expires=Math.floor(Date.now()/1000)+5400
function sessao(n){
 const user={id:ids[n],email:n+'@teste.invalid',aud:'authenticated',role:'authenticated',created_at:'2026-01-01T00:00:00Z',app_metadata:{},user_metadata:{}}
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
 const token=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:user.id,iat:expires-5400,exp:expires})+'.fixture'
 respostas.set(token,user)
 return {access_token:token,refresh_token:'fixture:'+n,token_type:'bearer',expires_in:5400,expires_at:expires,user}
}
let totalRpc=0,semRpc=false
const cacheDir=mkdtempSync(join(tmpdir(),'lf-planilhas-qa-'))
const vite=await viteDev({configFile:false,envDir:false,cacheDir,optimizeDeps:{include:['fflate','pdf-lib']},server:{middlewareMode:true},appType:'custom',resolve:{alias:{'@':resolve('src')}},
 define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('http://127.0.0.1:59998'),
 'import.meta.env.VITE_SUPABASE_ANON_KEY':JSON.stringify('fixture-anon'),
 ...(process.env.PLANILHAS_QA_OFF==='1'?{}:{'import.meta.env.VITE_PLANILHAS_PERSISTENCIA':'"1"'})}})
const responder=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))}
const ler=async req=>{let s='';for await(const c of req){s+=c;if(s.length>256000)throw Error('body excessivo')};return s?JSON.parse(s):{}}
const html='<html lang="pt-BR"><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="/scripts/planilhas-persistencia-qa/rota.tsx"></script></body></html>'
const host=http(async(req,res)=>{
 const url=new URL(req.url,'http://localhost')
 if(url.pathname==='/app/planilhas'){res.writeHead(200,{'content-type':'text/html'});res.end(await vite.transformIndexHtml(url.pathname,html));return}
 if(url.pathname==='/__qa/estado'){responder(res,200,{totalRpc});return}
 if(url.pathname==='/__qa/sem-rpc'&&req.method==='POST'){semRpc=true;responder(res,200,true);return}
 if(!url.pathname.startsWith('/sb/'))return vite.middlewares(req,res,()=>{res.writeHead(404);res.end()})
 const user=respostas.get(String(req.headers.authorization??'').replace(/^Bearer /,''))
 try{
  const p=url.pathname
  if(p==='/sb/auth/v1/token'){
   const body=await ler(req),n=String(body.email||body.refresh_token||'').split('@')[0].replace(/^fixture:/,'')
   if(n!=='owner'&&n!=='member') {responder(res,400,{msg:'Usuário de fixture inválido'});return}
   responder(res,200,sessao(n));return
  }
  if(p==='/sb/auth/v1/logout'){responder(res,200,{});return}
  if(!user){responder(res,401,{message:'Sessão da fixture inválida',code:'PGRST301'});return}
  if(p==='/sb/auth/v1/user'){responder(res,200,user);return}
  if(p==='/sb/rest/v1/rpc/minhas_organizacoes'){
   const r=await db.query('select o.*,m.papel from organizations o join memberships m on m.org_id=o.id where m.user_id=$1',[user.id])
   responder(res,200,r.rows);return
  }
  if(p==='/sb/rest/v1/empresas'){
   const r=await db.query('select e.* from empresas e join memberships m on m.org_id=e.org_id and m.user_id=$1 where e.org_id=$2 order by razao_social',[user.id,url.searchParams.get('org_id')?.slice(3)])
   responder(res,200,r.rows);return
  }
  if(p==='/sb/rest/v1/rpc/modulos_da_org'){responder(res,200,{planilhas:'liberado','recurso-planilhas-engenharia':'liberado'});return}
  if(p==='/sb/rest/v1/processos'){responder(res,200,[]);return}
  if(p==='/sb/rest/v1/rpc/planilhas_engenharia_orcamentos'){
   totalRpc+=1
   if(semRpc){responder(res,404,{code:'PGRST202',message:'Função ausente na fixture'});return}
   const x=await ler(req)
   const r=await comSessao(user.id,tx=>tx.query('select public.planilhas_engenharia_orcamentos($1,$2,$3,$4,$5,$6,$7,$8) r',
    [x.p_acao,x.p_org,x.p_empresa,x.p_orcamento??null,x.p_revisao??null,x.p_operacao??null,x.p_dados?JSON.stringify(x.p_dados):null,x.p_restaurar??null]))
   responder(res,200,r.rows[0].r);return
  }
  responder(res,404,{message:'Endpoint não suportado na fixture'})
 }catch(e){responder(res,e.code==='42501'?403:400,{code:e.code,message:'Operação recusada na fixture'})}
})
host.listen(Number(process.env.PLANILHAS_QA_PORT||54130),'127.0.0.1',()=>console.log('FIXTURE PRONTA'))
process.on('SIGTERM',async()=>{host.closeAllConnections();host.close();await vite.close();await db.close();rmSync(cacheDir,{recursive:true,force:true});process.exit(0)})
