import { PGlite } from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db = new PGlite()
const dir = new URL('../supabase/migrations/', import.meta.url)
const master = '99999999-9999-4999-8999-999999999999'
const alvo = '11111111-1111-4111-8111-111111111111'
const colega = '22222222-2222-4222-8222-222222222222'
const outra = '33333333-3333-4333-8333-333333333333'
let org: string, empresa: string, org2: string, empresa2: string
async function as<T = unknown>(user: string, sql: string, args: unknown[] = []): Promise<T> {
 await db.exec(`set role authenticated; select set_config('request.jwt.sub','${user}',false)`)
 try { return (await db.query<{v: T}>(sql, args)).rows[0]?.v as T }
 finally { await db.exec('reset role') }
}
const consulta=(user:string, emp=empresa)=>as<{estado:string; lista:{titulo:string}[]}|null>(user, 'select public.central_processos_painel($1,$2,$3) v',[emp,'ativos',randomUUID()])
const acesso=(user:string,emp=empresa)=>as<boolean>(user,'select public.central_painel_disponivel($1) v',[emp])
const piloto=(user:string, ativo:boolean, p=alvo)=>as<boolean>(user,'select public.master_central_piloto_painel($1,$2,$3) v',[empresa,p,ativo])
beforeAll(async()=>{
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
 for(const f of readdirSync(dir).filter(x=>x.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f,dir),'utf8'))
 for(const user of [master,alvo,colega,outra]) await db.query('insert into auth.users(id,email) values ($1,$2)',[user,user+'@example.invalid'])
 await db.query('insert into public.platform_admins(user_id) values($1)',[master])
 await db.exec("update public.plataforma_modulos set estado='liberado' where id='processos'")
 org=await as<string>(alvo,"select public.criar_organizacao('Piloto','fornecedor') v")
 org2=await as<string>(outra,"select public.criar_organizacao('Vizinha','fornecedor') v")
 await db.query("insert into public.memberships(org_id,user_id,papel) values($1,$2,'membro')",[org,colega])
 empresa=(await db.query<{v:string}>("insert into public.empresas(org_id,cnpj,razao_social) values($1,'12345678000190','Piloto') returning id v",[org])).rows[0].v
 empresa2=(await db.query<{v:string}>("insert into public.empresas(org_id,cnpj,razao_social) values($1,'12345678000271','Vizinha') returning id v",[org2])).rows[0].v
 for(const [o,e,titulo] of [[org,empresa,'processo piloto'],[org2,empresa2,'processo de outra organização']]) {
  await db.query("insert into public.processos(org_id,empresa_id,objeto,etapa) values($1,$2,$3,'analise')",[o,e,titulo])
  await db.query("insert into licitaflow_central.assistentes(org_id,empresa_id,nome,status,ferramentas,limite_diario) values($1,$2,'Teste','ativo',array['processos'],1)",[o,e])
 }
}, 60_000)
afterAll(()=>db.close())

it('libera só a conta piloto e exige a permissão da ferramenta, sem alterar o plano',async()=>{
 expect(await acesso(alvo)).toBe(false)
 await expect(piloto(alvo,true)).rejects.toThrow('Acesso negado')
 expect(await piloto(master,true,outra)).toBe(false)
 expect(await piloto(master,true)).toBe(true)
 expect(await acesso(alvo)).toBe(false)
 expect(await as(master,'select public.master_central_processos_permitir($1,$2,true) v',[empresa,alvo])).toBe(true)
 expect(await as(master,'select public.master_central_processos_permitir($1,$2,true) v',[empresa,colega])).toBe(true)
 expect(await acesso(alvo)).toBe(true)
 expect(await acesso(colega)).toBe(false)
 expect(await acesso(outra)).toBe(false)
 expect(await acesso(alvo,empresa2)).toBe(false)
 expect(await consulta(colega)).toBeNull()
 expect(await consulta(outra)).toBeNull()
 expect(await consulta(alvo,empresa2)).toBeNull()
 expect((await consulta(alvo))?.lista.map(x=>x.titulo)).toEqual(['processo piloto'])
 expect((await consulta(alvo))?.estado).toBe('limite')
 expect((await db.query("select count(*)::int n from licitaflow_central.limite_plano")).rows).toEqual([{n:0}])
 expect((await db.query("select count(*)::int n from licitaflow_central.conectores")).rows).toEqual([{n:0}])
 expect(await piloto(master,false)).toBe(true)
 expect(await acesso(alvo)).toBe(false)
 expect(await consulta(alvo)).toBeNull()
})

it('nega automaticamente após expiração ou remoção da empresa',async()=>{
 expect(await piloto(master,true)).toBe(true)
 await db.query("update licitaflow_central.pilotos_painel set concedido_em=now()-interval '2 days', expira_em=now()-interval '1 day' where usuario=$1",[alvo])
 expect(await acesso(alvo)).toBe(false)
 expect(await consulta(alvo)).toBeNull()
 expect(await piloto(master,true)).toBe(true)
 await db.query("update public.empresas set ativa=false where id=$1",[empresa])
 expect(await acesso(alvo)).toBe(false)
 expect(await consulta(alvo)).toBeNull()
})

it('reserva RPCs de administração e tabela privada a papéis autorizados',async()=>{
 const x=await db.query(`select has_function_privilege('anon','public.master_central_piloto_painel(uuid,uuid,boolean)','execute') visitante,
 has_function_privilege('authenticated','licitaflow_central.painel_cobertura_consulta(uuid,uuid,uuid,text)','execute') helper,
 has_table_privilege('authenticated','licitaflow_central.pilotos_painel','select') tabela`)
 expect(x.rows).toEqual([{visitante:false,helper:false,tabela:false}])
 await expect(as(colega,'select public.master_central_pilotos_painel($1) v',[empresa])).rejects.toThrow('Acesso negado')
})
