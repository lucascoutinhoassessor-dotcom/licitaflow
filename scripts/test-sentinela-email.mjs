// E-mail da Sentinela: master liga e escolhe o padrão; cada usuário escolhe na hora, resumo diário ou não receber.
// Uso: node scripts/test-sentinela-email.mjs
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
await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated;`)

const ANA = '11111111-1111-1111-1111-111111111111', JOAO = '22222222-2222-2222-2222-222222222222', BIA = '33333333-3333-3333-3333-333333333333'
await db.exec(`insert into auth.users (id, email) values ('${ANA}', 'a@t.com'), ('${JOAO}', 'j@t.com'), ('${BIA}', 'b@t.com')`)
async function as(uid, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return await db.query(sql, params) } finally { await db.exec('reset role') }
}
const org = (await as(ANA, `select public.criar_organizacao('Org', 'fornecedor') id`)).rows[0].id
await db.query(`insert into public.memberships (org_id, user_id, papel) values ($1, $2, 'membro'), ($1, $3, 'membro')`, [org, JOAO, BIA])
const emp = (await as(ANA, `insert into public.empresas (org_id, cnpj, razao_social) values ($1, '12345678000190', 'Ana') returning id`, [org])).rows[0].id
const p = (await as(ANA, `insert into public.processos (org_id, empresa_id, objeto, numero) values ($1, $2, 'Luvas de procedimento', '90001/2026') returning id`, [org, emp])).rows[0].id
const evento = (titulo, nivel = 'medio') => db.query(`insert into public.processo_eventos (org_id, processo_id, tipo, titulo, dados, origem) values ($1, $2, 'sentinela', $3, jsonb_build_object('nivel', $4::text), 'agente')`, [org, p, 'Sentinela: ' + titulo, nivel])
const em = (h) => `((current_date + 1)::timestamp + interval '${h} hours') at time zone 'America/Sao_Paulo'`
const rodar = async (h) => (await db.query(`select licitaflow_sentinela.enfileirar_emails(${em(h)}) n`)).rows[0].n
const fila = async () => (await db.query(`select user_id, titulo, texto, link, chaves, canal from public.notificacoes_envios where origem = 'sentinela' order by created_at, user_id`)).rows

await evento('Errata publicada')
assert.equal(await rodar(8), 0)
assert.equal((await fila()).length, 0)
console.log('PASS desligado no master: nada é enviado e o acumulado é descartado')

await db.exec(`update public.notificacoes_config set sentinela_email_ativo = true, sentinela_email_padrao = 'diario', hora = 9`)
await as(ANA, `insert into public.push_agentes_preferencias (user_id, sentinela_email) values ($1, 'na_hora')`, [ANA])
await as(BIA, `insert into public.push_agentes_preferencias (user_id, sentinela_email) values ($1, 'nunca')`, [BIA])
assert.deepEqual((await as(JOAO, `select public.sentinela_email_padrao() v`)).rows[0].v, { ativo: true, padrao: 'diario', hora: 9 })
await assert.rejects(() => as(JOAO, `update public.notificacoes_config set sentinela_email_ativo = false`).then((r) => { if (!r.affectedRows) throw Error('bloqueado') }))
console.log('PASS usuário vê o padrão, mas só o master liga ou desliga')

await evento('Esclarecimento publicado', 'alto')
await evento('Arquivo renomeado', 'baixo')
assert.equal(await rodar(8), 1)
let f = await fila()
assert.equal(f.length, 1)
assert.equal(f[0].user_id, ANA)
assert.equal(f[0].titulo, 'Sentinela: Esclarecimento publicado')
assert.equal(f[0].link, `/app/processos/${p}`)
assert.equal(f[0].canal, 'email')
assert.match(f[0].texto, /90001\/2026 · Luvas de procedimento: Esclarecimento publicado/)
console.log('PASS "na hora" chega logo, sem mudanças de nível baixo')

assert.equal(await rodar(8.5), 0)
assert.equal(await rodar(9.2), 1)
f = await fila()
assert.equal(f.length, 2)
assert.equal(f[1].user_id, JOAO)
assert.equal(f[1].titulo, 'Resumo da Sentinela: 1 mudança nos editais')
assert.equal(await rodar(9.5), 0)
await evento('Nova data da sessão')
assert.equal(await rodar(10), 1)
assert.equal((await fila()).at(-1).user_id, ANA)
console.log('PASS resumo diário sai uma vez por dia, no horário dos lembretes; quem escolheu "não receber" fica de fora')

await db.query(`update public.processos set monitorar = false where id = $1`, [p])
await evento('Outra errata')
assert.equal(await rodar(11), 0)
console.log('PASS processo sem monitoramento não gera e-mail')
