// Vigia das cargas do GitHub: registro, aviso único aos masters e sino do master.
// Uso: node scripts/test-vigia-cargas.mjs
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

let n = 0
const ok = (v, m) => { if (!v) throw Error(m); n++; console.log('PASS', m) }
const rejeita = async (acao, msg) => { let falhou = false; try { await acao() } catch { falhou = true } ok(falhou, msg) }
const U = '11111111-1111-1111-1111-111111111111', A1 = '33333333-3333-3333-3333-333333333333', A2 = '44444444-4444-4444-4444-444444444444'
await db.exec(`insert into auth.users(id,email) values ('${U}','ana@t.com'),('${A1}','adm@t.com'),('${A2}','adm2@t.com');
  insert into public.platform_admins(user_id) values ('${A1}'),('${A2}')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false)`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec("reset role; select set_config('request.jwt.sub','',false)") }
}
const token = (await db.query('select token from licitaflow_lembretes.config')).rows[0].token

await rejeita(() => db.query(`select public.vigia_cargas_registrar('errado', '[]')`), 'registrar exige o token do agendador')
await rejeita(() => como(U, `select public.vigia_cargas_avisar($1, 'vigia:x:1', 't', 't')`, [token]), 'cliente logado não chama o aviso')
await rejeita(() => como(U, 'select public.admin_vigia_cargas()'), 'cliente não lê o vigia')

await db.query(`select public.vigia_cargas_registrar($1, $2)`, [token, JSON.stringify([
  { carga: 'mercado', situacao: 'disparada', detalhe: 'Não rodou no horário', esperado_em: '2026-12-12T09:23:00Z', ultima_ok_em: '2026-12-11T15:56:00Z', disparada_em: '2026-12-12T10:41:00Z' },
  { carga: 'derrotas', situacao: 'ok', detalhe: 'Rodou', esperado_em: '2026-12-06T18:17:00Z', ultima_ok_em: '2026-12-12T10:46:00Z', disparada_em: null },
])])
await db.query(`select public.vigia_cargas_registrar($1, $2)`, [token, JSON.stringify([
  { carga: 'mercado', situacao: 'ok', detalhe: 'Rodou', esperado_em: '2026-12-12T09:23:00Z', ultima_ok_em: null, disparada_em: null },
])])
const m = (await db.query(`select * from licitaflow_lembretes.vigia_cargas where carga = 'mercado'`)).rows[0]
ok(m.situacao === 'ok' && m.ultima_ok_em && m.disparada_em, 'registrar atualiza a situação e mantém a última rodada boa e o último disparo')

ok((await db.query(`select public.vigia_cargas_avisar($1, 'vigia:mercado:2026-12-12T09', 'Carga atrasada', 'Texto')`, [token])).rows[0].vigia_cargas_avisar === 2, 'aviso vai para os dois masters')
ok((await db.query(`select public.vigia_cargas_avisar($1, 'vigia:mercado:2026-12-12T09', 'Carga atrasada', 'Texto')`, [token])).rows[0].vigia_cargas_avisar === 0, 'o mesmo horário perdido não avisa duas vezes')
const env = (await db.query(`select canal, status, link from public.notificacoes_envios where origem = 'vigia'`)).rows
ok(env.length === 2 && env.every(e => e.canal === 'push' && e.status === 'pendente' && e.link === '/master/integracoes'), 'aviso entra na fila do entregador dos lembretes (push com reserva)')

let v = (await como(A1, 'select public.admin_vigia_cargas() v'))[0].v
ok(v.cargas.length === 2 && v.nao_lidos === 1 && v.avisos.length === 1 && v.avisos[0].lido === false && v.agenda === false, 'master vê as cargas e 1 aviso não lido')
await como(A1, 'select public.admin_vigia_ler()')
v = (await como(A1, 'select public.admin_vigia_cargas() v'))[0].v
ok(v.nao_lidos === 0 && v.avisos[0].lido === true, 'marcar como lido zera o sino deste master')
ok((await como(A2, 'select public.admin_vigia_cargas() v'))[0].v.nao_lidos === 1, 'o outro master continua com o aviso não lido')

await db.query(`select public.vigia_cargas_registrar($1, $2)`, [token, JSON.stringify([{ carga: 'github', situacao: 'sem_acesso', detalhe: 'Falta o token' }])])
ok((await db.query(`select count(*)::int n from licitaflow_lembretes.vigia_cargas where carga = 'github'`)).rows[0].n === 1, 'sem acesso ao GitHub fica registrado')
await db.query(`select public.vigia_cargas_registrar($1, $2)`, [token, JSON.stringify([{ carga: 'mercado', situacao: 'ok', detalhe: 'Rodou' }])])
ok((await db.query(`select count(*)::int n from licitaflow_lembretes.vigia_cargas where carga = 'github'`)).rows[0].n === 0, 'quando o GitHub volta a responder, o "sem acesso" some')

console.log(`\n${n} verificações OK`)
