// Plano de hoje (migração 20261212140000): metas automáticas do dia, metas próprias e da Mentoria, pontos que não
// diminuem, níveis, sequência de dias, rotina da manhã e da noite, mensagens da IA de engajamento e permissões.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
await db.exec(`
-- Relógio só deste banco em memória: as entregas abaixo simulam 14/12/2026.
create or replace function pg_catalog.now() returns timestamptz language sql stable
as $$ select '2026-12-14 09:00-03'::timestamptz $$;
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

let n = 0
const ok = (v, m) => { assert.ok(v, m); n++; console.log('PASS', m) }
const q = async (sql, p = []) => (await db.query(sql, p)).rows
async function como(papel, uid, sql, p = []) {
  await db.query("select set_config('request.jwt.sub',$1,false)", [uid])
  await db.exec(`set role ${papel}`)
  try { return (await db.query(sql, p)).rows } finally { await db.exec('reset role') }
}
const falha = async (f) => { try { await f(); return false } catch { return true } }

const M = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222', C = '33333333-3333-3333-3333-333333333333'
await q("insert into auth.users(id,email,last_sign_in_at) values($1,'m@t.com',null),($2,'a@t.com','2026-12-13 10:00-03'),($3,'b@t.com','2026-12-13 10:00-03'),($4,'c@t.com',null)", [M, A, B, C])
await q('insert into public.platform_admins(user_id) values($1)', [M])
const orgA = (await como('authenticated', A, "select public.criar_organizacao('Org A','fornecedor') id"))[0].id
const orgB = (await como('authenticated', B, "select public.criar_organizacao('Org B','fornecedor') id"))[0].id
await q("insert into public.memberships(org_id,user_id,papel) values($1,$2,'leitor')", [orgB, C])
await q("update public.profiles set nome = 'Bruna Souza' where id = $1", [B])
// B (segunda 14/12/2026): empresa com Radar, 3 oportunidades esperando, um prazo hoje, uma certidão vencendo e um processo ativo.
const empB = (await q("insert into public.empresas(org_id,cnpj,razao_social,nome_fantasia,palavras_chave) values($1,'12345678000190','B Comércio Ltda','B Comércio','{papel}') returning id", [orgB]))[0].id
for (const c of ['c1', 'c2', 'c3']) await q("insert into public.radar_sugestoes(org_id,empresa_id,controle,objeto,created_at) values($1,$2,$3,'Papel','2026-12-13 08:00-03')", [orgB, empB, c])
await q("insert into public.prazos(org_id,titulo,data_hora) values($1,'Enviar proposta','2026-12-14 15:00-03')", [orgB])
await q("insert into public.documentos(org_id,nome,categoria,validade,created_at,updated_at) values($1,'CND federal','certidao','2026-12-20','2026-11-01','2026-11-01')", [orgB])
const procB = (await q("insert into public.processos(org_id,empresa_id,objeto,etapa,created_at) values($1,$2,'Papel A4','proposta','2026-12-02 10:00-03') returning id", [orgB, empB]))[0].id
await q("update public.engajamento_config set ia_redige = false")

// ---------------------------------------------------------------- instalação e permissões
ok((await q('select plano_ativo from public.engajamento_config'))[0].plano_ativo === true, 'Plano de hoje nasce ligado')
ok((await q("select count(*)::int n from public.engajamento_modelos where link = '/app/metas'"))[0].n === 4, '4 modelos de mensagem novos sobre o plano')
ok(await falha(() => como('authenticated', A, 'select licitaflow_plano.disparar()')), 'funções internas fechadas')
ok(await falha(() => como('authenticated', A, 'select public.plano_hoje($1)', [orgB])), 'empresa não vê o plano de outra')
ok(await falha(() => como('anon', '', 'select public.plano_hoje($1)', [orgB])), 'anônimo não vê plano')
ok(await falha(() => como('authenticated', A, 'select public.admin_plano_resumo()')), 'cliente não vê o resumo do master')

// ---------------------------------------------------------------- níveis
const nivel = async (p) => (await q('select licitaflow_plano.nivel($1) v', [p]))[0].v
ok((await nivel(0)).nome === 'Iniciante' && (await nivel(0)).proximo === 100, 'nível 1 com 0 pontos, próximo em 100')
ok((await nivel(100)).nome === 'Em ritmo' && (await nivel(299)).nivel === 2, 'nível 2 de 100 a 299 pontos')
ok((await nivel(6500)).nome === 'Mestre das licitações' && (await nivel(6500)).proximo === null, 'último nível sem próximo')

// ---------------------------------------------------------------- rotina da manhã
ok((await q("select licitaflow_plano.disparar('2026-12-14 06:00-03') n"))[0].n === 0, 'antes das 6h30 não monta nada')
ok((await q("select licitaflow_plano.disparar('2026-12-14 06:35-03') n"))[0].n === 2, '6h30: monta o plano de quem usou o app nos últimos 30 dias')
ok((await q("select licitaflow_plano.disparar('2026-12-14 06:50-03') n"))[0].n === 0, 'monta uma vez só por dia')
const metasDe = async (o) => (await q("select metas from public.plano_dias where org_id = $1 and dia = '2026-12-14'", [o]))[0].metas
const mA = await metasDe(orgA), mB = await metasDe(orgB)
ok(mA[0].id === 'empresa' && mA[0].link === '/app/empresas', 'quem não tem empresa: a primeira meta é cadastrá-la')
ok(JSON.stringify(mB.map((m) => m.id)) === '["prazos_hoje","oportunidades","documentos"]', 'B: prazo de hoje, oportunidades do Radar e documento vencendo (até 3 metas)')
ok(mB[1].alvo === 3 && mB[1].titulo === 'Decidir 3 oportunidades do Radar', 'alvo das oportunidades = as que estão esperando (até 5)')
ok(mB[0].titulo === 'Cumprir o prazo de hoje', 'título no singular para um prazo')
ok((await como('authenticated', A, 'select * from public.plano_dias')).every((r) => r.org_id === orgA), 'cada empresa só lê o próprio plano')

// ---------------------------------------------------------------- andamento e pontos
const sit = async (o, t) => (await q('select licitaflow_plano.situacao($1,$2) s', [o, t]))[0].s
const aval = async (o, t) => (await q('select licitaflow_plano.avaliar($1,$2) s', [o, t]))[0].s
const dia = async (o, d = '2026-12-14') => (await q('select feitas, total, pontos from public.plano_dias where org_id = $1 and dia = $2', [o, d]))[0]
let s = await sit(orgB, '2026-12-14 10:00-03')
ok(s.feitas === 0 && s.total === 3 && s.pontos_dia === 0, 'antes de trabalhar: 0 de 3, 0 pontos')
await q("update public.radar_sugestoes set status = 'adicionada', decidido_em = '2026-12-14 10:30-03' where org_id = $1", [orgB])
await q("update public.prazos set concluido = true, concluido_em = '2026-12-14 10:40-03' where org_id = $1", [orgB])
s = await aval(orgB, '2026-12-14 11:00-03')
ok(s.feitas === 2 && s.metas[0].feita && s.metas[1].feito === 3, 'oportunidades decididas e prazo cumprido contam')
ok((await dia(orgB)).pontos === 20, '10 pontos por meta do dia cumprida')
await q("insert into public.documentos(org_id,nome,categoria,validade,created_at,updated_at) values($1,'CND federal renovada','certidao','2027-06-20','2026-12-14 11:30-03','2026-12-14 11:30-03')", [orgB])
s = await aval(orgB, '2026-12-14 12:00-03')
ok(s.feitas === 3 && s.total === 3 && (await dia(orgB)).pontos === 50, 'plano completo: 3 × 10 + 20 de bônus')
await q("delete from public.documentos where nome = 'CND federal renovada'")
await aval(orgB, '2026-12-14 12:10-03')
s = await sit(orgB, '2026-12-14 12:20-03')
ok((await dia(orgB)).pontos === 50 && (await dia(orgB)).feitas === 3 && s.feitas === 3 && s.metas[2].feita, 'pontos e metas cumpridas nunca diminuem')

// ---------------------------------------------------------------- metas próprias
ok(await falha(() => como('authenticated', C, "select public.plano_meta_salvar($1,'Decidir oportunidades','oportunidades',3,'semana')", [orgB])), 'leitor não cria meta')
ok(await falha(() => como('authenticated', A, "select public.plano_meta_salvar($1,'Decidir oportunidades','oportunidades',3,'semana')", [orgB])), 'outra empresa não cria meta')
ok(await falha(() => como('authenticated', B, "select public.plano_meta_salvar($1,'Meta','inventado',3,'semana')", [orgB])), 'indicador desconhecido é recusado')
const metaSem = (await como('authenticated', B, "select public.plano_meta_salvar($1,'Decidir 3 oportunidades na semana','oportunidades',3,'semana') id", [orgB]))[0].id
const metaDia = (await como('authenticated', B, "select public.plano_meta_salvar($1,'Um edital novo por dia','processos',1,'dia') id", [orgB]))[0].id
s = await aval(orgB, '2026-12-14 13:00-03')
ok(s.minhas.find((m) => m.id === metaSem).batida && s.minhas.find((m) => m.id === metaDia).batida === false, 'meta da semana batida; a do dia ainda não')
ok(s.total === 4 && s.feitas === 3, 'meta própria do dia entra no plano de hoje')
let conq = await q('select ref, pontos from public.plano_conquistas where org_id = $1', [orgB])
ok(conq.length === 1 && conq[0].pontos === 30 && conq[0].ref === `meta:${metaSem}:2026-12-14`, 'meta da semana batida vale 30 pontos')
await q("insert into public.processos(org_id,empresa_id,objeto,created_at) values($1,$2,'Caneta','2026-12-14 13:30-03')", [orgB, empB])
s = await aval(orgB, '2026-12-14 14:00-03')
conq = await q('select ref, pontos from public.plano_conquistas where org_id = $1 order by pontos', [orgB])
ok(s.feitas === 4 && conq.length === 2 && conq[0].pontos === 15, 'meta própria do dia batida vale 15 pontos, uma vez só')
await aval(orgB, '2026-12-14 14:10-03')
ok((await q('select count(*)::int n from public.plano_conquistas where org_id = $1', [orgB]))[0].n === 2, 'avaliar de novo não repete conquista')
ok((await q('select licitaflow_plano.pontos($1) p', [orgB]))[0].p === 95, 'total: 50 do dia + 30 + 15')
await como('authenticated', B, "select public.plano_meta_salvar($1,'Decidir 4 oportunidades na semana','oportunidades',4,'semana',$2)", [orgB, metaSem])
ok((await q('select alvo from public.plano_metas where id = $1', [metaSem]))[0].alvo === 4, 'edita a própria meta')
ok((await como('authenticated', B, 'select public.plano_meta_encerrar($1) r', [metaDia]))[0].r === true, 'encerra a própria meta')
ok(await falha(() => como('authenticated', A, 'select public.plano_meta_encerrar($1)', [metaSem])), 'outra empresa não encerra a meta')
for (let i = 0; i < 9; i++) await como('authenticated', B, `select public.plano_meta_salvar($1,'Meta extra ${i}','vitorias',1000,'mes')`, [orgB])
ok(await falha(() => como('authenticated', B, "select public.plano_meta_salvar($1,'Meta a mais','prazos',1,'mes')", [orgB])), 'no máximo 10 metas ativas')

// ---------------------------------------------------------------- Mentoria
const grupo = (await q("insert into public.mentoria_grupos(nome, mentor_id) values('Grupo', $1) returning id", [M]))[0].id
{
  await q("insert into public.mentoria_membros(grupo_id, org_id, entrou_em) values($1,$2,'2026-12-01')", [grupo, orgB])
  await q("insert into public.mentoria_metas(grupo_id, titulo, indicador, alvo, periodo) values($1,'Dois processos novos no mês','processos',2,'mes')", [grupo])
  s = await aval(orgB, '2026-12-14 15:00-03')
  ok(s.mentoria.length === 1 && s.mentoria[0].feito === 2 && s.mentoria[0].batida, 'meta da Mentoria aparece com o andamento')
  ok((await q("select pontos from public.plano_conquistas where org_id = $1 and ref like 'mentoria:%'", [orgB]))[0]?.pontos === 30, 'meta da Mentoria batida vale 30 pontos')
}

// ---------------------------------------------------------------- sequência
await q("insert into public.plano_dias(org_id,dia,feitas,total,pontos) values($1,'2026-12-11',1,3,10),($1,'2026-12-10',2,3,20),($1,'2026-12-08',1,3,10)", [orgB])
ok((await q("select licitaflow_plano.sequencia($1,'2026-12-14') n", [orgB]))[0].n === 3, 'sequência: segunda, sexta e quinta (fim de semana não quebra; quarta sem meta quebra)')
ok((await q("select licitaflow_plano.sequencia($1,'2026-12-15') n", [orgB]))[0].n === 3, 'hoje ainda sem meta: conta até ontem')
ok((await q("select licitaflow_plano.sequencia($1,'2026-12-14') n", [orgA]))[0].n === 0, 'sem metas cumpridas: sequência zero')

// ---------------------------------------------------------------- mensagens da IA de engajamento
let sinais = (await q("select licitaflow_engajamento.sinais($1,'2026-12-14 18:00-03') s", [orgB]))[0].s
ok(sinais.plano_total === 3 && sinais.plano_feitas === 3 && sinais.sequencia === 3 && sinais.nivel === 'Em ritmo', 'sinais da IA trazem o plano, a sequência e o nível')
ok(sinais.empresa === 'B Comércio' && sinais.nome === 'Bruna', 'sinais de uso continuam lá')
let esc = (await q("select * from licitaflow_engajamento.escolher($1,$2,'fim','2026-12-14',4)", [orgB, sinais]))[0]
ok(esc.id === 'fim-plano-completo', 'fim do dia com o plano cumprido: mensagem de parabéns')
ok((await q('select licitaflow_engajamento.preencher($1,$2) t', [esc.texto, sinais]))[0].t.includes('nível Em ritmo'), 'mensagem cita o nível')
const sA = (await q("select licitaflow_engajamento.sinais($1,'2026-12-14 12:30-03') s", [orgA]))[0].s
ok((await q("select licitaflow_engajamento.gatilho_ativo('plano_pendente',$1) v", [sA]))[0].v === true, 'plano com metas faltando ativa "plano pendente"')
await q("select licitaflow_plano.disparar('2026-12-15 06:35-03')")
sinais = (await q("select licitaflow_engajamento.sinais($1,'2026-12-15 18:10-03') s", [orgB]))[0].s
ok(sinais.sequencia === 3 && sinais.plano_feitas === 0 && sinais.plano_total > 0, 'terça sem metas cumpridas: sequência de 3 em risco')
esc = (await q("select * from licitaflow_engajamento.escolher($1,$2,'fim','2026-12-15',4)", [orgB, sinais]))[0]
ok(esc.id === 'fim-sequencia', 'fim do dia: mensagem para não perder a sequência')
await q('update public.engajamento_config set ativo = true')
await q("select licitaflow_engajamento.disparar('2026-12-14 18:10-03')")
ok((await q("select count(*)::int n from public.engajamento_mensagens where org_id = $1 and dia = '2026-12-14' and modelo_id = 'fim-plano-completo' and status = 'enviada'", [orgB]))[0].n === 1,
  'rotina das 18h manda o parabéns do plano cumprido')

// ---------------------------------------------------------------- fechamento da noite
await q("insert into public.empresas(org_id,cnpj,razao_social) values($1,'98765432000110','A Ltda')", [orgA])
ok((await dia(orgA)).feitas === 0, 'antes de fechar o dia, A ainda tem 0')
await q("select licitaflow_plano.disparar('2026-12-14 23:50-03')")
const dA = await dia(orgA)
ok(dA.feitas >= 1 && dA.pontos >= 10, '23h45: fecha o dia e dá os pontos de quem cumpriu sem voltar ao app')

// ---------------------------------------------------------------- etapas do Kanban
await q("update public.processos set etapa = 'disputa' where id = $1", [procB])
await q("update public.processos set etapa = 'homologado' where id = $1", [procB])
const prog = async (i) => (await q("select licitaflow_plano.progresso($1,$2,now() - interval '1 hour', now() + interval '1 hour') n", [orgB, i]))[0].n
ok(await prog('avancos') === 1 && await prog('propostas') === 1 && await prog('vitorias') === 1, 'Kanban: avanço, proposta enviada e vitória medidos pelas mudanças de etapa')

// ---------------------------------------------------------------- tela do app e do master
const pB = (await como('authenticated', B, 'select public.plano_hoje($1) p', [orgB]))[0].p
ok(pB.ativo && pB.montado && pB.nivel.nome && Array.isArray(pB.historico) && pB.pode_editar === true, 'plano_hoje monta o dia e devolve nível, histórico e permissão')
ok(pB.pontos >= 95 && pB.conquistas.length >= 2, 'plano_hoje traz os pontos e as conquistas')
const pC = (await como('authenticated', C, 'select public.plano_hoje($1) p', [orgB]))[0].p
ok(pC.ativo && pC.pode_editar === false, 'leitor vê o plano mas não edita')
const resumo = (await como('authenticated', M, 'select public.admin_plano_resumo() r'))[0].r
ok(resumo.some((r) => r.org_id === orgB && r.pontos >= 95 && r.nivel === 'Em ritmo'), 'master vê pontos e nível de cada cliente')
await como('authenticated', M, 'update public.engajamento_config set plano_ativo = false')
ok((await como('authenticated', B, 'select public.plano_hoje($1) p', [orgB]))[0].p.ativo === false, 'master desliga: o app esconde o plano')
ok((await q("select licitaflow_plano.disparar('2026-12-16 06:35-03') n"))[0].n === 0, 'desligado: a rotina não monta planos')
ok((await q("select licitaflow_engajamento.sinais($1,'2026-12-16 12:00-03') s", [orgB]))[0].s.plano_total === 0, 'desligado: as mensagens não falam do plano')

// ---------------------------------------------------------------- metas da equipe (migração 20261220120000)
await como('authenticated', M, 'update public.engajamento_config set plano_ativo = true')
const D = '44444444-4444-4444-4444-444444444444'
await q("insert into auth.users(id,email,last_sign_in_at) values($1,'d@t.com','2026-12-13 10:00-03')", [D])
await q("insert into public.memberships(org_id,user_id,papel) values($1,$2,'membro')", [orgB, D])
await q("update public.profiles set nome = 'Diego Lima' where id = $1", [D])
// Libera espaço: encerra as metas extras da empresa toda.
await q("update public.plano_metas set ativo = false where org_id = $1 and titulo like 'Meta extra%'", [orgB])

ok(await falha(() => como('authenticated', D, "select public.plano_meta_salvar($1,'Meta do Bruno','processos',2,'mes',null,$2)", [orgB, B])), 'colaborador não atribui meta a outra pessoa')
ok(await falha(() => como('authenticated', B, "select public.plano_meta_salvar($1,'Meta do leitor','processos',2,'mes',null,$2)", [orgB, C])), 'leitor não pode ser responsável')
ok(await falha(() => como('authenticated', B, "select public.plano_meta_salvar($1,'Meta de fora','processos',2,'mes',null,$2)", [orgB, A])), 'responsável precisa ser da empresa')
const metaTri = (await como('authenticated', B, "select public.plano_meta_salvar($1,'Diego: 2 avanços no trimestre','avancos',2,'trimestre',null,$2,'mista','responsavel') id", [orgB, D]))[0].id
const metaAno = (await como('authenticated', B, "select public.plano_meta_salvar($1,'R$ 50 mil ganhos no ano','valor_ganho',50000,'ano') id", [orgB]))[0].id
const metaEst = (await como('authenticated', B, "select public.plano_meta_salvar($1,'R$ 100 mil disputados no ano','valor_disputado',100000,'ano') id", [orgB]))[0].id
const metaLivre = (await como('authenticated', B, "select public.plano_meta_salvar($1,'Diego: 5 visitas a órgãos','livre',5,'mes',null,$2,'automatica','responsavel') id", [orgB, D]))[0].id
const linhaMeta = async (id) => (await q('select * from public.plano_metas where id = $1', [id]))[0]
ok((await linhaMeta(metaTri)).periodo === 'trimestre' && (await linhaMeta(metaAno)).periodo === 'ano', 'períodos trimestral e anual aceitos')
ok((await linhaMeta(metaAno)).unidade === 'reais' && (await linhaMeta(metaTri)).unidade === 'quantidade', 'unidade sai do indicador (reais ou quantidade)')
ok((await linhaMeta(metaLivre)).fonte === 'manual', 'meta livre é sempre manual')
ok((await linhaMeta(metaAno)).regra === 'equipe' && (await linhaMeta(metaTri)).regra === 'responsavel', 'sem responsável a regra é a equipe toda')
ok(await falha(() => como('authenticated', D, "select public.plano_meta_salvar($1,'Mudando','avancos',1,'trimestre',$2,$3,'mista','responsavel')", [orgB, metaTri, D])), 'colaborador não muda a meta que o gestor deu a ele')
ok(await falha(() => como('authenticated', D, 'select public.plano_meta_encerrar($1)', [metaTri])), 'colaborador não encerra a meta que o gestor deu a ele')
const metaPropriaD = (await como('authenticated', D, "select public.plano_meta_salvar($1,'Minha meta','processos',2,'semana',null,$2) id", [orgB, D]))[0].id
ok((await como('authenticated', D, "select public.plano_meta_salvar($1,'Minha meta ajustada','processos',3,'semana',$2,$3) id", [orgB, metaPropriaD, D]))[0].id === metaPropriaD, 'colaborador cria e muda a própria meta')

// Valores: o processo homologado conta o adjudicado no valor ganho; o estimado só no valor disputado.
const procV = (await q("insert into public.processos(org_id,empresa_id,objeto,etapa,valor_estimado,valor_proposto,valor_adjudicado,responsavel_id) values($1,$2,'Toner','proposta',90000,40000,38500.5,$3) returning id", [orgB, empB, D]))[0].id
await q("update public.processos set etapa = 'disputa' where id = $1", [procV])
await q("update public.processos set etapa = 'homologado' where id = $1", [procV])
const T9 = '2026-12-14 09:30-03'
s = await sit(orgB, T9)
const mm = (id) => s.minhas.find((m) => m.id === id)
ok(mm(metaAno).realizado === 38500.5 && mm(metaAno).unidade === 'reais', 'valor ganho = adjudicado (38.500,50), nunca o estimado')
ok(mm(metaEst).realizado === 90000, 'valor disputado = estimado dos editais com proposta enviada')
ok(mm(metaTri).auto === 1 && mm(metaTri).responsavel === 'Diego Lima', 'meta do Diego conta o processo em que ele é o responsável')

// Registro manual identificado e sem dupla contagem.
ok(await falha(() => como('authenticated', B, "select public.plano_registro_salvar($1,1,'Avanço já contado','2026-12-14',null)", [metaAno])), 'meta automática não aceita registro manual')
ok(await falha(() => como('authenticated', D, "select public.plano_registro_salvar($1,1,'Processo do Kanban','2026-12-14',$2)", [metaTri, procV])), 'processo já contado pelo app não é registrado de novo')
ok(await falha(() => como('authenticated', D, "select public.plano_registro_salvar($1,1,'Data no futuro','2026-12-20')", [metaTri])), 'registro com data futura é recusado')
ok(await falha(() => como('authenticated', D, "select public.plano_registro_salvar($1,1.5,'Meio avanço','2026-12-14')", [metaTri])), 'quantidade precisa ser inteira')
ok(await falha(() => como('authenticated', C, "select public.plano_registro_salvar($1,1,'Leitor registrando','2026-12-14')", [metaLivre])), 'leitor não registra')
const procM = (await q("insert into public.processos(org_id,empresa_id,objeto,etapa) values($1,$2,'Cadeiras','analise') returning id", [orgB, empB]))[0].id
const reg1 = (await como('authenticated', D, "select public.plano_registro_salvar($1,1,'Avanço fora do app (pregão presencial)','2026-12-14',$2) id", [metaTri, procM]))[0].id
ok(await falha(() => como('authenticated', D, "select public.plano_registro_salvar($1,1,'De novo o mesmo processo','2026-12-14',$2)", [metaTri, procM])), 'o mesmo processo não é registrado duas vezes')
await como('authenticated', D, "select public.plano_registro_salvar($1,2,'Visitas à prefeitura e à câmara','2026-12-14')", [metaLivre])
s = await sit(orgB, T9)
ok(mm(metaTri).auto === 1 && mm(metaTri).manual === 1 && mm(metaTri).realizado === 2, 'automático e manual aparecem separados e somam')
ok(mm(metaLivre).manual === 2 && mm(metaLivre).auto === 0, 'meta livre só conta o manual')
// O processo registrado à mão depois avança no app: conta uma vez só.
await q("update public.processos set etapa = 'proposta', responsavel_id = $2 where id = $1", [procM, D])
s = await sit(orgB, T9)
ok(mm(metaTri).realizado === 2 && mm(metaTri).repetidos === 1, 'registro manual de processo que o app passou a contar é ignorado (sem dupla contagem)')
// Regra "responsável": o avanço de um processo de outra pessoa não conta para o Diego.
const procOutro = (await q("insert into public.processos(org_id,empresa_id,objeto,etapa,responsavel_id) values($1,$2,'Mesas','analise',$3) returning id", [orgB, empB, B]))[0].id
await q("update public.processos set etapa = 'proposta' where id = $1", [procOutro])
s = await sit(orgB, T9)
ok(mm(metaTri).auto === 2 && mm(metaTri).realizado === 2, 'regra do responsável: o processo da Bruna não conta para o Diego')
const pD = (await como('authenticated', D, 'select public.plano_hoje($1) p', [orgB]))[0].p
ok(pD.pode_atribuir === false && pD.eu === D && pD.membros.some((x) => x.id === D) && !pD.membros.some((x) => x.id === C), 'plano_hoje traz a equipe (sem leitores) e quem pode atribuir')
ok(pD.registros.some((r) => r.manual && r.quem === 'Diego Lima' && r.pode_excluir), 'registros manuais aparecem identificados, com quem fez')
ok((await q('select count(*)::int n from public.plano_conquistas where ref like $1', [`meta:${metaTri}:%`]))[0].n === 1, 'meta trimestral batida vira conquista')
ok((await q('select pontos from public.plano_conquistas where ref like $1', [`meta:${metaTri}:%`]))[0].pontos === 60, 'meta trimestral vale 60 pontos')
ok(await falha(() => como('authenticated', C, 'select public.plano_registro_excluir($1)', [reg1])), 'leitor não exclui registro')
ok((await como('authenticated', B, 'select public.plano_registro_excluir($1) r', [reg1]))[0].r === true, 'gestor exclui registro manual')
ok((await q("select licitaflow_plano.inicio('trimestre','2026-12-14 10:00-03')::text v"))[0].v.startsWith('2026-10-01'), 'trimestre começa em 1º de outubro')
ok((await q("select licitaflow_plano.fim('ano','2026-12-14 10:00-03')::text v"))[0].v.startsWith('2027-01-01'), 'ano termina em 1º de janeiro')
ok((await q("select licitaflow_plano.formatar(38500.5,'reais') v"))[0].v === 'R$ 38.500,50', 'valor em reais no formato brasileiro')

console.log(`\n${n} verificações do Plano de hoje passaram`)
