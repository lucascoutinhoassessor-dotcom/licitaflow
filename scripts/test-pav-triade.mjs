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
ok((await avisos()).at(-1) === 'Celular conectado ao vigia' && await pushes() === 1, 'conexão do celular avisa sem afirmar leitura não comprovada')
ok(await conferir() === 0, 'mesmo estado não avisa de novo')

// Celular perde o login: ninguém lê.
await db.query(`update public.pav_computadores set estado='{"portais_logados":[]}' where id=$1`, [cel])
v = await vigia()
ok(v.situacao === 'nenhum' && v.motivo === 'sem_login', 'celular ligado sem login no portal: ninguém vigiando, por falta de login')
await conferir(); await passar(6)
ok(await conferir(23) === 0, 'à noite o aviso de "ninguém vigiando" espera')
ok(await conferir(7) === 1 && (await avisos()).at(-1) === 'Vigia fora do Compras.gov.br', 'de manhã avisa a falta de login')

// A mesma pendência deve continuar avisando, sem disparar a cada minuto.
ok(await conferir() === 0, 'não repete o aviso no heartbeat seguinte')
await db.query(`update licitaflow_pav.vigia_estado set avisado_em=now()-interval '14 minutes' where org_id=$1`, [org])
ok(await conferir() === 0, 'primeiro lembrete aguarda 15 minutos após o aviso')
await db.query(`update licitaflow_pav.vigia_estado set avisado_em=now()-interval '16 minutes' where org_id=$1`, [org])
ok(await conferir() === 1 && (await estado()).lembretes === 1, 'primeiro lembrete após 15 minutos')
ok((await avisos()).at(-1).startsWith('Pendência continua:') && await conferir() === 0, 'lembrete identifica pendência e não duplica')
await db.query(`update licitaflow_pav.vigia_estado set avisado_em=now()-interval '59 minutes' where org_id=$1`, [org])
ok(await conferir() === 0, 'demais lembretes aguardam uma hora')
await db.query(`update licitaflow_pav.vigia_estado set avisado_em=now()-interval '61 minutes' where org_id=$1`, [org])
ok(await conferir(23) === 0 && await conferir(7) === 1, 'lembrete horário respeita noite e retoma sem despejar atrasados')
ok(await pushes() === 1, 'fila mantém só o aviso atual; antigos pendentes não chegam depois')

// Tudo desligado.
await db.query(`update public.pav_computadores set sinal_em=now()-interval '10 minutes' where id=$1`, [cel])
await conferir(); await passar(6); await conferir()
ok((await avisos()).at(-1) === 'Sentinela sem sinal do vigia' && (await vigia()).motivo === 'sem_sinal', 'falta de sinal é diferente de falta de login')

// Sinal e token voltaram, mas ainda não há prova de leitura após o incidente.
await db.query(`update public.pav_computadores set sinal_em=now() where id=$1`, [pc])
await conferir(); await passar(6); await conferir()
ok((await vigia()).motivo === 'sem_leitura' && (await estado()).incidente_em, 'reconectar não encerra incidente sem leitura comprovada')
ok((await avisos()).at(-1) === 'Vigia sem leitura confirmada', 'avisa leitura pendente sem confundir com falta de login')
for (const valor of ['inválido', '2026-99-99T25:99:99Z', '2026-12-15T18:00:00+99:99', new Date(Date.now() + 600_000).toISOString()]) {
  await db.query(`update public.pav_computadores set estado=estado||jsonb_build_object('ultima_leitura_confirmada_em',$2::text) where id=$1`, [pc, valor])
  ok((await vigia()).motivo === 'sem_leitura' && await conferir() === 0, 'data inválida ou futura não encerra a pendência')
}
await db.query(`update public.pav_computadores set estado=estado||jsonb_build_object('ultima_leitura_confirmada_em',
  (select incidente_em-interval '1 minute' from licitaflow_pav.vigia_estado where org_id=$2)) where id=$1`, [pc, org])
ok((await vigia()).motivo === 'sem_leitura', 'carimbo anterior ao incidente não comprova retomada')
await db.query(`update public.pav_computadores set estado=estado||jsonb_build_object('ultima_leitura_confirmada_em',now()) where id=$1`, [pc])
await conferir(); await passar(6); await conferir()
ok((await avisos()).at(-1) === 'Vigia retomado: leitura confirmada' && !(await estado()).incidente_em, 'só leitura nova encerra os lembretes e anuncia retomada')
ok(await conferir() === 0 && await pushes() === 1, 'retomada não duplica e substitui push antigo ainda pendente')
await db.query(`update public.pav_computadores set estado=estado||jsonb_build_object('ultima_leitura_confirmada_em',now()-interval '2 hours') where id=$1`, [pc])
ok((await vigia()).motivo === null && await conferir() === 0, '20 minutos só valida recuperação; leitura antiga não cria falso alarme em cadência longa')

// Fila de push continua aceitando os eventos do chat e a retirada leva os avisos da tríade.
const token = (await db.query('select token from licitaflow_sentinela.config')).rows[0].token
await db.exec('set role service_role')
const lote = (await db.query('select public.sentinela_chat_retirar($1) r', [token])).rows[0].r
await db.exec('reset role')
ok(lote.length === 1 && lote[0].payload.titulo === 'Vigia retomado: leitura confirmada', 'entregador não recebe avisos de falha antigos após retomada')

// Falha explícita de leitura do Android não pode ser descrita como perda de login.
await db.query(`update public.pav_computadores set sinal_em=now()-interval '10 minutes' where id=$1`, [pc])
await db.query(`update public.pav_computadores set sinal_em=now(),estado='{"portais_logados":[],"leitura_portal":"sem_leitura"}' where id=$1`, [cel])
ok((await vigia()).motivo === 'sem_leitura', 'falha declarada pelo leitor Android permanece sem_leitura')
await conferir(); await passar(6); await conferir()
const antesPreferencia = (await avisos()).length
await como(U1, `insert into public.push_agentes_preferencias(user_id,sentinela) values($1,false) on conflict(user_id) do update set sentinela=false`, [U1])
await db.query(`update licitaflow_pav.vigia_estado set avisado_em=now()-interval '61 minutes' where org_id=$1`, [org])
await conferir()
ok((await avisos()).length === antesPreferencia && await pushes() === 1, 'preferência desativada não gera novo sino ou push; push já reservado não é duplicado')
await como(U1, `update public.push_agentes_preferencias set sentinela=true where user_id=$1`, [U1])
await como(U1, `delete from public.push_inscricoes where user_id=$1`, [U1])
await db.query(`update licitaflow_pav.vigia_estado set avisado_em=now()-interval '61 minutes' where org_id=$1`, [org])
await conferir()
ok((await avisos()).length === antesPreferencia + 1 && await pushes() === 0, 'sem inscrição ativa avisa no sino e não cria push')

// Sem pregão para vigiar: o estado é limpo e nada é avisado.
await db.query(`update public.pav_sessoes set situacao='encerrada' where org_id=$1`, [org])
await conferir()
ok(!(await estado()), 'sem pregão a vigiar o estado é limpo')
console.log(`${n} verificações da tríade concluídas`)
await db.close()
