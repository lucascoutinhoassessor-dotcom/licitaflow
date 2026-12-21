// Ensaia a composição do preço do Cotador e a busca de fornecedores com IA (migration 20261207100000) num Postgres em memória.
// Uso: node scripts/test-cotacao-fornecedores.mjs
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
// Reaplica as permissões da tabela nova (o grant geral acima é do ensaio; no Supabase valem as da migration).
await db.exec('revoke insert, update on public.ia_fornecedores_buscas from authenticated;')

let n = 0
const ok = (v, m) => { if (!v) { console.log('FAIL', m); process.exit(1) } n++; console.log('PASS', m) }
const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222'
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'a@t.com'), ('${U2}', 'b@t.com')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec(`reset role; select set_config('request.jwt.sub', '', false);`) }
}
const falha = async (uid, sql, params) => { try { await como(uid, sql, params); return false } catch (e) { return e.message } }
const org = (await como(U1, `select public.criar_organizacao('Org A','fornecedor') id`))[0].id
const emp = (await db.query(`select id from public.empresas where org_id=$1 limit 1`, [org])).rows[0]?.id
  ?? (await db.query(`insert into public.empresas(org_id,razao_social,cnpj) values($1,'Empresa A','12345678000190') returning id`, [org])).rows[0].id
const proc = (await db.query(`insert into public.processos(org_id,empresa_id,objeto) values($1,$2,'Papel A4') returning id`, [org, emp])).rows[0].id

// 1. Composição do preço
await como(U1, `update public.processos set cotacao='{"impostos_pct":6,"despesas_pct":3,"frete_pct":5,"margem_pct":12}' where id=$1`, [proc])
ok((await db.query(`select cotacao->>'impostos_pct' v from public.processos where id=$1`, [proc])).rows[0].v === '6', 'composição do preço é salva no processo')
ok(!!await falha(U1, `update public.processos set cotacao='{"impostos_pct":95}' where id=$1`, [proc]), 'percentual de 90 ou mais é recusado')
ok(!!await falha(U1, `update public.processos set cotacao='{"lucro":5}' where id=$1`, [proc]), 'chave desconhecida é recusada')
ok(!!await falha(U1, `update public.processos set cotacao='{"frete_pct":-1}' where id=$1`, [proc]), 'percentual negativo é recusado')
await como(U1, `update public.processos set cotacao='{"impostos_pct":null}' where id=$1`, [proc])
ok(true, 'percentual vazio (null) é aceito')

// 2. Limite por plano: todos os planos com número (nenhum sem limite)
const planos = (await db.query(`select id, limites_ia->'fornecedores-ia' v from public.plataforma_planos`)).rows
ok(planos.length > 0 && planos.every((p) => p.v !== null && typeof p.v === 'number'), 'todo plano tem limite numérico de buscas de fornecedores')
const lim = (await db.query(`select public.ia_limite_e_uso($1,'fornecedores-ia') v`, [org])).rows[0].v
ok(typeof lim.limite === 'number' && lim.usadas === 0, 'limite e uso do mês saem da função comum dos agentes')
await db.query(`insert into public.ia_uso(org_id,user_id,agente,referencia,nova,provedor) values($1,$2,'fornecedores-ia','livre',true,'licitaforce')`, [org, U1])
ok((await db.query(`select public.ia_limite_e_uso($1,'fornecedores-ia') v`, [org])).rows[0].v.usadas === 1, 'cada busca conta uma no mês')

// 3. Buscas guardadas: o servidor grava; a equipe lê e apaga; outra organização não vê; o cliente não grava direto.
const resultado = JSON.stringify({ versao: 1, fornecedores: [] })
await db.query(`insert into public.ia_fornecedores_buscas(org_id,processo_id,titulo,itens,resultado,created_by) values($1,$2,'Papel A4','[]',$3,$4)`, [org, proc, resultado, U1])
ok((await como(U1, `select * from public.ia_fornecedores_buscas`)).length === 1, 'a equipe lê as buscas da organização')
ok((await como(U2, `select * from public.ia_fornecedores_buscas`)).length === 0, 'outra organização não lê')
ok(!!await falha(U1, `insert into public.ia_fornecedores_buscas(org_id,titulo,resultado) values($1,'x',$2)`, [org, resultado]), 'o cliente não grava busca direto (só o servidor, depois de conferir o limite)')
ok(!!await falha(U1, `update public.ia_fornecedores_buscas set titulo='y'`), 'o cliente não altera busca')
ok(!!(await db.query(`select 1 from public.ia_fornecedores_buscas where uf is null`)).rows.length, 'UF é opcional')
let erro = null; try { await db.query(`insert into public.ia_fornecedores_buscas(org_id,titulo,resultado,itens) values($1,'x',$2,$3)`, [org, resultado, JSON.stringify(Array(16).fill({}))]) } catch (e) { erro = e }
ok(!!erro, 'até 15 itens por busca')
await como(U2, `delete from public.ia_fornecedores_buscas`)
ok((await db.query(`select count(*)::int c from public.ia_fornecedores_buscas`)).rows[0].c === 1, 'outra organização não apaga')
await como(U1, `delete from public.ia_fornecedores_buscas`)
ok((await db.query(`select count(*)::int c from public.ia_fornecedores_buscas`)).rows[0].c === 0, 'a equipe apaga a busca')
console.log(`${n} verificações da cotação e dos fornecedores concluídas`)
await db.close()
