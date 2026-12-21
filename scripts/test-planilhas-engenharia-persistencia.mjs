import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
const db = new PGlite()
const migration = process.env.CANDIDATE_SQL ?? readFileSync(new URL('../docs/engenharia/candidato-persistencia.sql', import.meta.url), 'utf8')
const source = (name) => readFileSync(new URL('../supabase/migrations/'+name, import.meta.url),'utf8')
const path = (n) => String.raw`00000000-0000-0000-0000-${n.toString(16).padStart(12,'0')}`
const orgA=path(1), orgB=path(2), empA=path(10), empA2=path(11), empB=path(12)
const owner=path(20), adminB=path(21), member=path(22), reader=path(23), admin=path(24)
const query = async (sql,params=[]) => (await db.query(sql,params)).rows
const medir = async ()=>(await query(`select sum(pg_total_relation_size(c.oid)) bytes from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='licitaflow_planilhas' and c.relkind='r'`))[0].bytes
const grant = async(org,empresa,u,b) => query('select public.planilhas_engenharia_acesso($1,$2,$3,$4) as r',[org,empresa,u,b])
const rpc=async({a='listar',org=orgA,empresa=empA,id=null,rev=null,oper=null,dados=null,restaurar=null}={})=>(
  await query('select public.planilhas_engenharia_orcamentos($1,$2,$3,$4,$5,$6,$7,$8) as r',[a,org,empresa,id,rev,oper,dados&&JSON.stringify(dados),restaurar]))[0].r
const as=async (u,role='authenticated')=>{
 await db.exec('reset role')
 await query("select set_config('request.jwt.claim.sub',$1,false)",[u??''])
 await db.exec('set role '+role)
}
const denied = (fn,code) => assert.rejects(fn,e=>e.code===code)
const dados=(titulo,extras={})=>({formato:1,titulo,itens:[{id:1,descricao:'Serviço próprio'}],bdi:{modo:'sem'},...extras})
let passed=0
const ok = (msg)=>{++passed;console.log('PASS',msg)}
try {
 await db.exec(String.raw`
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable set search_path='' as $$
   select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
  $$;
  create table public.organizations(id uuid primary key, plano text not null, suspensa boolean not null default false, trial_ate date);
  create table public.empresas(id uuid primary key, org_id uuid not null references public.organizations(id), ativa boolean not null default true);
  create table public.memberships (org_id uuid references public.organizations(id), user_id uuid references auth.users(id), papel text, primary key(org_id,user_id));
  create table public.plataforma_modulos(id text primary key, estado text, orgs_teste uuid[] not null default '{}', planos text[] not null default '{}');
  create function public.teste_encerrado(p_org uuid) returns boolean language sql stable set search_path='' as $$
   select coalesce((select plano='trial' and trial_ate<current_date from public.organizations where id=p_org),false)
  $$;
 `)
 const slice=(file,start,end)=>source(file).split(start)[1]?.split(end)[0]
 for (const [file,start,end] of [
  ['20261125000001_checkout_acesso.sql','create or replace function public.is_member','-- Retorna'],
  ['20261113000001_tenancy.sql','create or replace function public.can_write','-- ===='],
  ['20261204220000_funcionalidades_planos.sql','create or replace function public.modulo_liberado','create or replace function public.modulos_da_org']
 ]) {
  const body=slice(file,start,end); assert.ok(body,file); await db.exec(start+body)
 }
 for(const id of [owner,adminB,member,reader,admin]) await query('insert into auth.users values($1)',[id])
 await query("insert into public.organizations values($1,'normal'),($2,'normal')",[orgA,orgB])
 await query('insert into public.empresas values($1,$4),($2,$4),($3,$5)',[empA,empA2,empB,orgA,orgB])
 for(const [org,u,papel] of [[orgA,owner,'owner'],[orgA,member,'membro'],[orgA,reader,'leitor'],[orgA,admin,'admin'],[orgB,adminB,'admin']]) await query('insert into public.memberships values($1,$2,$3)',[org,u,papel])
 await db.exec("insert into public.plataforma_modulos values ('planilhas','liberado','{}','{}'),('recurso-planilhas-engenharia','teste','{}',array['normal'])")
 await db.exec(migration)
 const vazio=await medir()
 await as(null,'anon'); await denied(()=>rpc(),'42501')
 await as(owner,'service_role'); await denied(()=>rpc(),'42501')
 await as(null); await denied(()=>rpc(),'42501')
 ok('roles anon/service e sessão inválida negados')
 await as(reader); await denied(()=>rpc(),'42501'); await denied(()=>grant(orgA,empA,member,true),'42501')
 await as(member); await denied(()=>rpc(),'42501'); await denied(()=>grant(orgA,empA,member,true),'42501')
 await as(adminB); await denied(()=>rpc(),'42501')
 ok('leitor, membro sem grant e admin de outra org negados')
 await as(admin)
 await denied(()=>grant(orgA,empB,member,true),'42501')
 await denied(()=>grant(orgA,empA,adminB,true),'42501')
 await denied(()=>grant(orgA,empA,reader,true),'42501')
 await grant(orgA,empA,member,true)
 await as(member); assert.deepEqual(await rpc(),[]); await denied(()=>rpc({empresa:empA2}),'42501')
 ok('grant somente de admin/owner, mesma empresa/org e papel membro')
 await denied(()=>query('select * from licitaflow_planilhas.versoes'),'42501')
 await denied(()=>query('delete from licitaflow_planilhas.orcamentos'),'42501')
 ok('tabelas não expostas ao authenticated')
 const a1={a:'salvar',rev:0,oper:path(100),dados:dados('Original')}
 const v1=await rpc(a1); assert.equal(v1.revisao,1)
 assert.deepEqual(await rpc(a1),{...v1,alterado:false})
 await denied(()=>rpc({...a1,dados:dados('Alterado por repetição')}),'23505')
 const v2=await rpc({a:'salvar',id:v1.id,rev:1,oper:path(101),dados:dados('Revisado')})
 assert.equal(v2.revisao,2)
 assert.equal((await rpc({a:'ler',id:v1.id,rev:1})).dados.titulo,'Original')
 assert.equal((await rpc({a:'ler',id:v1.id})).dados.titulo,'Revisado')
 const unchanged=await rpc({a:'salvar',id:v1.id,rev:2,oper:path(102),dados:dados('Revisado')})
 assert.equal(unchanged.revisao,2); assert.equal(unchanged.alterado,false)
 ok('criação idempotente; histórico imutável; mesma versão não duplica')
 const race=await Promise.allSettled([
  rpc({a:'salvar',id:v1.id,rev:2,oper:path(103),dados:dados('Revisão concorrente 1')}),
  rpc({a:'salvar',id:v1.id,rev:2,oper:path(104),dados:dados('Revisão concorrente 2')})
 ])
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
 assert.equal(race.find(x=>x.status==='rejected').reason.code,'40001')
 const vr=await rpc({a:'salvar',id:v1.id,rev:3,oper:path(105),restaurar:1})
 assert.equal(vr.revisao,4)
 assert.deepEqual((await rpc({a:'historico',id:v1.id})).map(v=>[v.revisao,v.restauradaDe]),[[4,1],[3,null],[2,null],[1,null]])
 ok('revisão otimista concorrente rejeita segunda edição; restauração cria outra versão')
 await as(owner)
 assert.deepEqual(await rpc({empresa:empA2}),[])
 assert.equal(await rpc({a:'ler',id:v1.id,empresa:empA2}),null)
 assert.deepEqual(await rpc({a:'historico',id:v1.id,empresa:empA2}),[])
 await denied(()=>rpc({a:'salvar',id:v1.id,empresa:empA2,rev:4,oper:path(180),restaurar:1}),'42501')
 await denied(()=>rpc({empresa:empB}),'42501')
 ok('ID da versão/orçamento não cruza empresa ou org, inclusive para owner')
 await grant(orgA,empA,member,false); await as(member); await denied(()=>rpc(),'42501')
 await db.exec('reset role')
 const testStatus=async(sql,undo)=>{await db.exec('reset role'); await db.exec(sql); await as(owner); await denied(()=>rpc(),'42501');await db.exec('reset role');await db.exec(undo)}
 const set=(where,value)=>"update public.organizations set "+value+" where id='"+where+"'"
 await testStatus(set(orgA,"suspensa=true"),set(orgA,"suspensa=false"))
 await testStatus(set(orgA,"plano='cancelado'"),set(orgA,"plano='normal'"))
 await testStatus(set(orgA,"plano='trial',trial_ate=current_date-1"),set(orgA,"plano='normal',trial_ate=null"))
 await testStatus("update public.empresas set ativa=false where id='"+empA+"'","update public.empresas set ativa=true where id='"+empA+"'")
 await testStatus("update public.plataforma_modulos set estado='em_breve' where id='planilhas'","update public.plataforma_modulos set estado='liberado' where id='planilhas'")
 await testStatus("update public.plataforma_modulos set planos='{}' where id='recurso-planilhas-engenharia'","update public.plataforma_modulos set planos=array['normal'] where id='recurso-planilhas-engenharia'")
 ok('revogação, suspensão, inatividade, trial vencido e feature/planos bloqueiam')
 await as(owner)
 await denied(()=>rpc({a:'salvar',rev:0,oper:path(180),dados:dados('Excessivo',{referencias:['x'.repeat(66000)]})}),'22023')
 await denied(()=>rpc({a:'salvar',rev:0,oper:path(181),dados:dados('Anexo não suportado',{logoBase64:'a'})}),'22023')
 await denied(()=>rpc({a:'salvar',rev:0,oper:path(182),dados:dados('Sem serviços',{itens:[]})}),'22023')
 for(let rev=4;rev<12;rev++) await rpc({a:'salvar',id:v1.id,rev,oper:path(200+rev),dados:dados('Revisão '+(rev+1))})
 await denied(()=>rpc({a:'salvar',id:v1.id,rev:12,oper:path(250),dados:dados('Acima da retenção')}),'54000')
 assert.equal((await rpc({a:'historico',id:v1.id})).length,12)
 assert.equal((await rpc({a:'ler',id:v1.id,rev:1})).dados.titulo,'Original')
 ok('payload inválido/64 KiB e retenção máxima sem purga')
 for(let i=1;i<=16;i++) await rpc({a:'salvar',rev:0,oper:path(300+i),dados:dados('Projeto capacidade '+i,{referencias:['x'.repeat(64000)]})})
 await denied(()=>rpc({a:'salvar',empresa:empA2,rev:0,oper:path(325),dados:dados('Mesma quota da organização',{referencias:['y'.repeat(64000)]})}),'54000')
 await as(adminB)
 assert.equal((await rpc({a:'salvar',org:orgB,empresa:empB,rev:0,oper:path(325),dados:dados('Quota de outra organização')})).revisao,1)
 await as(owner); assert.equal((await rpc()).length,17)
 ok('quota por organização, não por empresa; falha não remove dados')
 await as(adminB)
 const dadosVolume=n=>dados('Orçamento sintético '+n,{itens:Array.from({length:60},(_,i)=>({
  id:i+1,codigo:'COD-'+i,descricao:createHash('sha256').update(n+':'+i).digest('hex'),unidade:'m2',
  quantidade:'2,5',mes:'1',materiais:'160,50',maoObra:'35,80',equipamentos:'5,00',outros:'0',
  procedencia:{fonte:'PRÓPRIA',codigo:'orig-'+i,arquivo:'rev-sintetica',descricao:createHash('sha256').update(i+':'+n).digest('hex')}
 }))})
 const lote=await rpc({a:'salvar',org:orgB,empresa:empB,rev:0,oper:path(400),dados:dadosVolume(0)})
 for(let i=1;i<12;i++)await rpc({a:'salvar',org:orgB,empresa:empB,id:lote.id,rev:i,oper:path(400+i),dados:dadosVolume(i)})
 await db.exec('reset role')
 const logico=(await query("select sum(bytes) bytes from licitaflow_planilhas.versoes where orcamento_id=$1",[lote.id]))[0].bytes
 console.log(JSON.stringify({vazioBytes:vazio,aposCenariosBytes:await medir(),orcamento60Itens12VersoesBytes:logico}))
 console.log(passed+' grupos de testes PGlite aprovados')
} finally {await db.close()}
