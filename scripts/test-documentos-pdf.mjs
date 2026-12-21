// Ensaia a IA do próprio cliente (migration 20261127220000) num Postgres em memória.
// Uso: node scripts/test-ia-chave.mjs
import { PGlite } from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import { readFileSync, readdirSync } from 'node:fs'

const db = new PGlite()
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
grant usage on schema public, auth, storage to authenticated, anon, service_role;`)
for (const f of readdirSync('supabase/migrations').filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
await db.exec('grant select, insert, update, delete on all tables in schema public to authenticated, service_role; grant usage on all sequences in schema public to authenticated, service_role;')

let n = 0
const ok = (v, m) => { if (!v) { console.log('FAIL', m); process.exit(1) } n++; console.log('PASS', m) }
const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222', U3 = '33333333-3333-3333-3333-333333333333'
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'a@t.com'), ('${U2}', 'b@t.com'), ('${U3}', 'c@t.com')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec(`reset role; select set_config('request.jwt.sub', '', false);`) }
}
const falha = async (uid, sql, params) => { try { await como(uid, sql, params); return false } catch (e) { return e.message } }



const org=(await como(U1,`select public.criar_organizacao('Cliente A','fornecedor') id`))[0].id
const outra=(await como(U2,`select public.criar_organizacao('Cliente B','fornecedor') id`))[0].id
await db.query(`insert into public.memberships(org_id,user_id,papel) values($1,$2,'membro')`,[org,U3])
const chave='a'.repeat(64)
const an={id:'44444444-4444-4444-4444-444444444444',org_id:org,usuario_id:U1,documento_chave:chave,pagina:1,tipo:'grifo',retangulos:[[10,20,30,40]]}
await como(U1,`insert into public.documento_anotacoes select * from jsonb_populate_record(null::public.documento_anotacoes,$1::jsonb)`,[{...an,tracos:[],cor:'#facc15',texto:'palavra',nota:'Comentário',created_at:new Date().toISOString(),updated_at:new Date().toISOString()}])
ok((await como(U1,'select * from public.documento_anotacoes')).length===1,'autor reabre grifo salvo')
ok((await como(U2,'select * from public.documento_anotacoes')).length===0,'outra organização não vê anotações')
ok((await como(U3,'select * from public.documento_anotacoes')).length===0,'outro usuário da mesma organização não lê notas pessoais')
ok(!!await falha(U1,'update public.documento_anotacoes set usuario_id=$1',[U3]),'não transfere autoria')
ok(!!await falha(U1,'update public.documento_anotacoes set org_id=$1',[outra]),'não transfere para outra organização')
ok(!!await falha(U1,`update public.documento_anotacoes set retangulos='[[0,0,0,2]]'`),'rejeita geometria vazia')
ok(!!await falha(U1,`update public.documento_anotacoes set pagina=0`),'rejeita página inválida')
ok(!!await falha(U1,`update public.documento_anotacoes set retangulos='[[0,0,1000001,2]]'`),'rejeita geometria fora dos limites')
await como(U1,`insert into public.documento_leituras(org_id,documento_chave,pagina,escala,rotacao) values($1,$2,3,1.5,90)`,[org,chave])
ok((await como(U1,'select * from public.documento_leituras'))[0].pagina===3,'posição persistente')
ok((await como(U3,'select * from public.documento_leituras')).length===0,'posição pessoal protegida')
ok(!!await falha(U1,`update public.documento_leituras set escala=5`),'zoom limitado no servidor')
const empresa=(await como(U1,`insert into public.empresas(org_id,cnpj,razao_social) values($1,'12345678000190','Cliente A') returning id`,[org]))[0].id
const p=(await como(U1,`insert into public.processos(org_id,empresa_id,numero,objeto,modalidade) values($1,$2,'1','Bem','leilao_eletronico') returning id`,[org,empresa]))[0]
const doc=(await como(U1,`insert into public.documentos(org_id,nome,categoria,oportunidade_chave,processo_id) values($1,'Pacote.zip','outro','pncp:teste',$2) returning id`,[org,p.id]))[0]
ok((await como(U1,`select * from public.documentos where id=$1`,[doc.id])).length===1,'anexo vinculado à oportunidade e ao processo')
ok((await como(U2,`select * from public.documentos where id=$1`,[doc.id])).length===0,'anexos não vazam para outra organização')
await db.exec('set role anon')
let negado=false;try{await db.query('select * from public.documento_anotacoes')}catch{negado=true}finally{await db.exec('reset role')}
ok(negado,'anotações sem acesso anônimo')
console.log(`${n} verificações PDF e anexos concluídas`)
await db.close()
