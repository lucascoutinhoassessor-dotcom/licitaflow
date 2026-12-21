// Saúde do sistema: o leitor das migrações não pode acusar falta num banco completo, e precisa apontar
// as migrações que ficaram sem aplicar. Roda a mesma consulta que o servidor manda ao banco de produção.
// Uso: node scripts/test-saude.mjs
import { PGlite } from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import { analisarMigracoes, avaliarMigracoes, lerMigracoes, planoDeCorrecao, sqlEmTransacao, sqlObjetosPresentes } from '../server/migracoes.js'

const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
${authJwtFixture}
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;`

let n = 0
const ok = (v, m) => { if (!v) throw Error(m); n++; console.log('PASS', m) }
const arquivos = lerMigracoes()
const manifesto = analisarMigracoes(arquivos)
const todos = manifesto.flatMap((m) => m.objetos)

async function banco(ate) {
  const db = new PGlite()
  await db.exec(STUBS)
  for (const a of arquivos.slice(0, ate)) await db.exec(a.sql)
  return db
}
async function avaliar(db) {
  const { rows } = await db.query(sqlObjetosPresentes(todos))
  return avaliarMigracoes(manifesto, new Set(rows.map((r) => r.k)))
}

ok(manifesto.length === arquivos.length && todos.length > 500, `manifesto cobre as ${arquivos.length} migrações (${todos.length} objetos)`)
const verificaveis = manifesto.filter((m) => m.objetos.length).length
ok(verificaveis / manifesto.length >= 0.7, `${verificaveis} de ${manifesto.length} migrações têm objetos para conferir`)

const completo = await banco(arquivos.length)
const av = await avaliar(completo)
const falsos = av.filter((m) => m.estado !== 'aplicada' && m.estado !== 'sem_verificacao')
ok(!falsos.length, `banco completo: nenhuma migração acusada por engano${falsos.length ? ` (${falsos.map((f) => `${f.arquivo}: ${f.faltando.join(', ')}`).join(' | ')})` : ''}`)
ok(planoDeCorrecao(av).aplicar.length === 0, 'banco completo: nada a corrigir')

// Banco que parou antes das 3 últimas migrações verificáveis: elas aparecem como pendentes e entram no plano, em ordem.
const idx = manifesto.map((m, i) => (m.objetos.length ? i : -1)).filter((i) => i >= 0)
const corte = idx[idx.length - 3]
const atrasado = await banco(corte)
const av2 = await avaliar(atrasado)
const pend = av2.filter((m) => m.estado === 'pendente').map((m) => m.arquivo)
const esperadas = idx.slice(-3).map((i) => manifesto[i].arquivo)
ok(esperadas.every((a) => pend.includes(a)), `banco atrasado: as 3 últimas aparecem pendentes (${esperadas.join(', ')})`)
ok(av2.slice(0, corte).every((m) => m.estado === 'aplicada' || m.estado === 'sem_verificacao'), 'banco atrasado: as anteriores continuam aplicadas')
const plano = planoDeCorrecao(av2)
ok(!plano.bloqueio && esperadas.every((a) => plano.aplicar.includes(a)), 'plano de correção inclui as pendentes, sem bloqueio')

// Aplicar o plano (como o servidor faz, cada arquivo numa transação) deixa o banco completo.
for (const a of arquivos.slice(corte)) await atrasado.exec(sqlEmTransacao(a.sql))
const av3 = await avaliar(atrasado)
ok(av3.every((m) => m.estado === 'aplicada' || m.estado === 'sem_verificacao'), 'depois da correção tudo fica aplicado')

// Migração meio aplicada (tabela criada, índice não) bloqueia a correção automática.
const db4 = await banco(arquivos.length)
const alvo = manifesto.find((m) => m.objetos.some((o) => o.startsWith('t:public.')) && m.objetos.some((o) => o.startsWith('i:public.')))
const indice = alvo.objetos.find((o) => o.startsWith('i:public.'))
await db4.exec(`drop index ${indice.slice(2)}`)
const av4 = await avaliar(db4)
const m4 = av4.find((m) => m.arquivo === alvo.arquivo)
ok(m4.estado === 'parcial' && m4.faltando.includes(indice), `migração meio aplicada fica "parcial" (${alvo.arquivo})`)
ok(planoDeCorrecao(av4).bloqueio === alvo.arquivo, 'parcial bloqueia a correção automática')

// Migração com erro não deixa nada pela metade.
const db5 = await banco(arquivos.length)
let falhou = false
try { await db5.exec(sqlEmTransacao('create table public.teste_saude(id int); select 1/0;')) } catch { falhou = true }
await db5.exec('rollback') // a sessão do teste continua aberta; em produção cada chamada usa uma sessão nova
const { rows } = await db5.query(`select to_regclass('public.teste_saude') r`)
ok(falhou && rows[0].r === null, 'erro no meio da migração desfaz tudo (transação)')

console.log(`${n} verificações da saúde do sistema passaram`)
