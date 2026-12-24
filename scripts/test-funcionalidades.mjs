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
await db.exec('revoke insert, update, delete on public.mentoria_grupos, public.mentoria_membros, public.mentoria_avisos, public.mentoria_entregas, public.mentoria_agente, public.mentoria_metas, public.mentoria_agente_mensagens from authenticated')

let n=0;const ok=(v,m)=>{if(!v)throw Error(m);n++;console.log('PASS',m)}
const falha=async(f)=>{try{await f();return false}catch{return true}}
const M='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',A='11111111-1111-1111-1111-111111111111',B='22222222-2222-2222-2222-222222222222'
await db.query('insert into auth.users(id,email) values($1,$2),($3,$4),($5,$6)',[M,'m@t.com',A,'a@t.com',B,'b@t.com'])
await db.query('insert into public.platform_admins(user_id) values($1)',[M])
const q=async(sql,p=[])=>(await db.query(sql,p)).rows
async function como(uid,sql,params=[]){await db.query("select set_config('request.jwt.sub',$1,false)",[uid]);await db.exec('set role authenticated');try{return(await db.query(sql,params)).rows}finally{await db.exec('reset role')}}
const plano=async(org,p)=>{await db.exec('alter table public.organizations disable trigger user');await q('update public.organizations set plano=$1 where id=$2',[p,org]);await db.exec('alter table public.organizations enable trigger user')}
const orgA=(await como(A,"select public.criar_organizacao('Empresa A','fornecedor') id"))[0].id
const orgB=(await como(B,"select public.criar_organizacao('Empresa B','fornecedor') id"))[0].id
await plano(orgA,'profissional'); await plano(orgB,'essencial')
const ver=async(uid,org,id)=>(await como(uid,'select public.modulos_da_org($1) r',[org]))[0].r[id]

// Por plano: só quem paga o Profissional vê.
await como(M,"select public.admin_salvar_modulo('agentes','teste','{}',array['profissional'])")
ok(await ver(A,orgA,'agentes')==='liberado','plano marcado libera')
ok(await ver(B,orgB,'agentes')==='oculto','plano não marcado não vê')
ok((await q('select licitaflow_sentinela.agentes_liberados($1) v',[orgA]))[0].v===true&&(await q('select licitaflow_sentinela.agentes_liberados($1) v',[orgB]))[0].v===false,'agentes seguem a mesma regra')
ok(await falha(()=>como(M,"select public.admin_salvar_modulo('agentes','teste','{}',array['plano-que-nao-existe'])")),'plano inexistente é recusado')

// Cliente a cliente: B pagou à parte.
await como(M,"select public.admin_modulo_cliente('agentes',$1,true)",[orgB])
ok(await ver(B,orgB,'agentes')==='liberado','liberar um cliente que pagou')
await como(M,"select public.admin_salvar_modulo('agentes','teste',$1)",[(await q("select orgs_teste from public.plataforma_modulos where id='agentes'"))[0].orgs_teste])
ok((await q("select planos from public.plataforma_modulos where id='agentes'"))[0].planos.join()==='profissional','salvar sem planos mantém os planos')
// Bloquear A, que tem o plano: os demais do plano continuam.
const orgC=(await como(B,"select public.criar_organizacao('Empresa C','fornecedor') id"))[0].id
await plano(orgC,'profissional')
await como(M,"select public.admin_modulo_cliente('agentes',$1,false)",[orgA])
ok(await ver(A,orgA,'agentes')==='oculto'&&await ver(B,orgC,'agentes')==='liberado'&&await ver(B,orgB,'agentes')==='liberado','bloquear um cliente do plano mantém os outros')

// Oculto → liberar um cliente vira "por plano ou cliente".
await como(M,"select public.admin_modulo_cliente('pregao-ao-vivo',$1,true)",[orgA])
ok(await ver(A,orgA,'pregao-ao-vivo')==='liberado'&&await ver(B,orgB,'pregao-ao-vivo')==='oculto','módulo oculto liberado só para um cliente')
ok((await q('select licitaflow_pav.liberado($1) v',[orgA]))[0].v===true,'Pregão ao Vivo segue a mesma regra')
// Liberado para todos → bloquear um mantém os demais.
await como(M,"select public.admin_salvar_modulo('processos','liberado','{}')")
await como(M,"select public.admin_modulo_cliente('processos',$1,false)",[orgB])
ok(await ver(B,orgB,'processos')==='oculto'&&await ver(A,orgA,'processos')==='liberado','bloquear um cliente de algo liberado para todos')
ok(await falha(()=>como(A,"select public.admin_modulo_cliente('processos',$1,true)",[orgA])),'cliente não se libera sozinho')
ok(Array.isArray((await como(M,'select public.admin_modulos() r'))[0].r.agentes.planos),'painel do master lê os planos')

// "Saúde financeira do órgão" nasce configurada, com a mesma liberação dos Agentes de IA, sem sobrescrever o master.
const T='recurso-agente-termometro',sqlT=readFileSync('supabase/migrations/20261223140000_saude_financeira_funcionalidade.sql','utf8')
const regs=async()=>(await como(M,'select public.admin_modulos() r'))[0].r
ok((await regs())[T]?.estado==='em_breve','saúde financeira já vem configurada no master')
await q('delete from public.plataforma_modulos where id=$1',[T]);await db.exec(sqlT)
const [ag,te]=[(await regs()).agentes,(await regs())[T]]
ok(['estado','planos','orgs_teste'].every((k)=>JSON.stringify(ag[k])===JSON.stringify(te[k])),'saúde financeira copia estado, planos e clientes dos agentes')
ok(await ver(B,orgB,T)==='liberado'&&await ver(A,orgA,T)==='oculto','saúde financeira abre só para quem tem os agentes')
await como(M,"select public.admin_salvar_modulo($1,'oculto','{}')",[T]);await db.exec(sqlT)
ok((await regs())[T].estado==='oculto','rodar de novo mantém a escolha do master')

// Mercados especializados seguem as mesmas opções (funcionalidade "mercado-<id>").
const cat=async(uid,org,id)=>(await como(uid,'select public.mercados_catalogo($1) r',[org]))[0].r.find((x)=>x.id===id)
ok((await q("select estado from public.plataforma_modulos where id='mercado-imoveis'"))[0]?.estado==='oculto','mercado oculto vira funcionalidade oculta')
ok(!(await cat(A,orgA,'imoveis')),'mercado oculto não aparece na vitrine')
await como(M,"select public.admin_salvar_modulo('mercado-imoveis','teste','{}',array['profissional'])")
ok((await q("select ativo from public.mercados_modulos where id='imoveis'"))[0].ativo===true,'Plano/cliente mostra o mercado')
ok((await cat(A,orgA,'imoveis'))?.acesso===true,'plano marcado abre o mercado sem comprar')
ok((await cat(B,orgB,'imoveis'))?.acesso===false&&(await cat(B,orgB,'imoveis'))?.estado==='teste','outro plano vê na vitrine sem acesso')
await como(M,"select public.admin_modulo_cliente('mercado-imoveis',$1,true)",[orgB])
ok((await cat(B,orgB,'imoveis'))?.acesso===true,'cliente escolhido abre o mercado')
await como(M,"select public.admin_salvar_modulo('mercado-imoveis','em_breve','{}')")
ok((await cat(A,orgA,'imoveis'))?.estado==='em_breve'&&(await cat(A,orgA,'imoveis'))?.acesso===false,'em breve aparece sem abrir')
await q("update public.mercados_modulos set preco_centavos=9900,venda_ativa=true where id='imoveis'")
ok(await falha(()=>como(A,"select public.mercado_comprar($1,'imoveis')",[orgA])),'em breve não vende')
await como(M,"select public.admin_salvar_modulo('mercado-imoveis','liberado','{}')")
ok((await cat(B,orgB,'imoveis'))?.acesso===true&&(await cat(A,orgA,'imoveis'))?.acesso===true,'liberado abre para todos')
await como(M,"select public.admin_salvar_modulo('mercado-imoveis','oculto','{}')")
ok((await q("select ativo,venda_ativa from public.mercados_modulos where id='imoveis'")).every((r)=>!r.ativo&&!r.venda_ativa),'oculto esconde e desliga a venda')
await como(M,`select public.admin_salvar_mercado('{"id":"maquinas-agricolas-e-implementos","nome":"Máquinas","termos":"maquina","ativo":true}')`)
ok((await q("select estado from public.plataforma_modulos where id='mercado-maquinas-agricolas-e-implementos'"))[0]?.estado==='teste','mercado novo entra nas funcionalidades')
ok((await como(M,'select public.admin_mercados() r'))[0].r.modulos.find((x)=>x.id==='imoveis').estado==='oculto','master de mercados lê o estado')
console.log(n+' verificações de funcionalidades passaram');await db.close()
