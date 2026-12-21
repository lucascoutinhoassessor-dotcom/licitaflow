// Ensaia a IA do próprio cliente (migration 20261127220000) num Postgres em memória.
// Uso: node scripts/test-ia-chave.mjs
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
const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222', U3 = '33333333-3333-3333-3333-333333333333'
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'a@t.com'), ('${U2}', 'b@t.com'), ('${U3}', 'c@t.com')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec(`reset role; select set_config('request.jwt.sub', '', false);`) }
}
const falha = async (uid, sql, params) => { try { await como(uid, sql, params); return false } catch (e) { return e.message } }




const org=(await como(U1,`select public.criar_organizacao('Org A','fornecedor') id`))[0].id
const outra=(await como(U2,`select public.criar_organizacao('Org B','fornecedor') id`))[0].id
const emp=(await como(U1,`insert into public.empresas(org_id,cnpj,razao_social) values($1,'12345678000190','Empresa A') returning id`,[org]))[0].id
const proc=(await como(U1,`insert into public.processos(org_id,empresa_id,objeto,numero,uasg) values($1,$2,'Papel','90012/2026','158419') returning id`,[org,emp]))[0].id
await db.query(`insert into public.plataforma_modulos(id,estado) values('pregao-ao-vivo','liberado')`)
const sessao=(await como(U1,`insert into public.pav_sessoes(org_id,processo_id,portal,chave) values($1,$2,'comprasgov','15841905900122026') returning id`,[org,proc]))[0].id
await como(U1,`insert into public.push_inscricoes(user_id,endpoint,p256dh,auth) values($1,'https://push.exemplo/1','p','a'),($1,'https://push.exemplo/2','p','a')`,[U1])
const ev=(await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao,prazo) values($1,$2,'convocacao','Pregoeiro','Convoco a empresa a enviar documentos.','chat-nova-001',now()+interval '2 hours') returning id`,[org,sessao]))[0].id
ok((await como(U1,`select * from public.processo_eventos where processo_id=$1 and dados->>'tipo'='chat_conector'`,[proc])).length===1,'convocação capturada entra na linha do tempo')
ok((await como(U1,`select * from public.notificacoes where org_id=$1 and tipo='sentinela'`,[org])).length===1,'sino recebe alerta mesmo sem envio push confirmado')
ok((await como(U2,'select * from public.processo_eventos')).length===0,'chat privado não vaza para outra organização')
ok((await db.query('select count(*)::int n from licitaflow_sentinela.chat_push')).rows[0].n===2,'fila individual por aparelho')
ok(!!await falha(U2,'select public.sentinela_canais($1)',[org]),'outra organização não lê canais privados')
ok(!!await falha(U1,`select public.sentinela_chat_retirar('invalido')`),'cliente não retira fila privada')
const token=(await db.query('select token from licitaflow_sentinela.config')).rows[0].token
await db.exec('set role service_role')
const lote=(await db.query('select public.sentinela_chat_retirar($1) r',[token])).rows[0].r
ok(lote.length===2,'serviço autorizado retira os destinos')
ok((await db.query('select public.sentinela_chat_retirar($1) r',[token])).rows[0].r.length===0,'lease impede envio concorrente')
await db.query('select public.sentinela_chat_concluir($1,$2,$3,201)',[token,lote[0].id,lote[1].reserva])
await db.exec('reset role')
ok((await db.query('select count(*)::int n from licitaflow_sentinela.chat_push where enviado_em is not null')).rows[0].n===0,'reserva errada não confirma envio')
await db.exec('set role service_role')
await db.query('select public.sentinela_chat_concluir($1,$2,$3,201)',[token,lote[0].id,lote[0].reserva])
await db.query('select public.sentinela_chat_concluir($1,$2,$3,503)',[token,lote[1].id,lote[1].reserva])
await db.exec('reset role')
ok((await db.query('select count(*)::int n from licitaflow_sentinela.chat_push where enviado_em is not null')).rows[0].n===1,'sucesso é confirmado por aparelho; falha continua pendente')
await como(U1,`insert into public.push_agentes_preferencias(user_id,sentinela) values($1,false)`,[U1])
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'convocacao','Pregoeiro','Nova convocação.','chat-nova-002')`,[org,sessao])
ok((await db.query('select count(*)::int n from licitaflow_sentinela.chat_push')).rows[0].n===2,'preferência desligada impede novas filas')

// Vigia do chat: sessão só de leitura, fora do limite do plano, avisa mesmo sem processo vinculado.
await como(U1,`update public.push_agentes_preferencias set sentinela=true where user_id=$1`,[U1])
const vig=(await como(U1,`insert into public.pav_sessoes(org_id,portal,chave,titulo,situacao) values($1,'comprasgov','99999905900052026','UASG 999999 · Pregão 5/2026','vigia') returning id,processo_id`,[org]))[0]
ok(vig.processo_id===null,'vigia aceita compra que ainda não tem processo no LicitaForce')
const antesN=(await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'mensagem','Pregoeiro','Srs. licitantes, a sessão será retomada às 14h.','vigia-001')`,[org,vig.id])
const nv=(await db.query(`select * from public.notificacoes where org_id=$1 order by created_at desc, id desc`,[org])).rows
ok(nv.length===antesN+1&&nv.some(x=>x.link==='/app/pregao-ao-vivo'&&x.mensagem.startsWith('UASG 999999')),'mensagem do pregoeiro sem processo avisa no sino e leva ao Pregão ao Vivo')
ok((await db.query(`select count(*)::int n from licitaflow_sentinela.chat_push f join public.pav_eventos e on e.id=f.evento_id where e.impressao='vigia-001'`)).rows[0].n===2,'vigia gera push para cada aparelho')
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao,quando) values($1,$2,'convocacao','Pregoeiro','Convocação antiga.','vigia-002',now()-interval '3 hours')`,[org,vig.id])
ok((await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n===antesN+1,'histórico antigo da primeira leitura não avisa')
await como(U1,`update public.pav_sessoes set situacao='pausada' where id=$1`,[vig.id])
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'convocacao','Pregoeiro','Convoco a empresa.','vigia-003')`,[org,vig.id])
ok((await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n===antesN+1,'sessão pausada pelo usuário não avisa')
const proc2=(await como(U1,`insert into public.processos(org_id,empresa_id,objeto,numero,uasg,monitorar) values($1,$2,'Cadeiras','90007/2026','777777',false) returning id`,[org,emp]))[0].id
const pc=(await como(U1,`insert into public.pav_computadores(org_id,nome) values($1,'Escritório') returning id`,[org]))[0].id
const vig2=(await como(U1,`insert into public.pav_sessoes(org_id,portal,chave,situacao,computador_id) values($1,'comprasgov','77777705900072026','vigia',$2) returning id,processo_id`,[org,pc]))[0]
ok(vig2.processo_id===proc2,'vigia liga a compra ao processo pela UASG e número')
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'convocacao','Pregoeiro','Convoco a empresa.','vigia-004')`,[org,vig2.id])
ok((await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n===antesN+1,'processo com monitoramento desligado não avisa')
await como(U1,`update public.processos set monitorar=true where id=$1`,[proc2])
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'convocacao','Pregoeiro','Convoco a empresa a enviar a proposta.','vigia-005')`,[org,vig2.id])
ok((await como(U1,`select * from public.processo_eventos where processo_id=$1 and dados->>'vigia'='true'`,[proc2])).length===1,'mensagem lida pelo vigia entra no histórico do processo')
const canais=(await como(U1,'select public.sentinela_canais($1) c',[org]))[0].c
ok(canais[proc2]?.conector?.vigia===true&&canais[proc2].conector.online===true,'canais mostram o chat lido pelo vigia')
ok(!!await falha(U1,`insert into public.pav_sessoes(org_id,portal,chave,situacao) values($1,'comprasgov','12345605900012026','qualquer')`,[org]),'situação desconhecida é recusada')

// Chat público lido pela extensão do Chrome: sessão sem computador, sem "programa com sinal".
await como(U1,`update public.processos set pncp_controle='12345678000190-1-000123/2026' where id=$1`,[proc])
await db.query(`insert into licitaflow_sentinela.editais(controle,estado) values('12345678000190-1-000123/2026',$1) on conflict (controle) do update set estado=excluded.estado`,[{link_origem:'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra?compra=15841905900122026'}])
await como(U1,`update public.pav_sessoes set computador_id=null, situacao='vigia', extensao_lida_em=now() where id=$1`,[sessao])
const c2=(await como(U1,'select public.sentinela_canais($1) c',[org]))[0].c
ok(c2[proc]?.compra==='15841905900122026','canais informam o código da compra do link de origem')
ok(!!c2[proc]?.extensao_lida_em,'canais informam a última leitura pela extensão')
ok(c2[proc]?.conector?.online===false,'leitura pela extensão não aparece como programa com sinal')
const antesExt=(await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'convocacao','Pregoeiro','Convoco a empresa a enviar a proposta ajustada.','extensao-001')`,[org,sessao])
ok((await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n>antesExt,'convocação lida pela extensão avisa no sino')

// Quadro informativo lido pelo vigia: primeira leitura só entra no histórico; depois, novo informativo avisa mesmo com data antiga.
const contar=async()=>(await db.query(`select count(*)::int n from public.notificacoes where org_id=$1`,[org])).rows[0].n
const antesQ=await contar()
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao,quando,dados) values($1,$2,'aviso','Quadro informativo','Aviso: edital republicado.','quadro-001',now()-interval '20 days','{"fonte":"quadro","categoria":"aviso","historico":true}')`,[org,vig2.id])
ok(await contar()===antesQ,'primeira leitura do quadro não avisa')
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao,quando,dados) values($1,$2,'aviso','Quadro informativo','Esclarecimento: prazo de entrega?
Resposta do órgão: 30 dias.','quadro-002',now()-interval '6 days','{"fonte":"quadro","categoria":"esclarecimento","resposta":"nova"}')`,[org,vig2.id])
ok(await contar()===antesQ+1,'resposta nova no quadro avisa mesmo com pergunta antiga')
const tq=(await como(U1,`select titulo,dados from public.processo_eventos where processo_id=$1 and dados->>'tipo'='quadro_informativo'`,[proc2]))
ok(tq.length===1&&tq[0].titulo==='Resposta publicada no quadro informativo'&&tq[0].dados.categoria==='esclarecimento','quadro entra na linha do tempo do processo com o título certo')
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,autor,texto,impressao) values($1,$2,'aviso','Máquina de lances','Lance simulado.','aviso-maquina-1')`,[org,vig2.id])
ok(await contar()===antesQ+1,'aviso que não é do quadro continua sem alerta')

// Itens monitorados: escolha guardada na sessão e mudança lida pelo vigia avisa com título do item.
await como(U1,`update public.pav_sessoes set itens_monitorados='{1,3}' where id=$1`,[vig2.id])
ok(!!await falha(U1,`update public.pav_sessoes set itens_monitorados=array(select generate_series(1,21)) where id=$1`,[vig2.id]),'no máximo 20 itens monitorados')
ok(!!await falha(U1,`update public.pav_sessoes set itens_monitorados='{0}' where id=$1`,[vig2.id]),'número de item inválido é recusado')
ok(!!await falha(U2,`update public.pav_sessoes set itens_monitorados='{2}' where id=$1 returning id`,[vig2.id])||(await como(U1,`select itens_monitorados from public.pav_sessoes where id=$1`,[vig2.id]))[0].itens_monitorados.join()==='1,3','outra organização não altera os itens monitorados')
const antesI=await contar()
await como(U1,`insert into public.pav_eventos(org_id,sessao_id,tipo,item,autor,texto,impressao,dados) values($1,$2,'aviso','3','Itens monitorados','Item 3: a proposta da sua empresa foi desclassificada.','item-001','{"fonte":"item","evento":"desclassificada","nivel":"alto"}')`,[org,vig2.id])
ok(await contar()===antesI+1,'mudança no item monitorado avisa')
const ti=(await como(U1,`select titulo,dados from public.processo_eventos where processo_id=$1 and dados->>'tipo'='item_monitorado'`,[proc2]))
ok(ti.length===1&&ti[0].titulo==='Proposta desclassificada no item 3'&&ti[0].dados.nivel==='alto'&&ti[0].dados.item==='3','item entra na linha do tempo com título e nível')
console.log(`${n} verificações de chat e alertas concluídas`)
await db.close()
