// Lixeira de processos: excluir guarda tudo por 30 dias, restaurar devolve itens, prazos, documentos e vínculos.
// Uso: node scripts/test-lixeira.mjs
import { PGlite } from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const dir = new URL('../supabase/migrations/', import.meta.url)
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
grant usage on schema public, auth, storage to authenticated, anon;
`)
for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated;
               grant usage on all sequences in schema public to authenticated;
               revoke insert, update, delete on public.processos_lixeira from authenticated;`)

const ANA = '11111111-1111-1111-1111-111111111111', BETO = '22222222-2222-2222-2222-222222222222'
await db.exec(`insert into auth.users (id, email) values ('${ANA}', 'a@t.com'), ('${BETO}', 'b@t.com')`)
async function as(uid, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return await db.query(sql, params) } finally { await db.exec('reset role') }
}
const um = async (uid, sql, params) => (await as(uid, sql, params)).rows[0]
const conta = async (uid, sql, params) => Number((await um(uid, `select count(*) n from (${sql}) x`, params)).n)

const org = (await um(ANA, `select public.criar_organizacao('Org Ana', 'fornecedor') id`)).id
const orgB = (await um(BETO, `select public.criar_organizacao('Org Beto', 'fornecedor') id`)).id
const emp = (await um(ANA, `insert into public.empresas (org_id, cnpj, razao_social) values ($1, '12345678000190', 'Ana LTDA') returning id`, [org])).id
const p = (await um(ANA, `insert into public.processos (org_id, empresa_id, objeto, numero, pncp_controle) values ($1, $2, 'Notebooks', '90001/2026', '123-1-1/2026') returning id`, [org, emp])).id
const item = (await um(ANA, `insert into public.processo_itens (org_id, processo_id, numero_item, descricao, quantidade) values ($1, $2, 1, 'Notebook i5', 10) returning id`, [org, p])).id
await as(ANA, `insert into public.prazos (org_id, empresa_id, processo_id, tipo, titulo, data_hora) values ($1, $2, $3, 'sessao', 'Sessão', now() + interval '2 days')`, [org, emp, p])
await as(ANA, `insert into public.tarefas (org_id, processo_id, titulo) values ($1, $2, 'Conferir planilha')`, [org, p])
await as(ANA, `update public.processos set etapa = 'analise' where id = $1`, [p])
const contrato = (await um(ANA, `insert into public.contratos (org_id, empresa_id, processo_id, numero, objeto) values ($1, $2, $3, 'CT-1', 'Notebooks') returning id`, [org, emp, p])).id
const antes = { itens: await conta(ANA, `select 1 from public.processo_itens where processo_id = $1`, [p]), eventos: await conta(ANA, `select 1 from public.processo_eventos where processo_id = $1`, [p]) }

await assert.rejects(() => as(BETO, `select public.processos_para_lixeira($1)`, [[p]]), /permissão/)
console.log('PASS outra organização não exclui o processo')

assert.equal((await um(ANA, `select public.processos_para_lixeira($1) n`, [[p]])).n, 1)
assert.equal(await conta(ANA, `select 1 from public.processos where id = $1`, [p]), 0)
assert.equal(await conta(ANA, `select 1 from public.processo_itens where processo_id = $1`, [p]), 0)
assert.equal(await conta(ANA, `select 1 from public.prazos where processo_id = $1`, [p]), 0)
assert.equal((await um(ANA, `select processo_id from public.contratos where id = $1`, [contrato])).processo_id, null)
assert.equal(await conta(ANA, `select 1 from public.processos_lixeira`), 1)
assert.equal(await conta(BETO, `select 1 from public.processos_lixeira`), 0)
console.log('PASS excluir leva o processo e o que dependia dele para a lixeira, visível só para a própria organização')

await assert.rejects(() => as(ANA, `delete from public.processos_lixeira where id = $1`, [p]))
await assert.rejects(() => as(BETO, `select public.processo_restaurar($1)`, [p]))
console.log('PASS a lixeira só muda pelas funções, e outra organização não restaura')

await as(ANA, `select public.processo_restaurar($1)`, [p])
const r = await um(ANA, `select etapa, numero, pncp_controle from public.processos where id = $1`, [p])
assert.deepEqual(r, { etapa: 'analise', numero: '90001/2026', pncp_controle: '123-1-1/2026' })
assert.equal(await conta(ANA, `select 1 from public.processo_itens where id = $1`, [item]), 1)
assert.equal(await conta(ANA, `select 1 from public.processo_itens where processo_id = $1`, [p]), antes.itens)
assert.equal(await conta(ANA, `select 1 from public.processo_eventos where processo_id = $1 and tipo = 'etapa'`, [p]), 1)
assert.equal(await conta(ANA, `select 1 from public.prazos where processo_id = $1`, [p]), 1)
assert.equal(await conta(ANA, `select 1 from public.tarefas where processo_id = $1`, [p]), 1)
assert.equal((await um(ANA, `select processo_id from public.contratos where id = $1`, [contrato])).processo_id, p)
assert.equal(await conta(ANA, `select 1 from public.processos_lixeira`), 0)
console.log('PASS restaurar devolve etapa, itens, linha do tempo, prazos, tarefas e o vínculo do contrato')

await as(ANA, `select public.processos_para_lixeira($1)`, [[p]])
await as(ANA, `insert into public.processos (org_id, empresa_id, objeto, pncp_controle) values ($1, $2, 'Reimportado', '123-1-1/2026')`, [org, emp])
await assert.rejects(() => as(ANA, `select public.processo_restaurar($1)`, [p]), /mesmo edital/)
assert.equal(await conta(ANA, `select 1 from public.processos_lixeira`), 1)
console.log('PASS restaurar avisa quando o mesmo edital já foi importado de novo, e o processo continua na lixeira')

await as(ANA, `select public.processo_excluir_definitivo($1)`, [p])
assert.equal(await conta(ANA, `select 1 from public.processos_lixeira`), 0)
const p2 = (await um(ANA, `insert into public.processos (org_id, empresa_id, objeto) values ($1, $2, 'Antigo') returning id`, [org, emp])).id
await as(ANA, `select public.processos_para_lixeira($1)`, [[p2]])
await db.exec(`update public.processos_lixeira set excluido_em = now() - interval '31 days'`)
await as(ANA, `select public.lixeira_limpar()`)
assert.equal(await conta(ANA, `select 1 from public.processos_lixeira`), 0)
console.log('PASS excluir de vez e limpeza automática depois de 30 dias')
void orgB
