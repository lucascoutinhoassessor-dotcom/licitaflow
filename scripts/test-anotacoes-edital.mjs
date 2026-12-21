// Ensaia as ferramentas do leitor de PDF e as anotações por oportunidade (migration 20261206160000) num Postgres em memória.
// Uso: node scripts/test-anotacoes-edital.mjs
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
const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222'
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'a@t.com'), ('${U2}', 'b@t.com')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec(`reset role; select set_config('request.jwt.sub', '', false);`) }
}
const falha = async (uid, sql, params) => { try { await como(uid, sql, params); return false } catch (e) { return e.message } }
const org = (await como(U1, `select public.criar_organizacao('Org A','fornecedor') id`))[0].id
const doc = 'a'.repeat(64)
const ins = (extra) => como(U1, `insert into public.documento_anotacoes(org_id,documento_chave,pagina,tipo,cor,texto,retangulos,tracos,imagem) values($1,$2,1,$3,$4,$5,$6,$7,$8) returning id`,
  [org, doc, extra.tipo, extra.cor ?? '#ef4444', extra.texto ?? '', JSON.stringify(extra.retangulos ?? [[1, 1, 10, 10]]), JSON.stringify(extra.tracos ?? []), extra.imagem ?? null])

// PDF: texto, caneta e imagem
ok((await ins({ tipo: 'texto', texto: 'Conferir o atestado' })).length === 1, 'texto livre na página é salvo')
ok((await ins({ tipo: 'desenho', tracos: [[1, 1, 5, 5, 9, 2]] })).length === 1, 'traço da caneta é salvo')
ok((await ins({ tipo: 'imagem', imagem: 'data:image/png;base64,iVBORw0KGgo=' })).length === 1, 'imagem inserida é salva')
ok((await ins({ tipo: 'grifo', cor: '#facc15' })).length === 1, 'grifos antigos continuam')
ok(!!await falha(U1, `insert into public.documento_anotacoes(org_id,documento_chave,pagina,tipo,cor,retangulos) values($1,$2,1,'desenho','#ef4444','[[1,1,2,2]]')`, [org, doc]), 'desenho sem traço é recusado')
ok(!!await falha(U1, `insert into public.documento_anotacoes(org_id,documento_chave,pagina,tipo,cor,retangulos,imagem) values($1,$2,1,'imagem','#ef4444','[[1,1,2,2]]','data:image/svg+xml;base64,PHN2Zz4=')`, [org, doc]), 'imagem SVG (pode ter script) é recusada')
ok(!!await falha(U1, `insert into public.documento_anotacoes(org_id,documento_chave,pagina,tipo,cor,retangulos,tracos) values($1,$2,1,'desenho','#ef4444','[[1,1,2,2]]','[[1,2,3]]')`, [org, doc]), 'traço com número ímpar de coordenadas é recusado')
ok(!!await falha(U1, `insert into public.documento_anotacoes(org_id,documento_chave,pagina,tipo,cor,retangulos) values($1,$2,1,'grifo','#000000','[[1,1,2,2]]')`, [org, doc]), 'cor fora da paleta é recusada')

// Anotações por oportunidade
const chave = 'pncp:11222333000144-1-000045/2026'
await como(U1, `insert into public.oportunidade_anotacoes(org_id,chave,conteudo,texto) values($1,$2,'<p>Atestado de 50%</p>','Atestado de 50%')`, [org, chave])
const [a] = await como(U1, `select * from public.oportunidade_anotacoes where org_id=$1 and chave=$2`, [org, chave])
ok(a?.texto === 'Atestado de 50%' && a.updated_by === U1, 'anotação da oportunidade guarda o texto e quem salvou')
ok((await como(U2, `select * from public.oportunidade_anotacoes`)).length === 0, 'outra organização não lê as anotações')
ok(!!await falha(U2, `insert into public.oportunidade_anotacoes(org_id,chave) values($1,'pncp:11222333000144-1-000046/2026')`, [org]), 'outra organização não escreve')
ok(!!await falha(U1, `insert into public.oportunidade_anotacoes(org_id,chave) values($1,'qualquer coisa')`, [org]), 'chave fora do formato é recusada')
await como(U1, `insert into public.oportunidade_anotacoes(org_id,chave,conteudo,texto) values($1,$2,'<p>Novo</p>','Novo') on conflict (org_id,chave) do update set conteudo=excluded.conteudo,texto=excluded.texto,updated_by=$3`, [org, chave, U2])
const [b] = await como(U1, `select * from public.oportunidade_anotacoes where org_id=$1 and chave=$2`, [org, chave])
ok(b.texto === 'Novo' && b.updated_by === U1, 'quem salvou não pode ser forjado')
ok((await como(U1, `insert into public.oportunidade_anotacoes(org_id,chave) values($1,'processo:33333333-3333-3333-3333-333333333333') returning chave`, [org])).length === 1, 'processo sem edital do PNCP também tem anotações')
// Uma mesma oportunidade pode ter notas próprias em organizações diferentes.
const orgB = (await como(U2, `select public.criar_organizacao('Org B','fornecedor') id`))[0].id
await como(U2, `insert into public.oportunidade_anotacoes(org_id,chave,conteudo,texto) values($1,$2,'<p>Nota B</p>','Nota B')`, [orgB, chave])
const lerNota = (uid, alvo) => como(uid, `select texto from public.oportunidade_anotacoes where org_id=$1 and chave=$2`, [alvo, chave])
ok((await lerNota(U1, orgB)).length === 0 && (await lerNota(U2, org)).length === 0 && (await lerNota(U2, orgB))[0]?.texto === 'Nota B', 'a mesma oportunidade não mistura notas de empresas diferentes')

// O vínculo de leitor libera apenas a leitura da nota da equipe.
const [convite] = await como(U1, `insert into public.convites(org_id,email,papel,criado_por) values($1,'b@t.com','leitor',$2) returning token`, [org, U1])
await como(U2, `select public.aceitar_convite($1)`, [convite.token])
ok((await lerNota(U2, org))[0]?.texto === 'Novo', 'leitor da empresa vê a última versão da nota')
ok((await como(U2, `update public.oportunidade_anotacoes set texto='Não deve salvar' where org_id=$1 and chave=$2 returning texto`, [org, chave])).length === 0, 'leitor da empresa não edita a nota')
ok((await como(U2, `delete from public.oportunidade_anotacoes where org_id=$1 and chave=$2 returning chave`, [org, chave])).length === 0, 'leitor da empresa não apaga a nota')
ok((await lerNota(U1, org))[0]?.texto === 'Novo', 'a nota original continua salva após as tentativas do leitor')

console.log(`${n} verificações das anotações do edital concluídas`)
await db.close()
