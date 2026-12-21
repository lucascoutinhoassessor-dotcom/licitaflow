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


let n=0;const ok=(v,m)=>{if(!v)throw Error(m);n++;console.log('PASS',m)}
const U1='11111111-1111-1111-1111-111111111111',U2='22222222-2222-2222-2222-222222222222',U3='33333333-3333-3333-3333-333333333333';
await db.query('insert into auth.users(id,email) values($1,$2),($3,$4),($5,$6)',[U1,'a@t.com',U2,'b@t.com',U3,'c@t.com']);
async function como(uid,sql,params=[]){await db.query("select set_config('request.jwt.sub',$1,false)",[uid]);await db.exec('set role authenticated');try{return(await db.query(sql,params)).rows}finally{await db.exec('reset role')}}
const org=(await como(U1,"select public.criar_organizacao('Cliente A','fornecedor') id"))[0].id;
const outra=(await como(U2,"select public.criar_organizacao('Cliente B','fornecedor') id"))[0].id;
await db.query("insert into public.memberships(org_id,user_id,papel) values($1,$2,'membro')",[org,U3]);
await db.exec("update public.memberships set created_at=now()-interval '100 days'");
const aviso=(await db.query("insert into public.plataforma_avisos(titulo,texto,org_id,ativo,publicar_em) values('Comunicado real','Texto',$1,true,now()-interval '1 day') returning id",[org])).rows[0].id;
await db.query("insert into public.plataforma_avisos(titulo,texto,org_id,ativo,publicar_em) values('Teste arquivado','Texto',$1,false,now()),('Futuro','Texto',$1,true,now()+interval '1 day')",[org]);
await db.query("insert into public.notificacoes(org_id,user_id,tipo,titulo,mensagem,created_at) select $1,$2,'ia','IA '||x,'Atividade real',now()-x*interval '1 minute' from generate_series(1,55)x",[org,U1]);
const broadcast=(await db.query("insert into public.notificacoes(org_id,tipo,titulo) values($1,'lembrete','Prazo para toda organização') returning id",[org])).rows[0].id;
const alheia=(await db.query("insert into public.notificacoes(org_id,user_id,tipo,titulo) values($1,$2,'ia','Privada de B') returning id",[outra,U2])).rows[0].id;
const consultar=async(uid=U1,o=org,pg=1,so=false)=>(await como(uid,'select public.central_notificacoes($1,$2,$3) r',[o,pg,so]))[0].r;
let r=await consultar();ok(r.total===57&&r.naoLidas===57&&r.itens.length===20,'central e sino contam todas as 57 notificações, sem truncar no limite de 20');
ok((await consultar(U1,org,3)).itens.some(x=>x.id===aviso)&&r.itens.some(x=>x.id===broadcast),'lista reúne comunicado e mensagem da organização');
ok((await consultar(U1,org,3)).itens.length===17,'paginação alcança as demais mensagens de IA');
ok(!(await consultar()).itens.some(x=>x.titulo==='Teste arquivado'||x.titulo==='Futuro'||x.id===alheia),'arquivados, futuros e mensagens alheias ficam fora');
let negado=false;try{await consultar(U2,org)}catch{negado=true}ok(negado,'outra organização não consulta a central');
const ler=async(uid,itens=[],todas=false,o=org)=>(await como(uid,'select public.central_notificacoes_ler($1,$2,$3) n',[o,itens,todas]))[0].n;
ok(await ler(U1,[{tipo:'mensagem',id:alheia}])===0,'não marca mensagem de outro cliente usando ID conhecido');
ok(await ler(U1,[{tipo:'mensagem',id:broadcast}])===1,'leitura do aviso da organização é registrada para a pessoa');
ok((await consultar()).naoLidas===56&&(await consultar(U3)).naoLidas===2,'ler comunicado coletivo não marca como lido para outro membro');
const item=(await consultar()).itens.find(x=>x.tipo==='mensagem'&&!x.lida);
ok(await ler(U1,[item])===1&&await ler(U1,[item])===0,'marcar um item é idempotente');
ok((await consultar()).naoLidas===55&&(await consultar()).total===57,'histórico mantém lidas e contador cai apenas uma vez');
ok((await consultar(U1,org,1,true)).total===55,'filtro de não lidas usa a mesma base do sino');
ok(await ler(U1,[],true)===55,'marcar todas alcança itens fora da página atual');
r=await consultar();ok(r.naoLidas===0&&r.total===57&&r.itens.every(x=>x.lida),'histórico continua acessível depois de ler todas');
ok((await consultar(U2,outra)).naoLidas===1,'marcar todas não altera outra organização');
await db.query("insert into public.notificacoes(org_id,user_id,tipo,titulo,created_at) values($1,$2,'ia','Aviso antigo',now()-interval '45 days')",[org,U1]);
ok((await consultar()).naoLidas===1,'aviso antigo não desaparece apenas por ultrapassar 30 dias');
negado=false;try{await como(U1,"insert into public.notificacao_leituras(notificacao_id,user_id) values($1,$2)",[alheia,U1])}catch{negado=true}ok(negado,'RLS bloqueia recibo para mensagem de outro cliente');
ok(!(await db.query("select has_function_privilege('anon','public.central_notificacoes(uuid,integer,boolean)','execute') v")).rows[0].v,'visitante não consulta notificações');
console.log(n+' verificações da central de notificações passaram');await db.close();
