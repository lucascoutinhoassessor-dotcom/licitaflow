// Postgres em memória; não usa o banco do usuário. Rodar da raiz: node scripts/test-pav-liberacao-portais.mjs
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
try {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    grant usage on schema public, auth, storage to authenticated, anon, service_role;
  `)
  for (const f of readdirSync('supabase/migrations').filter(x => x.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
  const M = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222'
  await db.query("insert into auth.users(id,email) values($1,'master@teste.com'),($2,'a@teste.com'),($3,'b@teste.com')", [M, A, B])
  await db.query('insert into public.platform_admins(user_id) values($1)', [M])
  async function como(uid, sql, params = []) {
    await db.query("select set_config('request.jwt.sub',$1,false)", [uid])
    await db.exec('set role authenticated')
    try { return (await db.query(sql, params)).rows } finally { await db.exec('reset role') }
  }
  const orgA = (await como(A, "select public.criar_organizacao('Empresa A','fornecedor') id"))[0].id
  const orgB = (await como(B, "select public.criar_organizacao('Empresa B','fornecedor') id"))[0].id
  await db.exec('alter table public.organizations disable trigger user')
  await db.query("update public.organizations set plano = case when id=$1 then 'essencial' else 'profissional' end where id in ($1,$2)", [orgA, orgB])
  await db.exec('alter table public.organizations enable trigger user')
  const salvar = (chave, estado, orgs = [], planos = []) => como(M, 'select public.admin_salvar_modulo($1,$2,$3::uuid[],$4::text[])', [chave, estado, orgs, planos])
  const estado = async (u, org, id) => (await como(u, 'select public.modulos_da_org($1) r', [org]))[0].r[id]
  const sessao = async (u, org, portal, chave, situacao = 'acompanhando') => (await como(u, 'insert into public.pav_sessoes(org_id,portal,chave,situacao) values($1,$2,$3,$4) returning id', [org, portal, chave, situacao]))[0].id
  const evento = (u, org, id, hash) => como(u, "insert into public.pav_eventos(org_id,sessao_id,tipo,texto,impressao) values($1,$2,'mensagem','Mensagem simulada',$3)", [org, id, hash])
  const negado = { code: '42501', message: /portal não está liberado/ }

  await salvar('pregao-ao-vivo', 'liberado')
  assert.equal(await estado(A, orgA, 'recurso-pav-portal-bll'), 'liberado', 'os cinco portais existentes permanecem liberados')
  const bllA = await sessao(A, orgA, 'bll', 'qa-bll')
  await evento(A, orgA, bllA, 'bll-original')
  await como(M, "select public.admin_modulo_cliente('recurso-pav-portal-bll',$1,false)", [orgA])
  assert.equal(await estado(A, orgA, 'recurso-pav-portal-bll'), 'oculto', 'off individual só tira o selecionado')
  assert.equal(await estado(B, orgB, 'recurso-pav-portal-bll'), 'liberado', 'não tira a BLL da outra conta')
  await assert.rejects(sessao(A, orgA, 'bll', 'outra-bll'), negado)
  await assert.rejects(evento(A, orgA, bllA, 'evento-bloqueado'), negado)
  await assert.rejects(como(A, 'update public.pav_sessoes set sinal_em=now() where id=$1', [bllA]), negado)
  await assert.rejects(como(A, "update public.pav_sessoes set portal='bnc' where id=$1", [bllA]), { code: '42501' })
  await como(A, "update public.pav_sessoes set situacao='pausada' where id=$1", [bllA])
  await assert.rejects(como(A, "update public.pav_sessoes set situacao='acompanhando' where id=$1", [bllA]), negado)
  assert.equal((await como(A, 'select conteudo.texto from public.pav_eventos conteudo where sessao_id=$1', [bllA])).length, 1, 'histórico preservado')
  assert.equal((await como(B, 'select * from public.pav_eventos where sessao_id=$1', [bllA])).length, 0, 'outra conta não lê o histórico')
  await sessao(B, orgB, 'bll', 'bll-b')
  await sessao(A, orgA, 'bnc', 'bnc-a')
  await salvar('recurso-pav-portal-pcp', 'teste', [], ['profissional'])
  await assert.rejects(sessao(A, orgA, 'pcp', 'pcp-a', 'vigia'), negado)
  await sessao(B, orgB, 'pcp', 'pcp-b')
  await salvar('recurso-pav-portal-licitanet', 'em_breve')
  await assert.rejects(sessao(B, orgB, 'licitanet', 'lic-b'), negado)
  await assert.rejects(como(A, "select public.admin_salvar_modulo('recurso-pav-portal-bll', 'liberado')"), /Acesso negado|Administrador/i)
  await sessao(A, orgA, 'comprasgov', 'comprasgov-a')
  await assert.rejects(sessao(A, orgA, 'comprasgov', 'comprasgov-a2'), /Seu plano acompanha 2 sessão/)
  await salvar('pregao-ao-vivo', 'oculto')
  await assert.rejects(sessao(B, orgB, 'comprasgov', 'pai-oculto'), /Pregão ao Vivo ainda não está liberado/)
  console.log('PASS: permissões por portal e plano, sessões e eventos, histórico, isolamento e limite de salas')
} finally {
  await db.close()
}
