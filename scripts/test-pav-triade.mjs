// Ensaia a tríade do Sentinela (migration 20261212120000) num Postgres em memória.
// Uso: node scripts/test-pav-triade.mjs
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'

const db = new PGlite()
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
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
await como(U2, `select public.criar_organizacao('Org B','fornecedor') id`)
await db.query(`insert into public.plataforma_modulos(id,estado) values('pregao-ao-vivo','liberado') on conflict (id) do update set estado='liberado'`)
await como(U1, `insert into public.push_inscricoes(user_id,endpoint,p256dh,auth) values($1,'https://push.exemplo/iphone','p','a')`, [U1])

const vigia = async () => (await como(U1, 'select public.pav_vigia($1) r', [org]))[0].r
const conferir = async (hora = 15) => (await db.query('select licitaflow_pav.conferir_vigias($1) n', [hora])).rows[0].n
const estado = async () => (await db.query('select * from licitaflow_pav.vigia_estado where org_id=$1', [org])).rows[0]
const passar = (min) => db.query(`update licitaflow_pav.vigia_estado set desde=desde-interval '${min} minutes' where org_id=$1`, [org])
const avisos = async () => (await db.query(`select titulo from public.notificacoes where org_id=$1 and link='/app/agentes/sentinela' order by created_at, id`, [org])).rows.map((x) => x.titulo)
const pushes = async () => (await db.query(`select count(*)::int n from licitaflow_sentinela.chat_push where aviso is not null and org_id=$1`, [org])).rows[0].n

ok(!!await falha(U2, 'select public.pav_vigia($1)', [org]), 'outra organização não vê os aparelhos')
let v = await vigia()
ok(v.situacao === 'nenhum' && v.precisa === false && v.dispositivos.length === 0, 'sem aparelho e sem pregão: nada a vigiar')

const pc = (await como(U1, `insert into public.pav_computadores(org_id,nome,estado) values($1,'Escritório','{"portais_logados":["comprasgov"]}') returning id`, [org]))[0].id
const cel = (await como(U1, `insert into public.pav_computadores(org_id,nome,tipo,estado) values($1,'Galaxy','android','{"portais_logados":["comprasgov"]}') returning id`, [org]))[0].id
ok(!!await falha(U1, `insert into public.pav_computadores(org_id,nome,tipo) values($1,'X','iphone')`, [org]), 'tipo de aparelho desconhecido é recusado')
await como(U1, `insert into public.pav_sessoes(org_id,portal,chave,situacao) values($1,'comprasgov','15841905900122026','vigia')`, [org])
v = await vigia()
ok(v.situacao === 'computador' && v.eleito.id === pc && v.precisa === true, 'computador logado tem a preferência')
ok(v.dispositivos.length === 2 && v.dispositivos.every((d) => d.logado), 'lista os dois aparelhos')

ok(await conferir() === 0 && (await estado()).avisado === 'computador', 'primeira conferência só marca o ponto de partida')

// Computador desliga: o celular assume e o cliente é avisado depois de 5 minutos.
await db.query(`update public.pav_computadores set sinal_em=now()-interval '10 minutes' where id=$1`, [pc])
v = await vigia()
ok(v.situacao === 'celular' && v.eleito.id === cel, 'sem computador, o celular é o eleito')
await conferir()
ok((await avisos()).length === 0, 'mudança recente ainda não avisa')
await passar(6)
ok(await conferir() === 1, 'depois de 5 minutos avisa')
ok((await avisos()).at(-1) === 'O celular assumiu o vigia' && await pushes() === 1, 'aviso "o celular assumiu" no sino e no push do iPhone')
ok(await conferir() === 0, 'mesmo estado não avisa de novo')

// Celular perde o login: ninguém lê.
await db.query(`update public.pav_computadores set estado='{"portais_logados":[]}' where id=$1`, [cel])
v = await vigia()
ok(v.situacao === 'nenhum' && v.motivo === 'sem_login', 'celular ligado sem login no portal: ninguém vigiando, por falta de login')
await conferir(); await passar(6)
ok(await conferir(23) === 0, 'à noite o aviso de "ninguém vigiando" espera')
ok(await conferir(7) === 1 && (await avisos()).at(-1) === 'Vigia fora do Compras.gov.br', 'de manhã avisa a falta de login')

// Tudo desligado.
await db.query(`update public.pav_computadores set sinal_em=now()-interval '10 minutes' where id=$1`, [cel])
await conferir(); await passar(6); await conferir()
ok((await avisos()).at(-1) === 'Sentinela sem vigia no Compras.gov.br' && (await vigia()).motivo === 'desligado', 'aparelhos desligados: aviso de Sentinela sem vigia')

// Computador volta.
await db.query(`update public.pav_computadores set sinal_em=now() where id=$1`, [pc])
await conferir(); await passar(6); await conferir()
ok((await avisos()).at(-1) === 'Vigia de volta no computador', 'computador de volta avisa')
ok(await pushes() === 4, 'cada aviso vai uma vez para o aparelho inscrito')

// Fila de push continua aceitando os eventos do chat e a retirada leva os avisos da tríade.
const token = (await db.query('select token from licitaflow_sentinela.config')).rows[0].token
await db.exec('set role service_role')
const lote = (await db.query('select public.sentinela_chat_retirar($1) r', [token])).rows[0].r
await db.exec('reset role')
ok(lote.length === 4 && lote.every((x) => x.payload.url === '/app/agentes/sentinela'), 'serviço de push retira os avisos da tríade')

// Sem pregão para vigiar: o estado é limpo e nada é avisado.
await db.query(`update public.pav_sessoes set situacao='encerrada' where org_id=$1`, [org])
await conferir()
ok(!(await estado()), 'sem pregão a vigiar o estado é limpo')


// Piloto: a base inteira continuou com os avisos originais até a liberação desta organização.
await db.query("update public.plataforma_modulos set estado='teste',orgs_teste=array[$1::uuid] where id='recurso-sentinela-avisos-3min'",[org])
const compra='15841905900122026'
await db.query("update public.pav_sessoes set situacao='vigia' where org_id=$1 and chave=$2",[org,compra])
const ruptura=async()=> (await db.query('select * from licitaflow_pav.vigia_interrupcoes where org_id=$1',[org])).rows[0]
const adiantar=async(campo,min)=>db.query("update licitaflow_pav.vigia_interrupcoes set "+campo+"="+campo+"-make_interval(mins=>$2::int) where org_id=$1",[org,min])
async function postura(info,estado) {
  await db.query("update public.pav_computadores set sinal_em=now()-make_interval(mins=>$2),estado=$3 where id=$1",[pc,info,JSON.stringify(estado)])
}
const leitura=async(user,aparelho=pc)=>como(user,"select public.pav_confirmar_leitura_chat($1,$2,$3) ok",[org,aparelho,compra])
const logado={portais_logados:['comprasgov']}
const U3='33333333-3333-3333-3333-333333333333'
await db.query("insert into auth.users(id,email) values($1,'c@t.com')",[U3])
await db.query("insert into public.memberships(org_id,user_id,papel) values($1,$2,'membro')",[org,U3])
await db.query("insert into public.push_agentes_preferencias(user_id,vigia_3min) values($1,true)",[U3])
await como(U3, `insert into public.push_inscricoes(user_id,endpoint,p256dh,auth) values($1,'https://push.exemplo/outro-membro','p','a')`,[U3])
const saoAlvos=async()=> (await db.query("select user_id from licitaflow_pav.vigia_destinatarios($1)",[org])).rows.map(x=>x.user_id)
await postura(0,{portais_logados:[],leitura_portal:'sem_login'})
ok(await conferir()===0 && !await ruptura() && (await saoAlvos()).length===0,'piloto: opt-in sem compra/aparelho vinculado não cria pane nem audiência')
await db.query("update public.pav_sessoes set computador_id=$2 where org_id=$1 and chave=$3",[org,pc,compra])
ok(await conferir()===0 && !await ruptura() && (await saoAlvos()).length===0,'piloto: titular do aparelho sem opt-in próprio não recebe')
await db.query("insert into public.push_agentes_preferencias(user_id,vigia_3min) values($1,true)",[U1])
ok(JSON.stringify(await saoAlvos())===JSON.stringify([U1]),'piloto: só titular optante da sessão, não os demais membros')
await postura(0,logado)
await conferir()
ok(!await ruptura(),'piloto: aparelho apto sem leitura nova não cria pane em intervalo longo legítimo')
ok((await leitura(U1))[0].ok,'piloto: leitor e compra da organização registram carimbo')
ok(!!await falha(U2,"select public.pav_confirmar_leitura_chat($1,$2,$3)",[org,pc,compra]),'piloto: outro tenant não confirma leitura')
ok(!(await leitura(U1,'33333333-3333-3333-3333-333333333333'))[0].ok,'piloto: aparelho inexistente não confirma leitura')
ok(!!await falha(U1,"select * from licitaflow_pav.vigia_leituras_confirmadas"),'piloto: cliente não lê tabela interna')

await postura(0,{portais_logados:[],leitura_portal:'sem_login'})
const antes=await pushes()
ok(await conferir()===0 && (await ruptura()).motivo==='sem_login','piloto: primeira perda observada começa relógio sem avisar na hora')
const inicio=new Date((await ruptura()).desde).getTime()
await adiantar('desde',2)
ok(await conferir()===0 && await pushes()===antes,'piloto: não antecipa o primeiro aviso')
await postura(0,{portais_logados:[],leitura_portal:'sem_leitura'})
ok(await conferir()===0 && new Date((await ruptura()).desde).getTime()<=inicio-119000 && (await ruptura()).motivo==='sem_leitura','piloto: mudar de motivo não reinicia relógio')
await adiantar('desde',1)
// O carimbo anterior também fica anterior ao início simulado, para simular passagem do relógio.
await db.query("update licitaflow_pav.vigia_leituras_confirmadas set confirmada_em=now()-interval '10 minutes' where org_id=$1",[org])
ok(await conferir(21)===0 && await conferir(6)===0,'piloto: janela silenciosa preservada até 07:00')
const [a,b]=await Promise.all([conferir(7),conferir(7)])
ok(a+b===1 && await pushes()===antes+1,'piloto: duas chamadas no intervalo não duplicam sino ou push')
ok((await avisos()).at(-1)==='Sentinela sem leitura confirmada','piloto: mensagem distingue login e leitura')
ok((await db.query("select count(*)::int n from public.notificacoes where org_id=$1 and user_id=$2",[org,U3])).rows[0].n===0,'piloto: outro membro optante não recebe no sino')
await db.query('update public.push_agentes_preferencias set vigia_3min=false where user_id=$1',[U1])
await db.exec('set role service_role')
const retirada=(await db.query('select public.sentinela_chat_retirar($1) r',[token])).rows[0].r
await db.exec('reset role')
ok(!retirada.some(x=>x.payload.titulo==='Sentinela sem leitura confirmada'),'piloto: revogar opt-in impede retirada de aviso pendente')
await db.query('update public.push_agentes_preferencias set vigia_3min=true where user_id=$1',[U1])
await adiantar('ultimo_aviso_em',2)
ok(await conferir()===0,'piloto: intervalo menor que 3 minutos não repete')
await adiantar('ultimo_aviso_em',1)
await postura(0,logado)
ok(await conferir()===1 && !!await ruptura(),'piloto: login e heartbeat sem leitura nova não recuperam')
await adiantar('ultimo_aviso_em',25)
ok(await conferir()===1 && await conferir()===0,'piloto: depois de atraso só um aviso, sem descarregar acumulados')
ok((await leitura(U1))[0].ok && await conferir()===0 && !await ruptura(),'piloto: leitura após pane encerra imediatamente')
ok((await db.query("select count(*)::int n from licitaflow_sentinela.chat_push where org_id=$1 and aviso like 'vigia:interrupcao:%'",[org])).rows[0].n===0,'piloto: recuperação cancela push atrasado ainda não enviado/reservado')
await postura(10,logado)
ok(await conferir()===0 && (await ruptura()).motivo==='desligado','piloto: nova pane rearma sem herdar aviso nem relógio')
await db.query("update public.pav_sessoes set situacao='encerrada' where org_id=$1",[org])
ok(await conferir()===0 && !await ruptura(),'piloto: sem compra monitorada não há repetição')
console.log(n+' verificações da tríade e intervalo concluídas')
await db.close()
