// Jobs de itens no Postgres: descartados (os itens vêm do Turso), sem afetar os outros tipos de job.
// Uso: node scripts/test-itens-descartados.mjs
import { PGlite } from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const dir = new URL('../supabase/migrations/', import.meta.url)
const NOVA = '20261211140000_itens_jobs_descartados.sql'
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

const ok = (nome) => console.log('PASS', nome)
const conta = async (sql) => Number((await db.query(sql)).rows[0].n)

// Antes: como estava desde a 056, job de itens nasce bloqueado e o id vai para itens_pausados.
await db.exec(`insert into licitaflow_coleta.jobs (tipo, ciclo, controle) values ('itens', 'c1', 'X-1'), ('itens', 'c2', 'X-2');
  insert into licitaflow_coleta.jobs (tipo, ciclo, controle, concluido) values ('itens', 'c0', 'X-0', true);`)
assert.equal(await conta(`select count(*) n from licitaflow_coleta.jobs where tipo = 'itens' and bloqueado`), 2)
assert.equal(await conta(`select count(*) n from licitaflow_turso.itens_pausados`), 2)

for (const f of arquivos.filter((f) => f >= NOVA)) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
assert.equal(await conta(`select count(*) n from licitaflow_coleta.jobs where tipo = 'itens' and not concluido`), 0)
assert.equal(await conta(`select count(*) n from licitaflow_coleta.jobs where tipo = 'itens' and concluido`), 1)
assert.equal(await conta(`select count(*) n from licitaflow_turso.itens_pausados`), 0)
ok('jobs de itens parados e a lista de pausados saem; os concluídos ficam')

await db.exec(`insert into licitaflow_coleta.jobs (tipo, ciclo, controle) values ('itens', 'c3', 'X-3') on conflict do nothing`)
assert.equal(await conta(`select count(*) n from licitaflow_coleta.jobs where tipo = 'itens' and not concluido`), 0)
assert.equal(await conta(`select count(*) n from licitaflow_turso.itens_pausados`), 0)
ok('job de itens novo é descartado, sem erro para quem insere')

const antes = await conta(`select count(*) n from licitaflow_coleta.jobs where tipo <> 'itens'`)
await db.exec(`insert into licitaflow_coleta.jobs (tipo, ciclo, modalidade) values ('abertas', 'teste-descartados', 6)`)
assert.equal(await conta(`select count(*) n from licitaflow_coleta.jobs where tipo <> 'itens'`), antes + 1)
ok('os outros tipos de job continuam sendo criados normalmente')
