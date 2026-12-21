// Ensaia o Pregão ao Vivo (migration 20261127090000) num Postgres em memória.
// Uso: node scripts/test-pregao.mjs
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

const o1 = (await como(U1, `select public.criar_organizacao('Org Ana', 'fornecedor') id`))[0].id
const o2 = (await como(U2, `select public.criar_organizacao('Org Beto', 'fornecedor') id`))[0].id
const e1 = (await como(U1, `insert into public.empresas (org_id, cnpj, razao_social) values ($1, '12345678000190', 'Ana LTDA') returning id`, [o1]))[0].id
const p1 = (await como(U1, `insert into public.processos (org_id, empresa_id, objeto, uasg, numero) values ($1, $2, 'Papel A4', '158419', '90012/2026') returning id`, [o1, e1]))[0].id

const planos = Object.fromEntries((await db.query('select id, limites_ia from public.plataforma_planos')).rows.map((r) => [r.id, r.limites_ia['pregao-ao-vivo']]))
ok(planos.trial === 1 && planos.essencial === 2 && planos.profissional === 5 && planos.assessoria === 15 && (planos.cancelado ?? 0) === 0, 'limite de sessões em todos os planos (1, 2, 5, 15, 0)')

const novaSessao = (uid, org, chave, extra = '') => como(uid, `insert into public.pav_sessoes (org_id, portal, chave${extra ? ', situacao' : ''}) values ($1, 'comprasgov', $2${extra ? `, '${extra}'` : ''}) returning *`, [org, chave])
ok(String(await falha(U1, `insert into public.pav_computadores (org_id, nome) values ($1, 'PC')`, [o1])).includes('não está liberado'), 'sem o módulo liberado, o computador não conecta')
ok(String(await falha(U1, `insert into public.pav_sessoes (org_id, portal, chave) values ($1, 'comprasgov', '15841905900122026')`, [o1])).includes('não está liberado'), 'sem o módulo liberado, não acompanha sessão')
await db.query(`insert into public.plataforma_modulos (id, estado, orgs_teste) values ('pregao-ao-vivo', 'teste', $1)`, [[o1]])
ok(String(await falha(U2, `insert into public.pav_computadores (org_id, nome) values ($1, 'PC')`, [o2])).includes('não está liberado'), 'em teste, só a organização escolhida usa')

// A organização nasce no teste grátis (1 sessão); a exceção do cliente sobe para 2.
await db.query(`insert into public.ia_limites_org (org_id, agente, limite) values ($1, 'pregao-ao-vivo', 2)`, [o1])
const pc = (await como(U1, `insert into public.pav_computadores (org_id, nome, versao) values ($1, 'NOTE-ANA', '0.1.0') returning id, user_id`, [o1]))[0]
ok(pc.user_id === U1, 'computador fica com o usuário logado')
ok(await falha(U1, `insert into public.pav_computadores (org_id, user_id, nome) values ($1, $2, 'OUTRO')`, [o1, U2]), 'não registra computador em nome de outro usuário')
ok(await falha(U2, `insert into public.pav_computadores (org_id, nome) values ($1, 'INTRUSO')`, [o1]), 'não registra computador em outra organização')
await como(U1, `update public.pav_computadores set sinal_em = now() where id = $1`, [pc.id])

const s1 = (await novaSessao(U1, o1, '15841905900122026'))[0]
ok(s1.processo_id === p1, 'sessão do Compras.gov se liga ao processo pela UASG e pelo número/ano')
ok((await novaSessao(U1, o1, '99999905000012026'))[0].processo_id === null, 'sem processo correspondente, fica sem vínculo')
ok(await falha(U1, `insert into public.pav_sessoes (org_id, portal, chave) values ($1, 'outro', 'x')`, [o1]), 'portal fora da lista é recusado')
ok(await falha(U1, `insert into public.pav_sessoes (org_id, portal, chave) values ($1, 'bll', 'a b;drop')`, [o1]), 'chave com caracteres estranhos é recusada')

ok(String(await falha(U1, `insert into public.pav_sessoes (org_id, portal, chave) values ($1, 'bll', 'PREG-3')`, [o1])).includes('ao mesmo tempo'), 'limite de sessões simultâneas do plano')
ok((await novaSessao(U1, o1, 'PREG-PAUSADA', 'pausada')).length === 1, 'sessão pausada não conta no limite')
await como(U1, `update public.pav_sessoes set situacao = 'encerrada' where chave = '99999905000012026'`)
ok((await novaSessao(U1, o1, 'PREG-4')).length === 1, 'encerrar uma libera vaga para outra')
ok(String(await falha(U1, `update public.pav_sessoes set situacao = 'acompanhando' where chave = 'PREG-PAUSADA'`)).includes('ao mesmo tempo'), 'retomar uma pausada também respeita o limite')

const ev = (uid, sessao, tipo, texto, impressao, extra = {}) => como(uid,
  `insert into public.pav_eventos (sessao_id, org_id, tipo, texto, impressao, item, prazo) values ($1, $2, $3, $4, $5, $6, $7) on conflict (sessao_id, impressao) do nothing returning *`,
  [sessao, extra.org ?? o1, tipo, texto, impressao, extra.item ?? null, extra.prazo ?? null])
const m1 = (await ev(U1, s1.id, 'mensagem', 'Srs. fornecedores, a sessão será retomada às 14h.', 'msg-0000001'))[0]
ok(m1 && m1.org_id === o1, 'evento gravado com a organização da sessão')
ok((await ev(U1, s1.id, 'mensagem', 'Srs. fornecedores, a sessão será retomada às 14h.', 'msg-0000001')).length === 0, 'evento repetido é ignorado')
ok(await falha(U2, `insert into public.pav_eventos (sessao_id, org_id, tipo, texto, impressao) values ($1, $2, 'aviso', 'x', 'intruso-01')`, [s1.id, o2]), 'não grava evento na sessão de outra organização')
ok((await como(U2, 'select * from public.pav_eventos')).length === 0, 'outra organização não vê os eventos')
ok(await falha(U1, `update public.pav_eventos set texto = 'mudado' where id = $1`, [m1.id]) || (await como(U1, 'select texto from public.pav_eventos where id = $1', [m1.id]))[0].texto !== 'mudado', 'evento não é editado')

const prazo = new Date(Date.now() + 2 * 3600e3).toISOString()
await ev(U1, s1.id, 'convocacao', 'Convoco a empresa Ana LTDA a enviar a proposta ajustada em 2 horas.', 'conv-000001', { item: '1', prazo })
const pz = await como(U1, `select titulo, tipo, origem from public.prazos where processo_id = $1`, [p1])
ok(pz.length === 1 && pz[0].tipo === 'proposta' && pz[0].origem === 'sistema' && pz[0].titulo.includes('item 1'), 'convocação com prazo vira prazo do processo')
ok((await como(U1, 'select ultimo_evento_em from public.pav_sessoes where id = $1', [s1.id]))[0].ultimo_evento_em, 'sessão guarda a hora do último evento')
const resumo = (await como(U1, 'select public.ia_uso_resumo($1) r', [o1]))[0].r['pregao-ao-vivo']
ok(resumo.limite === 2 && resumo.usadas === 2, 'Meu plano mostra as sessões acompanhadas e o limite')

// Master: quem está usando o Pregão ao Vivo agora
const ADM = '99999999-9999-9999-9999-999999999999'
await db.exec(`insert into auth.users (id, email) values ('${ADM}', 'm@t.com'); insert into public.platform_admins (user_id) values ('${ADM}');`)
await como(U1, `update public.pav_computadores set estado = '{"simulacao": false, "itens_ligados": [{"chave": "15841905900122026", "item": "1", "minimo": 3.99}]}' where id = $1`, [pc.id])
await como(U1, `insert into public.pav_eventos (sessao_id, org_id, tipo, autor, texto, impressao) values ($1, $2, 'lance', 'Máquina de lances', 'Lance enviado pela máquina', 'maquina-00001')`, [s1.id, o1])
const painel = (await como(ADM, 'select public.admin_pregao_ao_vivo() r'))[0].r
const comp = painel.computadores.find((c) => c.id === pc.id)
ok(comp && comp.usuario === 'a@t.com' && comp.org_nome === 'Org Ana' && comp.conectado && comp.estado.itens_ligados.length === 1, 'master vê o computador, o usuário e os itens ligados na máquina')
ok(painel.sessoes.find((x) => x.id === s1.id)?.lances_maquina_hoje === 1, 'master vê os lances da máquina hoje em cada sessão')
ok(await falha(U1, 'select public.admin_pregao_ao_vivo()'), 'cliente não vê o painel do master')
await como(U1, `update public.processos set data_abertura=now()+interval '1 day', responsavel_id=$2, portal='comprasgov' where id=$1`, [p1, U1])
await como(U1, 'update public.pav_sessoes set computador_id=$2 where id=$1', [s1.id, pc.id])
const ampliado = (await como(ADM, 'select public.admin_pregao_ao_vivo() r'))[0].r
ok(ampliado.agenda.find((a) => a.id === p1)?.usuario === 'a@t.com', 'agenda do master identifica responsável e disputa futura')
ok(ampliado.agenda.find((a) => a.id === p1)?.portal === 'comprasgov', 'agenda do master informa portal e data do processo')
ok(ampliado.sessoes.find((s) => s.id === s1.id)?.usuario === 'a@t.com', 'sessão acompanhada identifica o usuário do computador')
ok(!(await db.query("select has_function_privilege('anon','public.admin_pregao_ao_vivo()','execute') ok")).rows[0].ok, 'painel do master não pode ser chamado anonimamente')

// Permissões reais da nova auditoria (o grant amplo do cenário acima não pode mascará-las).
await db.exec('revoke all on public.pav_registros, public.pav_ajustes from authenticated; grant insert on public.pav_registros to authenticated; grant usage on sequence public.pav_registros_id_seq to authenticated;')
const ajuste = async (uid, org) => (await como(uid, 'select public.pav_meus_ajustes($1) r', [org]))[0].r
ok((await ajuste(U1, o1)).reacao_ms === 0, 'cliente lê o ajuste geral pelo RPC autorizado')
ok(await falha(U2, 'select public.pav_meus_ajustes($1)', [o1]), 'ajuste de outra conta não é exposto')
ok(await falha(U1, 'select public.pav_meus_ajustes_interno($1)', [o2]), 'helper interno não pode ser usado para contornar a autorização')
ok(await falha(U1, 'select public.admin_pav_ajustes_salvar($1, 500, 5000)', [o1]), 'cliente não altera os tempos do master')
await como(ADM, 'select public.admin_pav_ajustes_salvar(null, 350, 4000)')
ok((await ajuste(U1, o1)).reacao_ms === 350, 'novo padrão geral chega ao cliente')
await como(ADM, 'select public.admin_pav_ajustes_salvar($1, 700, 6000)', [o1])
ok((await ajuste(U1, o1)).reacao_ms === 700 && (await ajuste(U2, o2)).reacao_ms === 350, 'exceção do master vale somente para a conta escolhida')
await como(ADM, 'select public.admin_pav_ajustes_salvar($1, 0, 0, true)', [o1])
ok((await ajuste(U1, o1)).intervalo_ms === 4000, 'remover exceção restaura o padrão geral')
ok((await db.query("select count(*)::int n from public.admin_audit where alvo = 'pav_ajustes'")).rows[0].n >= 3, 'mudanças gerais e por conta ficam na auditoria com ator e antes/depois')
ok(await falha(U1, 'select * from public.pav_ajustes'), 'cliente não acessa a tabela de ajustes diretamente')
const gravarRegistro = (uid, org, user, computador, tipo = 'lance_enviado') => como(uid,
  `select public.pav_registrar($1,$2::jsonb)`,
  [org, JSON.stringify([{ org_id: org, user_id: user, computador_id: computador, tipo, texto: 'Evento de teste', impressao: 'evento-seguro-01' }])])
await gravarRegistro(U1, o1, U1, pc.id)
await gravarRegistro(U1, o1, U1, pc.id)
ok((await db.query("select count(*)::int n from public.pav_registros where impressao='evento-seguro-01'")).rows[0].n === 1, 'cliente insere e reenvia lote sem SELECT ou duplicação')
ok(await falha(U2, `insert into public.pav_registros (org_id,user_id,tipo,texto,impressao) values ($1,$2,'erro_programa','Intruso','intruso-001')`, [o1, U2]), 'registro não entra na conta de outro usuário')
ok(await falha(U1, `insert into public.pav_registros (org_id,user_id,tipo,texto,impressao) values ($1,$2,'erro_programa','Outro ator','ator-falso-01')`, [o1, U2]), 'cliente não pode atribuir registro a outro usuário')
ok(await falha(U1, `insert into public.pav_registros (org_id,tipo,texto,impressao) values ($1,'ajuste_master','Falso master','master-falso-01')`, [o1]), 'cliente não falsifica mudanças do master')
ok(await falha(U1, 'select * from public.pav_registros'), 'cliente não lê registros privados do master')
ok(await falha(U1, 'select public.admin_pav_registros($1)', [o1]), 'linha do tempo é exclusiva do master')
await db.query(`insert into public.pav_registros (org_id,user_id,tipo,texto,impressao,quando)
  select $1,$2,'lance_recusado','Lance recusado '||g,'mesmo-horario-'||g,date_trunc('second',now()) from generate_series(1,7) g`, [o1, U1])
let cursor = null
const ids = []
for (let pagina = 0; pagina < 4; pagina++) {
  const r = (await como(ADM, 'select public.admin_pav_registros($1,null,$2,3,$3,$4) r', [o1, cursor?.quando ?? null, cursor?.id ?? null, 'lances']))[0].r
  ids.push(...r.registros.map((x) => x.id))
  cursor = r.registros.at(-1)
  if (r.registros.length < 3) break
}
ok(ids.length === 8 && new Set(ids).size === 8, 'paginação por horário e id não perde nem duplica lances com o mesmo horário')
const timeline = (await como(ADM, 'select public.admin_pav_registros($1) r', [o1]))[0].r
ok(timeline.registros.some((r) => r.tipo === 'ajuste_master' && r.dados.antes && r.dados.depois), 'master vê o histórico das alterações por conta')

console.log(`\n${n} verificações do Pregão ao Vivo ok`)
