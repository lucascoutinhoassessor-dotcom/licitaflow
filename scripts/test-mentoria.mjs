import {PGlite} from '@electric-sql/pglite'
import { authJwtFixture } from './auth-jwt-fixture.mjs'
import {readFileSync,readdirSync} from 'node:fs'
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
// As tabelas da mentoria só são escritas pelas funções: devolve o grant restrito da migração.
await db.exec('revoke insert, update, delete on public.mentoria_grupos, public.mentoria_membros, public.mentoria_avisos, public.mentoria_entregas, public.mentoria_mentores from authenticated')

let n=0;const ok=(v,m)=>{if(!v)throw Error(m);n++;console.log('PASS',m)}
const falha=async(f)=>{try{await f();return false}catch{return true}}
const M='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',C='cccccccc-cccc-cccc-cccc-cccccccccccc',A='11111111-1111-1111-1111-111111111111',B='22222222-2222-2222-2222-222222222222',X='33333333-3333-3333-3333-333333333333'
await db.query('insert into auth.users(id,email) values($1,$2),($3,$4),($5,$6),($7,$8),($9,$10)',[M,'m@t.com',C,'c@t.com',A,'a@t.com',B,'b@t.com',X,'x@t.com'])
await db.query('insert into public.platform_admins(user_id) values($1)',[M])
async function como(uid,sql,params=[]){await db.query("select set_config('request.jwt.sub',$1,false)",[uid]);await db.exec('set role authenticated');try{return(await db.query(sql,params)).rows}finally{await db.exec('reset role')}}
const orgA=(await como(A,"select public.criar_organizacao('Empresa A','fornecedor') id"))[0].id
const orgB=(await como(B,"select public.criar_organizacao('Empresa B','fornecedor') id"))[0].id
const orgX=(await como(X,"select public.criar_organizacao('Empresa X','fornecedor') id"))[0].id

ok(await falha(()=>como(A,"select public.mentoria_salvar_grupo(null,'Turma','')")),'cliente comum não cria grupo de mentoria')
const g=(await como(M,"select public.mentoria_salvar_grupo(null,'Turma dezembro','Foco em pregões de material') id"))[0].id
ok(!!g,'master cria grupo')
await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgA])
await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgB])
await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgA])
ok((await db.query('select count(*)::int n from public.mentoria_membros where grupo_id=$1',[g])).rows[0].n===2,'inclui mentorados sem duplicar')
ok(await falha(()=>como(A,'select public.mentoria_definir_membro($1,$2,true)',[g,orgX])),'mentorado não inclui outra empresa')

const pncp='12345678000190-1-000123/2026'
const env=(await como(M,"select public.mentoria_enviar($1,'oportunidade','Pregão de notebooks','Bom encaixe para quem vende informática','/app/oportunidades/12345678000190/2026/123',$2,'{\"uf\":\"SP\"}') r",[g,pncp]))[0].r
ok(env.organizacoes===2,'aviso chega às duas empresas do grupo')
ok((await como(A,"select count(*)::int n from public.notificacoes where org_id=$1 and tipo='mentoria'",[orgA]))[0].n===1,'aviso entra no sino da empresa A')
const sino=(await como(A,'select public.central_notificacoes($1) r',[orgA]))[0].r
ok(sino.itens.some(i=>i.titulo==='Pregão de notebooks'&&i.link.startsWith('/app/mentoria#')),'central de notificações mostra o aviso com link para a mentoria')
ok(await falha(()=>como(M,"select public.mentoria_enviar($1,'oportunidade','x','y','',$2)",[g,'invalido'])),'número de controle PNCP inválido é recusado')
ok(await falha(()=>como(A,"select public.mentoria_enviar($1,'mensagem','Oi turma','texto')",[g])),'mentorado não envia aviso ao grupo')

ok((await como(X,'select count(*)::int n from public.mentoria_avisos'))[0].n===0,'empresa fora do grupo não vê os avisos')
ok((await como(X,'select count(*)::int n from public.mentoria_grupos'))[0].n===0,'empresa fora do grupo não vê o grupo')
ok((await como(A,'select count(*)::int n from public.mentoria_avisos'))[0].n===1,'mentorado vê os avisos do grupo')
ok((await como(A,'select count(*)::int n from public.mentoria_membros'))[0].n===1,'mentorado não vê quem são os outros mentorados')

// Desempenho: A lê o aviso, transforma em processo e ganha; B não faz nada.
await como(A,'select public.central_notificacoes_ler($1,$2,true)',[orgA,[]])
const emp=(await db.query("insert into public.empresas(org_id,razao_social,cnpj) values($1,'Empresa A Ltda','11222333000181') returning id",[orgA])).rows[0].id
await db.query("insert into public.processos(org_id,empresa_id,objeto,pncp_controle,etapa,valor_adjudicado) values($1,$2,'Notebooks',$3,'homologado',50000),($1,$2,'Outro','99999999000199-1-000001/2026','perdido',null)",[orgA,emp,pncp])
const painel=(await como(M,'select public.mentoria_painel() r'))[0].r
const membros=painel[0].membros
const a=membros.find(x=>x.org_id===orgA),b=membros.find(x=>x.org_id===orgB)
ok(a.avisos===1&&a.lidos===1&&b.lidos===0,'painel mostra quem leu o aviso')
ok(a.aproveitadas===1&&a.ganhos===1&&a.perdidos===1&&Number(a.valor_ganho)===50000,'desempenho conta oportunidade aproveitada, ganhos, perdas e valor ganho')
ok(b.processos===0,'empresa sem processos fica zerada')
ok(painel[0].avisos[0].entregues===2&&painel[0].avisos[0].lidos===1,'histórico de avisos mostra entregues e lidos')
ok(await falha(()=>como(A,'select public.mentoria_painel()')),'mentorado não abre o painel do mentor')

const minha=(await como(A,'select public.mentoria_minha($1) r',[orgA]))[0].r
ok(minha.length===1&&minha[0].avisos.length===1&&minha[0].eu.ganhos===1&&minha[0].media.participantes===2,'mentorado vê avisos, o próprio desempenho e a média do grupo')
ok(!JSON.stringify(minha).includes('Empresa B'),'mentorado não vê o nome dos colegas')
ok(await falha(()=>como(X,'select public.mentoria_minha($1)',[orgA])),'outra empresa não lê a mentoria de A')
ok((await como(X,'select public.mentoria_minha($1) r',[orgX]))[0].r.length===0,'empresa fora de grupos recebe lista vazia')

// Consultor como mentor: gere só os próprios grupos.
await db.query('insert into public.mentoria_mentores(user_id) values($1)',[C])
const gc=(await como(C,"select public.mentoria_salvar_grupo(null,'Grupo do consultor','') id"))[0].id
ok((await como(C,'select public.mentoria_painel() r'))[0].r.length===1,'consultor vê só o próprio grupo')
ok(await falha(()=>como(C,"select public.mentoria_enviar($1,'mensagem','Oi','')",[g])),'consultor não envia ao grupo de outro mentor')
ok((await como(M,'select public.mentoria_painel() r'))[0].r.length===2,'master vê todos os grupos')
await como(M,'select public.mentoria_salvar_grupo($1,$2,$3,false)',[g,'Turma dezembro',''])
ok(await falha(()=>como(M,"select public.mentoria_enviar($1,'mensagem','Oi','')",[g])),'grupo pausado não recebe avisos')
ok((await como(A,'select public.mentoria_minha($1) r',[orgA]))[0].r.length===0,'grupo pausado some para o mentorado')
await como(M,'select public.mentoria_excluir_grupo($1)',[gc])
ok((await db.query('select count(*)::int n from public.mentoria_grupos where id=$1',[gc])).rows[0].n===0,'master exclui grupo')
ok(!(await db.query("select has_function_privilege('anon','public.mentoria_minha(uuid)','execute') v")).rows[0].v,'visitante não consulta a mentoria')
console.log(n+' verificações da mentoria passaram');await db.close()
