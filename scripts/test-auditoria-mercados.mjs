// Histórico do master: a coleta automática de Mercados não enche o admin_audit; mudanças de configuração continuam.
// Uso: node scripts/test-auditoria-mercados.mjs
import { PGlite } from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const dir = new URL('../supabase/migrations/', import.meta.url)
const NOVA = '20261211150000_auditoria_sem_coleta_mercados.sql'
const db = new PGlite()
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
${authJwtFixture}
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon;
`)
const arquivos = readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()
for (const f of arquivos.filter((f) => f < NOVA)) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
const conta = async () => Number((await db.query(`select count(*) n from public.admin_audit where alvo = 'mercados_fontes'`)).rows[0].n)
const fonte = (await db.query(`select id from public.mercados_fontes order by id limit 1`)).rows[0]?.id
assert.ok(fonte, 'as migrações criam fontes de mercado')

// Antes: cada tentativa automática gerava uma linha.
const inicio = await conta()
await db.exec(`update public.mercados_fontes set ultima_tentativa = now(), erro = 'falhou' where id = '${fonte}'`)
await db.exec(`update public.mercados_fontes set nome = nome || ' (master)' where id = '${fonte}'`)
assert.equal(await conta(), inicio + 2)

for (const f of arquivos.filter((f) => f >= NOVA)) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
assert.equal(await conta(), inicio + 1, 'sai só a linha da tentativa automática')
console.log('PASS o ruído automático já gravado sai; a mudança de nome fica')

await db.exec(`update public.mercados_fontes set ultima_tentativa = now(), registros = 7, erro = null where id = '${fonte}'`)
assert.equal(await conta(), inicio + 1)
console.log('PASS tentativa automática nova não entra no histórico')

await db.exec(`update public.mercados_fontes set ativo = not ativo where id = '${fonte}'`)
await db.exec(`insert into public.mercados_fontes (id, modulo, nome, tipo, url, ativo) select 'teste-auditoria', modulo, 'Teste', tipo, 'https://exemplo.gov.br/x.csv', false from public.mercados_fontes where id = '${fonte}'`)
assert.equal(await conta(), inicio + 3)
console.log('PASS ligar/desligar e fonte nova continuam no histórico')
