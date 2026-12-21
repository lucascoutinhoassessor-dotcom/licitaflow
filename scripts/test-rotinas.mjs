// Rotinas automáticas e bases de dados: leitura só do master, com Sentinela, pg_cron e coletores.
// Uso: node scripts/test-rotinas.mjs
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

const ANA = '11111111-1111-1111-1111-111111111111', MASTER = '99999999-9999-9999-9999-999999999999'
await db.exec(`insert into auth.users (id, email) values ('${ANA}', 'a@t.com'), ('${MASTER}', 'm@t.com'); insert into public.platform_admins (user_id) values ('${MASTER}')`)
async function as(uid, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return await db.query(sql, params) } finally { await db.exec('reset role') }
}
const ler = async () => (await as(MASTER, `select public.master_rotinas() v`)).rows[0].v

await assert.rejects(() => as(ANA, `select public.master_rotinas()`), /Apenas o master/)
console.log('PASS cliente não lê as rotinas')

let v = await ler()
assert.equal(v.rotinas, null)
assert.deepEqual({ vig: v.sentinela.vigiados, ver: v.sentinela.verificados_24h, atr: v.sentinela.atrasados }, { vig: 0, ver: 0, atr: 0 })
assert.equal(v.catalogo.itens, 0)
assert.equal(v.contratos.paginas_pendentes, 0)
console.log('PASS banco sem pg_cron e sem dados: responde vazio, sem erro')

await db.exec(`update public.plataforma_modulos set estado = 'liberado' where id = 'agentes'`)
const org = (await as(ANA, `select public.criar_organizacao('Org', 'fornecedor') id`)).rows[0].id
const emp = (await as(ANA, `insert into public.empresas (org_id, cnpj, razao_social) values ($1, '12345678000190', 'Ana') returning id`, [org])).rows[0].id
for (const [n, etapa] of [[1, 'analise'], [2, 'proposta'], [3, 'disputa'], [4, 'homologado']]) {
  await as(ANA, `insert into public.processos (org_id, empresa_id, objeto, numero, etapa, pncp_controle) values ($1, $2, 'Objeto', $3, $4, $5)`, [org, emp, `9000${n}/2026`, etapa, `12345678000190-1-00000${n}/2026`])
}
await db.exec(`select licitaflow_sentinela.ha_trabalho()`)
await db.exec(`
update licitaflow_sentinela.editais set verificado_em = now() - interval '2 hours', proxima_em = now() + interval '1 hour' where controle like '%00001/2026';
update licitaflow_sentinela.editais set verificado_em = now() - interval '3 days', proxima_em = now() - interval '5 hours', falhas = 3, ultimo_erro = 'PNCP respondeu 503', tentado_em = now() where controle like '%00002/2026';
insert into public.sentinela_eventos (controle, tipo, titulo, created_at) values ('12345678000190-1-000001/2026', 'situacao', 'Edital suspenso', now() - interval '3 hours'), ('12345678000190-1-000001/2026', 'documento_novo', 'Errata', now() - interval '3 days');
`)
v = (await ler()).sentinela
assert.equal(v.ativa, true)
assert.equal(v.vigiados, 3, 'processo homologado não é vigiado')
assert.equal(v.verificados_24h, 1)
assert.equal(v.nunca_verificados, 1)
assert.equal(v.atrasados, 1)
assert.equal(v.com_falha, 1)
assert.equal(v.ultimo_erro, 'PNCP respondeu 503')
assert.deepEqual([v.eventos_24h, v.eventos_7d], [1, 2])
console.log('PASS Sentinela: vigiados, verificados, atrasados, com falha e eventos')

await db.exec(`
create schema cron;
create table cron.job (jobid bigint primary key, jobname text, schedule text, active boolean default true);
create table cron.job_run_details (runid bigint primary key, jobid bigint, status text, return_message text, start_time timestamptz, end_time timestamptz);
insert into cron.job values (1, 'licitaflow-sentinela', '* * * * *', true), (2, 'licitaflow-radar', '0 10 * * *', true), (3, 'outra-coisa', '* * * * *', true);
insert into cron.job_run_details values
  (1, 1, 'succeeded', '1 row', now() - interval '2 minutes', now() - interval '2 minutes'),
  (2, 1, 'failed', 'ERROR: relation does not exist', now() - interval '1 hour', now() - interval '1 hour'),
  (3, 1, 'failed', 'ERROR: antigo', now() - interval '30 hours', now() - interval '30 hours'),
  (4, 2, 'succeeded', '1 row', now() - interval '20 hours', now() - interval '20 hours');
`)
v = (await ler()).rotinas
assert.deepEqual(v.map((x) => x.nome), ['licitaflow-radar', 'licitaflow-sentinela'])
const s = v.find((x) => x.nome === 'licitaflow-sentinela')
assert.deepEqual([s.ultimo_status, s.execucoes_24h, s.falhas_24h, s.mensagem_falha], ['succeeded', 2, 1, 'ERROR: relation does not exist'])
console.log('PASS pg_cron: última execução e falhas das últimas 24 h, só rotinas da plataforma')

await db.exec(`
insert into public.catalogo_compras (tipo, codigo, nome, atualizado_em) values ('M', 1, 'Luva', now() - interval '1 day'), ('S', 2, 'Limpeza', now() - interval '3 hours');
insert into licitaflow_coleta.contratos_jobs (dia, pagina, concluido, erro) values (current_date - 1, 1, true, null), (current_date, 1, false, 'timeout');
update licitaflow_coleta.contratos_estado set ultima_coleta_em = now() - interval '10 minutes';
`)
v = await ler()
assert.equal(v.catalogo.itens, 2)
assert.ok(Date.parse(v.catalogo.atualizado_em) > Date.now() - 4 * 3600e3)
assert.deepEqual([v.contratos.paginas_pendentes, v.contratos.paginas_com_erro, v.contratos.erro], [1, 1, 'timeout'])
console.log('PASS bases do banco: catálogo e contratos com data e erros')

await assert.rejects(() => as(ANA, 'select public.master_reprocessar_desertos()'), /Apenas o master/)
await db.exec(`
  insert into cron.job values(4,'licitaforce-pca-rodada','3 10,13,16,19,22 * * *',true);
  insert into licitaflow_coleta.jobs(tipo,ciclo,controle,concluido,erro,concluida_em)
  values('desertos','teste','00000000000000-1-000001/2026',true,'Falha temporária na fonte',now()-interval '2 hours');
  select licitaflow_coleta.vigiar_base();
  select licitaflow_coleta.vigiar_base();
`)
const coleta = await ler()
assert.ok(coleta.rotinas.some(x=>x.nome==='licitaforce-pca-rodada'))
assert.ok(coleta.coleta.alertas.length)
assert.equal(coleta.coleta.filas.find(f=>f.tipo==='desertos').esgotados,1)
const avisos=await db.query("select user_id from public.notificacoes_envios where origem='vigia'")
assert.deepEqual(avisos.rows,[{user_id:MASTER}])
assert.equal((await as(MASTER, 'select public.master_reprocessar_desertos() n')).rows[0].n,0)
console.log('PASS auditoria restrita, falha encerrada, fila sem órfãos e aviso único')
