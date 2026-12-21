import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
const db=new PGlite()
const dir=new URL('../supabase/migrations/',import.meta.url)
const target='20261206120000_mensagens_ia_engajamento.sql'
const sql=readFileSync(new URL(target,dir),'utf8')
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
${authJwtFixture}
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
`)
for(const f of readdirSync(dir).filter(n=>n.endsWith('.sql')&&n!==target).sort()) await db.exec(readFileSync(new URL(f,dir),'utf8'))
const a='11111111-1111-1111-1111-111111111111',b='22222222-2222-2222-2222-222222222222',master='33333333-3333-3333-3333-333333333333'
await db.exec(`
insert into auth.users (id,email) values ('${a}','a@example.invalid'),('${b}','b@example.invalid'),('${master}','master@example.invalid');
insert into public.platform_admins(user_id) values ('${master}');
update public.mensagens_ia_config set ativo=true, horarios='{8,9,13,14,15,17,18}';
create schema cron; create schema net;
create table cron.job (jobname text, active bool, schedule text);
insert into cron.job values ('licitaflow-mensagens-ia',true,'7 * * * *');
create function cron.schedule(text,text,text) returns bigint language plpgsql as $$ begin raise exception 'scheduled an external action'; end $$;
create function cron.unschedule(bigint) returns bool language plpgsql as $$ begin raise exception 'changed the old schedule'; end $$;
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language plpgsql as $$ begin raise exception 'external request attempted'; end $$;
`)
async function as(role,id,query,args=[]){
 await db.exec(`set role ${role}; select set_config('request.jwt.sub','${id}',false);`)
 try{return await db.query(query,args)}finally{await db.exec('reset role;')}
}
const orgA=(await as('authenticated',a,"select public.criar_organizacao('Empresa A - teste isolado','fornecedor') id")).rows[0].id
const orgB=(await as('authenticated',b,"select public.criar_organizacao('Empresa B - teste isolado','fornecedor') id")).rows[0].id
await db.query("insert into public.empresas(org_id,cnpj,razao_social,nome_fantasia) values ($1,'12345678000190','Empresa A - teste isolado','Empresa A - teste isolado'),($2,'98765432000110','Empresa B - teste isolado','Empresa B - teste isolado')",[orgA,orgB])
const snap=async()=> (await db.query(`select
 (select to_jsonb(c)-array['engajamento_dia','ia_redige','instrucao','engajamento_somente_previa'] from public.mensagens_ia_config c where id) cfg,
 (select jsonb_agg(to_jsonb(j) order by jobname) from cron.job j) jobs,
 (select count(*) from public.notificacoes_envios) envios,
 (select count(*) from public.notificacoes) sino,
 (select jsonb_agg(md5(pg_get_functiondef(p.oid)) order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname='licitaflow_lembretes' and p.proname in ('preparar_ia','entregar_org')) or (n.nspname='public' and p.proname='admin_mensagens_ia_executar')) funcoes`)).rows[0]
const before=await snap()
await db.exec(sql)
assert.deepEqual(await snap(),before)
const cfg=(await db.query('select engajamento_somente_previa,engajamento_dia,ia_redige from public.mensagens_ia_config')).rows[0]
assert.deepEqual(cfg,{engajamento_somente_previa:true,engajamento_dia:0,ia_redige:false})
const r=await as('authenticated',master,'select admin_mensagens_ia_previa($1) as previa',[orgA])
const d=r.rows[0].previa
assert.equal(d.engajamento_somente_previa,true)
assert.equal(d.engajamento.tipo,'engajamento')
assert.equal(d.analise.empresa,'Empresa A - teste isolado')
assert(!JSON.stringify(d).includes('Empresa B'))
assert.deepEqual(await snap(),before)
assert.equal((await db.query('select count(*)::int as n from public.mensagens_ia_rascunhos')).rows[0].n,0)
assert.equal((await db.query('select count(*)::int as n from public.mensagens_ia_padrao')).rows[0].n,9)
await assert.rejects(as('authenticated',b,'select admin_mensagens_ia_previa($1)',[orgA]))
await assert.rejects(as('anon','','select admin_mensagens_ia_previa($1)',[orgA]))
await assert.rejects(as('authenticated',master,"select admin_mensagens_ia_previa('99999999-9999-9999-9999-999999999999')"),/Cliente não encontrado/)
await assert.rejects(as('authenticated',master,'update public.mensagens_ia_config set engajamento_somente_previa=false'),/check constraint/)
assert.deepEqual((await as('authenticated',b,'select titulo from public.mensagens_ia_padrao')).rows,[])
await assert.rejects(as('authenticated',b,"insert into public.mensagens_ia_padrao(titulo,texto) values('Não permitido','Não permitido')"))
await assert.rejects(as('authenticated',b,'truncate public.mensagens_ia_padrao'))
await as('authenticated',master,"insert into public.mensagens_ia_padrao(titulo,texto) values('Modelo fictício','Simulação local sem saída')")
assert.deepEqual(await snap(),before)
await assert.rejects(as('authenticated',master,'select * from public.mensagens_ia_rascunhos'))
assert.equal((await db.query(`select to_regprocedure('public.mensagens_ia_publicar(text,uuid,text,text)') is null as bloqueado`)).rows[0].bloqueado,true)
assert.deepEqual(await snap(),before)
console.log('PASS: instalação sem envio; cron/rotina legada preservados; prévia Master de 1 empresa; isolamento; sem função de publicação; zero registros de entrega e sem HTTP')
await db.close()
