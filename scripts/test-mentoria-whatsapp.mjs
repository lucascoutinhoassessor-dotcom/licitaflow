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
const orgA=(await como(A,"select public.criar_organizacao('Empresa A','fornecedor') id"))[0].id
const orgB=(await como(B,"select public.criar_organizacao('Empresa B','fornecedor') id"))[0].id
await q("update public.organizations set plano='profissional'")
const g=(await como(M,"select public.mentoria_salvar_grupo(null,'Turma','') id"))[0].id
await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgA]); await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgB])
await q("update public.mentoria_membros set entrou_em='2026-11-01'")
const token=(await q('select token from licitaflow_lembretes.config'))[0].token

// Grupo criado à mão: o mentor cola o link de convite.
await como(M,'select public.mentoria_definir_whatsapp($1,$2,$3)',[g,orgB,'https://chat.whatsapp.com/Manual123?mode=r'])
ok((await q('select whatsapp_convite c from public.mentoria_membros where org_id=$1',[orgB]))[0].c==='https://chat.whatsapp.com/Manual123','link manual salvo sem o final ?…')
ok(await falha(()=>como(M,'select public.mentoria_definir_whatsapp($1,$2,$3)',[g,orgB,'https://exemplo.com/x'])),'link que não é do WhatsApp é recusado')
ok(await falha(()=>como(A,'select public.mentoria_definir_whatsapp($1,$2,null)',[g,orgA])),'mentorado não muda o link')
ok((await q("select count(*)::int n from public.mentoria_whatsapp_envios where org_id=$1",[orgB]))[0].n===0,'grupo manual não entra na fila automática')
// Sem a Z-API ligada nada entra na fila.
await como(M,"select public.mentoria_enviar($1,'dica','Dica 1','Leia o edital inteiro')",[g])
ok((await q('select count(*)::int n from public.mentoria_whatsapp_envios'))[0].n===0,'Z-API desligada: nada vai para a fila')

// Liga a Z-API e cria o grupo só da empresa A.
await q("update public.notificacoes_config set zapi_ativo=true, zapi_instancia='3D1234ABCD', zapi_token_cifrado='v1:x'")
ok(await falha(()=>q("update public.mentoria_membros set whatsapp_grupo_id='abc' where org_id=$1",[orgA])),'id de grupo inválido é recusado')
await q("update public.mentoria_membros set whatsapp_grupo_id='120363019502650977-group', whatsapp_convite='https://chat.whatsapp.com/AbC123' where org_id=$1",[orgA])
const av=(await como(M,"select public.mentoria_enviar($1,'oportunidade','Pregão de notebooks','Propostas até sexta','/app/oportunidades/1') r",[g]))[0].r
const fila=await q('select * from public.mentoria_whatsapp_envios')
ok(fila.length===1&&fila[0].org_id===orgA&&fila[0].origem==='aviso','aviso do mentor vai só para a empresa que tem grupo')
ok(fila[0].texto.startsWith('*Pregão de notebooks*\nPropostas até sexta')&&fila[0].texto.endsWith('https://licitaforce.com.br/app/oportunidades/1'),'texto com título em negrito e link completo')
ok(fila[0].ref===av.aviso,'fila ligada ao aviso')

// Mensagem do assistente publicada também vai ao grupo.
await q("insert into public.usuario_aparelhos(user_id,aparelho,ultimo_acesso_em) values($1,'computador-1','2026-11-01')",[A])
const r=(await como(M,'select public.mentoria_agente_rodar($1) r',[g]))[0].r
ok(r.mensagens>=1,'rodar agora gera as cobranças na hora (qualquer horário)')
ok((await q("select count(*)::int n from public.mentoria_whatsapp_envios where origem='agente' and org_id=$1",[orgA]))[0].n===1,'cobrança do assistente entra no grupo da empresa')
ok((await q("select count(*)::int n from public.mentoria_whatsapp_envios where org_id=$1",[orgB]))[0].n===0,'empresa sem grupo não entra na fila')
ok(await falha(()=>como(A,'select public.mentoria_agente_rodar($1)',[g])),'mentorado não roda o assistente')

// Canal do grupo desligado no assistente.
await como(M,`select public.mentoria_agente_salvar($1,'{"canal_grupo_whatsapp":false}')`,[g])
ok((await q('select canal_grupo_whatsapp v from public.mentoria_agente where grupo_id=$1',[g]))[0].v===false,'mentor desliga o canal do grupo')

// Entrega pela Vercel: lote reservado, sucesso e falhas com nova tentativa.
ok(await falha(()=>q("select public.mentoria_whatsapp_lote('errado')")),'token errado não lê a fila')
const lote=(await q('select public.mentoria_whatsapp_lote($1) r',[token]))[0].r
ok(lote.length===2&&lote.every(x=>x.grupo==='120363019502650977-group'),'lote traz texto e id do grupo')
ok((await q('select public.mentoria_whatsapp_lote($1) r',[token]))[0].r.length===0,'mensagem reservada não sai duas vezes')
await q('select public.mentoria_whatsapp_concluir($1,$2,true)',[token,lote[0].id])
await q("select public.mentoria_whatsapp_concluir($1,$2,false,'desconectado')",[token,lote[1].id])
const st=await q('select id,status,erro,tentativas from public.mentoria_whatsapp_envios order by status')
ok(st.find(x=>x.id===lote[0].id).status==='enviada','sucesso marca enviada')
const f=st.find(x=>x.id===lote[1].id)
ok(f.status==='pendente'&&f.erro==='desconectado','falha volta para a fila com o motivo')
for(let i=0;i<2;i++){await q("update public.mentoria_whatsapp_envios set proxima_em=now()-interval '1 minute' where id=$1",[f.id]);await q('select public.mentoria_whatsapp_lote($1)',[token]);await q("select public.mentoria_whatsapp_concluir($1,$2,false,'desconectado')",[token,f.id])}
ok((await q('select status from public.mentoria_whatsapp_envios where id=$1',[f.id]))[0].status==='erro','depois de 3 tentativas fica como erro')

// Quem vê o quê.
ok((await como(M,'select count(*)::int n from public.mentoria_whatsapp_envios'))[0].n===2,'mentor vê a fila do grupo')
ok((await como(A,'select count(*)::int n from public.mentoria_whatsapp_envios'))[0].n===0,'mentorado não vê a fila')
ok((await como(A,'select whatsapp_convite from public.mentoria_membros where org_id=$1',[orgA]))[0].whatsapp_convite.startsWith('https://chat.whatsapp.com/'),'mentorado vê o convite do grupo da empresa')
// O teste concede tudo a authenticated no começo; volta às permissões da migração.
await db.exec('revoke all on public.notificacoes_config from authenticated; grant select (id, ativo, zapi_ativo, zapi_instancia, zapi_telefone_mentor, zapi_testado_em) on public.notificacoes_config to authenticated')
ok(await falha(()=>como(M,'select zapi_token_cifrado from public.notificacoes_config')),'token da Z-API não sai pelo navegador')
ok((await como(M,'select zapi_ativo from public.notificacoes_config'))[0].zapi_ativo===true,'master vê se a Z-API está ligada')
ok(await falha(()=>q("update public.notificacoes_config set zapi_token_cifrado=null")),'Z-API ligada exige instância e token')
await q('select licitaflow_mentoria.disparar()')
ok(true,'agendador roda com a fila (sem pg_net nos testes)')
console.log(n+' verificações dos grupos de WhatsApp da mentoria passaram');await db.close()
