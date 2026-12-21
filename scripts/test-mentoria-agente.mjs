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
ok((await q('select count(*)::int n from public.mentoria_agente where grupo_id=$1',[g]))[0].n===1,'todo grupo novo nasce com o agente ligado')
await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgA]); await como(M,'select public.mentoria_definir_membro($1,$2,true)',[g,orgB])
await q("update public.mentoria_membros set entrou_em='2026-11-01'")

// Quarta-feira 09/12/2026, 12h em Brasília.
const AGORA='2026-12-09 12:00:00-03'
await q("insert into public.push_inscricoes(user_id,endpoint,p256dh,auth) values($1,'https://fcm.googleapis.com/a','p','k')",[A])
await q("insert into public.usuario_aparelhos(user_id,aparelho,ultimo_acesso_em) values($1,'computador-1','2026-12-09 08:00:00-03')",[A])
const emp=(await q("insert into public.empresas(org_id,razao_social,cnpj) values($1,'Empresa A Ltda','11222333000181') returning id",[orgA]))[0].id
// Oportunidade do mentor enviada há 2 dias, propostas até 14/12.
const env=(await como(M,"select public.mentoria_enviar($1,'oportunidade','Pregão de notebooks','','/app/oportunidades/12345678000190/2026/123','12345678000190-1-000123/2026','{\"abertura\":\"2026-12-14T10:00:00\"}') r",[g]))[0].r
await q("update public.mentoria_avisos set created_at='2026-12-07 10:00:00-03' where id=$1",[env.aviso])
// A: disputa amanhã cedo (urgente) e dois processos novos nesta semana.
await q(`insert into public.processos(org_id,empresa_id,objeto,etapa,data_abertura,created_at,updated_at) values
  ($1,$2,'Material de limpeza','disputa','2026-12-10 09:00:00-03','2026-12-08 10:00:00-03','2026-12-08 10:00:00-03'),
  ($1,$2,'Cadeiras','analise',null,'2026-12-08 11:00:00-03','2026-12-08 11:00:00-03')`,[orgA,emp])
// Meta: 2 processos novos na semana (A bateu; B não).
await como(M,"select public.mentoria_meta_salvar($1,'Dois processos novos','processos',2,'semana')",[g])
ok((await q("select count(*)::int n from public.mentoria_avisos where grupo_id=$1 and tipo='meta'",[g]))[0].n===1,'criar a meta avisa o grupo')
ok(await falha(()=>como(A,"select public.mentoria_meta_salvar($1,'x','processos',2,'semana')",[g])),'mentorado não cria meta')

const total=(await q('select licitaflow_mentoria.preparar($1,true) n',[AGORA]))[0].n
ok(total===2,'rodada do horário gera uma mensagem para cada empresa')
const msgA=(await q('select * from public.mentoria_agente_mensagens where org_id=$1',[orgA]))[0]
const chavesA=msgA.itens.map(i=>i.chave)
ok(chavesA[0]==='disputa_proxima'&&chavesA.includes('oportunidade_parada')&&chavesA.includes('meta_batida'),'A: disputa primeiro, oportunidade parada e parabéns pela meta')
ok(!chavesA.includes('inatividade'),'A acessou hoje: sem cobrança de inatividade')
ok(msgA.status==='enviada'&&msgA.titulo.startsWith('Assistente do grupo:')&&msgA.texto.includes('• '),'mensagem consolidada e publicada sem IA')
ok(msgA.texto.includes('14/12 às 10:00'),'prazo da oportunidade no horário de Brasília')
const msgB=(await q('select * from public.mentoria_agente_mensagens where org_id=$1',[orgB]))[0]
const chavesB=msgB.itens.map(i=>i.chave)
ok(chavesB.includes('meta_pendente')&&chavesB.includes('inatividade')&&chavesB.includes('oportunidade_parada'),'B: meta pendente na quarta, inatividade e oportunidade parada')
ok(msgB.texto.includes('Faltam 2'),'meta mostra quanto falta')
ok((await q("select count(*)::int n from public.notificacoes where org_id=$1 and tipo='mentoria' and titulo like 'Assistente%'",[orgA]))[0].n===1,'mensagem do agente entra no sino')
const envA=(await q("select canal from public.notificacoes_envios where user_id=$1 and origem='mentoria' order by canal",[A])).map(r=>r.canal)
const envB=(await q("select canal from public.notificacoes_envios where user_id=$1 and origem='mentoria' order by canal",[B])).map(r=>r.canal)
ok(envA.join()==='email_whatsapp,push'&&envB.join()==='email_whatsapp','fila: push para quem tem aparelho e WhatsApp + e-mail para todos')

ok((await q('select licitaflow_mentoria.preparar($1,true) n',[AGORA]))[0].n===0,'rodar de novo no mesmo dia não repete nada')
// Na hora seguinte (fora do horário do grupo) só entram urgentes novas.
await q(`insert into public.processos(org_id,empresa_id,objeto,etapa,data_limite_proposta,created_at,updated_at) values($1,$2,'Toner','analise','2026-12-10 18:00:00-03','2026-12-09 12:30:00-03','2026-12-09 12:30:00-03')`,[orgA,emp])
await q("update public.mentoria_agente set hora=9")
ok((await q("select licitaflow_mentoria.preparar('2026-12-09 13:00:00-03') n"))[0].n===1,'rodada de hora em hora pega a urgência nova')
const urg=(await q('select itens from public.mentoria_agente_mensagens where org_id=$1 order by created_at desc limit 1',[orgA]))[0].itens
ok(urg.length===1&&urg[0].chave==='proposta_prazo','só a proposta com prazo curto, sem repetir as do dia')
ok((await q("select licitaflow_mentoria.preparar('2026-12-09 22:00:00-03',true) n"))[0].n===0,'à noite o agente não manda nada')

// Preferências: quem desligou o canal de reserva só recebe o push.
await q("insert into public.push_agentes_preferencias(user_id,canal_reserva) values($1,false) on conflict (user_id) do update set canal_reserva=false",[A])
await q("insert into public.documentos(org_id,nome,categoria,validade) values($1,'Certidão FGTS','certidao','2026-12-12')",[orgA])
await q("update public.mentoria_agente set cobrar_metas=false, cobrar_oportunidades=false, cobrar_inatividade=false, parabenizar=false")
ok((await q("select licitaflow_mentoria.preparar('2026-12-10 09:00:00-03') n"))[0].n===1,'documento vencendo entra na rodada do horário')
const ult=(await q('select id from public.mentoria_agente_mensagens where org_id=$1 order by created_at desc limit 1',[orgA]))[0].id
ok((await q("select canal from public.notificacoes_envios where refs @> array[$1]",[ult])).map(r=>r.canal).join()==='push','quem desligou WhatsApp/e-mail recebe só o push')

// IA redige: fica como rascunho; a Vercel publica com o texto novo; sem resposta em 30 min sai o texto pronto.
await como(M,`select public.mentoria_agente_salvar($1,'{"ia_redigir":true,"cobrar_inatividade":true}')`,[g])
await q("update public.usuario_aparelhos set ultimo_acesso_em='2026-11-01'")
ok((await q("select licitaflow_mentoria.preparar('2026-12-12 15:00:00-03',true) n"))[0].n===2,'com IA a rodada gera rascunhos')
ok((await q("select count(*)::int n from public.mentoria_agente_mensagens where status='rascunho'"))[0].n===2&&(await q("select count(*)::int n from public.notificacoes_envios where origem='mentoria' and created_at>now()-interval '1 second' and refs @> array[(select id::text from public.mentoria_agente_mensagens where status='rascunho' limit 1)]"))[0].n===0,'rascunho não vai para o sino nem para a fila')
const token=(await q('select token from licitaflow_lembretes.config'))[0].token
const rasc=(await q('select public.mentoria_agente_rascunhos($1) r',[token]))[0].r
ok(rasc.length===2&&rasc[0].empresa&&rasc[0].itens.length>0,'Vercel recebe os rascunhos com empresa e itens')
ok(await falha(()=>q("select public.mentoria_agente_rascunhos('errado')")),'token errado não lê rascunhos')
await q('select public.mentoria_agente_publicar($1,$2,$3,$4)',[token,rasc[0].id,'Bora, Empresa!','Texto da IA'])
const pub=(await q('select * from public.mentoria_agente_mensagens where id=$1',[rasc[0].id]))[0]
ok(pub.status==='enviada'&&pub.redigida_por_ia&&pub.texto==='Texto da IA','publica o texto da IA')
const velhos=(await q("update public.mentoria_agente_mensagens set created_at=now()-interval '31 minutes' where status='rascunho' returning id")).map((r)=>r.id)
await q('select licitaflow_mentoria.disparar()')
// disparar() também roda a rodada da hora real (now()): em horário comercial ela cria rascunhos novos. Confere só os antigos.
ok(velhos.length>0&&(await q("select count(*)::int n from public.mentoria_agente_mensagens where status='rascunho' and id=any($1::uuid[])",[velhos]))[0].n===0,'sem resposta da IA em 30 min sai o texto pronto')

// Painéis usam now(), ao contrário das rodadas acima que recebem AGORA.
// Nesta etapa, deixa dois processos no período vigente e um fora dele.
await q(`update public.processos set created_at=case
  when objeto in ('Material de limpeza', 'Cadeiras') then now()
  else licitaflow_mentoria.inicio_periodo('semana', now()) - interval '1 day'
end where org_id=$1`,[orgA])
const painel=(await como(M,'select public.mentoria_agente_painel($1) r',[g]))[0].r
ok(painel.config.ia_redigir===true&&painel.metas.length===1&&painel.mensagens.length>=5,'mentor vê configuração, metas e tudo o que o agente mandou')
ok(painel.metas[0].empresas.find(e=>e.org_id===orgA).feito===2,'andamento da meta por empresa')
ok(await falha(()=>como(A,'select public.mentoria_agente_painel($1)',[g])),'mentorado não abre o painel do agente')
const minhas=(await como(B,'select public.mentoria_minhas_metas($1) r',[orgB]))[0].r
ok(minhas.length===1&&minhas[0].feito===0&&minhas[0].alvo===2,'mentorado vê as metas e o próprio andamento')
ok((await como(B,'select count(*)::int n from public.mentoria_agente_mensagens'))[0].n>0&&(await como(B,'select count(*)::int n from public.mentoria_agente_mensagens where org_id=$1',[orgA]))[0].n===0,'mentorado vê só as mensagens da própria empresa')
const meta=(await q('select id from public.mentoria_metas limit 1'))[0].id
await como(M,'select public.mentoria_meta_encerrar($1)',[meta])
ok((await como(B,'select public.mentoria_minhas_metas($1) r',[orgB]))[0].r.length===0,'meta encerrada sai da tela do mentorado')
await como(M,`select public.mentoria_agente_salvar($1,'{"ativo":false}')`,[g])
ok((await q("select licitaflow_mentoria.preparar('2026-12-16 09:00:00-03',true) n"))[0].n===0,'agente desligado não cobra')
ok(!(await q("select has_function_privilege('authenticated','licitaflow_mentoria.preparar(timestamptz,boolean,uuid)','execute') v"))[0].v,'cliente não dispara o agente')
console.log(n+' verificações do agente da mentoria passaram');await db.close()
