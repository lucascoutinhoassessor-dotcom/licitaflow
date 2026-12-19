// IA de engajamento (migração 20261212090000): rotina por turno, limite do dia, descanso dos modelos,
// IA reescrevendo rascunhos, revisão do master, pausas por cliente e permissões.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
await db.exec(`
-- Relógio apenas deste banco em memória. A entrega recusa mensagens de dias
-- anteriores a now(); os cenários abaixo simulam a semana de 14/12/2026.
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

const M = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222'
await q('insert into auth.users(id,email) values($1,$2),($3,$4),($5,$6)', [M, 'm@t.com', A, 'a@t.com', B, 'b@t.com'])
await q('insert into public.platform_admins(user_id) values($1)', [M])
const orgA = (await como('authenticated', A, "select public.criar_organizacao('Org A','fornecedor') id"))[0].id
const orgB = (await como('authenticated', B, "select public.criar_organizacao('Org B','fornecedor') id"))[0].id
await q("update public.profiles set nome = 'Bruna Souza' where id = $1", [B])
// B: empresa com palavras-chave, um aparelho com push, documentos e uma disputa na segunda 14/12/2026 às 14h.
const empB = (await q("insert into public.empresas(org_id,cnpj,razao_social,nome_fantasia,palavras_chave) values($1,'12345678000190','B Comércio Ltda','B Comércio','{papel}') returning id", [orgB]))[0].id
await q("insert into public.push_inscricoes(user_id,endpoint,p256dh,auth) values($1,'https://push.example.invalid/b','k','a')", [B])
await q("insert into public.documentos(org_id,nome,categoria,validade) values($1,'CND federal','certidao','2027-06-01')", [orgB])
await q("insert into public.processos(org_id,empresa_id,objeto,etapa,data_abertura) values($1,$2,'Papel A4','proposta','2026-12-14 14:00-03')", [orgB, empB])
const token = (await q('select token from licitaflow_lembretes.config'))[0].token

// ---------------------------------------------------------------- instalação
const cfg0 = (await q('select ativo, ia_redige, revisao, max_dia from public.engajamento_config'))[0]
ok(cfg0.ativo === false && cfg0.ia_redige === true && cfg0.revisao === false && cfg0.max_dia === 2, 'nasce desligada, com IA e sem revisão, até 2 por dia')
ok((await q('select count(*)::int n from public.engajamento_modelos'))[0].n === 26, '26 modelos prontos (22 + 4 do Plano de hoje)')
ok((await q("select licitaflow_engajamento.disparar('2026-12-14 09:15-03') n"))[0].n === 0, 'desligada: a rotina não manda nada')
ok((await q('select count(*)::int n from public.engajamento_mensagens'))[0].n === 0, 'nenhuma mensagem criada com a rotina desligada')

// ---------------------------------------------------------------- permissões
ok((await como('authenticated', A, 'select * from public.engajamento_config')).length === 0, 'cliente não lê a configuração')
ok((await como('authenticated', A, 'select * from public.engajamento_modelos')).length === 0, 'cliente não lê os modelos')
ok(await falha(() => como('authenticated', A, 'select public.admin_engajamento_previa($1)', [orgA])), 'cliente não vê a prévia')
ok(await falha(() => como('authenticated', A, 'select public.admin_engajamento_rodar()')), 'cliente não roda a rotina')
ok(await falha(() => como('anon', '', 'select public.admin_engajamento_painel()')), 'anônimo não vê o painel')
ok(await falha(() => como('authenticated', A, 'select public.engajamento_rascunhos($1)', [token])), 'rascunhos só pelo servidor')
ok(await falha(() => q("select public.engajamento_rascunhos('errado')")), 'token errado é recusado')
ok(await falha(() => como('authenticated', A, 'select licitaflow_engajamento.disparar()')), 'funções internas fechadas')
await como('authenticated', M, 'update public.engajamento_config set ia_redige = false, ativo = true')
ok((await q('select ativo from public.engajamento_config'))[0].ativo === true, 'master liga a rotina')
ok(await falha(() => como('authenticated', M, "update public.engajamento_config set manha = '05:00'")), 'turno fora das 7h às 21h é recusado')
ok(await falha(() => como('authenticated', M, "insert into public.engajamento_modelos(titulo,texto,gatilho) values('Oi','Texto qualquer','inventado')")), 'gatilho desconhecido é recusado')
ok(await falha(() => como('authenticated', M, "insert into public.engajamento_modelos(titulo,texto,link) values('Oi','Texto qualquer','https://fora.example')")), 'link fora do app é recusado')

// ---------------------------------------------------------------- textos
ok((await q(`select licitaflow_engajamento.preencher('Bom dia, {nome}! Você tem {disputas_hoje} disputa(s).', '{"nome":"","disputas_hoje":2}') t`))[0].t === 'Bom dia! Você tem 2 disputa(s).', 'sem nome, o vocativo sai da frase')
ok((await q(`select licitaflow_engajamento.preencher('{nome}, faz {dias_sem_abrir} dias', '{"nome":"","dias_sem_abrir":4}') t`))[0].t === 'Faz 4 dias', 'frase começa com maiúscula sem o nome')
ok((await q(`select licitaflow_engajamento.preencher('Oi, {nome}', '{"nome":"Bruna"}') t`))[0].t === 'Oi, Bruna', 'com nome, o nome entra')

// ---------------------------------------------------------------- prévia
const previaA = (await como('authenticated', M, 'select public.admin_engajamento_previa($1) p', [orgA]))[0].p
ok(previaA.gatilhos.includes('sem_empresa') && previaA.turnos[0].modelo === 'setup-empresa', 'prévia: quem não cadastrou a empresa recebe primeiro o passo que falta')
ok(new Set(previaA.turnos.filter((t) => t.modelo).map((t) => t.modelo)).size === previaA.turnos.filter((t) => t.modelo).length, 'prévia não repete modelo no dia')
ok((await q('select count(*)::int n from public.engajamento_mensagens'))[0].n === 0, 'prévia não grava nada')

// ---------------------------------------------------------------- segunda-feira, rotina ligada, sem IA
await q("select licitaflow_engajamento.disparar('2026-12-14 09:15-03')")
let msgs = await q("select org_id, turno, modelo_id, status, titulo, texto from public.engajamento_mensagens where dia = '2026-12-14' order by turno")
const mA = msgs.find((m) => m.org_id === orgA), mB = msgs.find((m) => m.org_id === orgB)
ok(mA?.modelo_id === 'setup-empresa' && mA.status === 'enviada', 'manhã: Org A recebe "cadastre sua empresa"')
ok(mB?.modelo_id === 'manha-disputa' && mB.texto.startsWith('Bom dia, Bruna! Você tem 1 disputa(s) hoje'), 'manhã: Org B recebe a disputa do dia com o nome e o número')
ok((await q("select count(*)::int n from public.notificacoes where tipo = 'engajamento' and org_id = $1 and user_id = $2", [orgB, B]))[0].n === 1, 'a mensagem vai para o sino da pessoa')
ok((await q("select count(*)::int n from public.notificacoes_envios where org_id = $1 and origem = 'ia' and 'engajamento' = any(chaves) and canal = 'push'", [orgB]))[0].n === 1, 'quem tem push entra na fila do push')
ok((await q('select count(*)::int n from public.notificacoes_envios where org_id = $1', [orgA]))[0].n === 0, 'sem push e sem canal de reserva: só o sino')
await q("select licitaflow_engajamento.disparar('2026-12-14 09:20-03')")
ok((await q("select count(*)::int n from public.engajamento_mensagens where dia = '2026-12-14'"))[0].n === 2, 'o mesmo turno não roda duas vezes')
for (const h of ['12:30', '15:45', '18:10']) await q(`select licitaflow_engajamento.disparar('2026-12-14 ${h}-03')`)
const porOrg = await q("select org_id, count(*)::int n, count(distinct gatilho) filter (where gatilho <> 'sempre')::int g, count(*) filter (where gatilho <> 'sempre')::int ng from public.engajamento_mensagens where dia = '2026-12-14' group by org_id")
ok(porOrg.every((x) => x.n === 2), 'cada cliente recebe exatamente o limite do dia (2), espalhado pelos turnos')
ok(porOrg.every((x) => x.g === x.ng), 'a mesma situação não se repete no dia')
await q("select licitaflow_engajamento.disparar('2026-12-14 21:30-03')")
ok((await q("select count(*)::int n from public.engajamento_mensagens where dia = '2026-12-14'"))[0].n === 4, 'turno com mais de 2 h de atraso não roda')

// Descanso: o modelo enviado na segunda não volta na terça.
await q("select licitaflow_engajamento.disparar('2026-12-15 09:15-03')")
ok((await q("select count(*)::int n from public.engajamento_mensagens where org_id = $1 and modelo_id = 'setup-empresa'", [orgA]))[0].n === 1, 'modelo descansa os dias configurados antes de voltar ao cliente')

// Sábado fora dos dias da rotina.
ok((await q("select licitaflow_engajamento.disparar('2026-12-19 09:15-03') n"))[0].n === 0, 'fora dos dias escolhidos, nada sai')

// Cliente pausado.
await como('authenticated', M, 'insert into public.engajamento_clientes(org_id, pausado) values ($1, true)', [orgB])
await q("select licitaflow_engajamento.disparar('2026-12-16 09:15-03')")
ok((await q("select count(*)::int n from public.engajamento_mensagens where org_id = $1 and dia = '2026-12-16'", [orgB]))[0].n === 0, 'cliente pausado não recebe')
await como('authenticated', M, 'update public.engajamento_clientes set pausado = false, max_dia = 0, orientacao = $2 where org_id = $1', [orgB, 'Cliente do ramo de papelaria'])
await q("select licitaflow_engajamento.disparar('2026-12-16 12:30-03')")
ok((await q("select count(*)::int n from public.engajamento_mensagens where org_id = $1 and dia = '2026-12-16'", [orgB]))[0].n === 0, 'limite próprio do cliente (0) vale sobre o geral')
await como('authenticated', M, 'update public.engajamento_clientes set max_dia = null where org_id = $1', [orgB])

// ---------------------------------------------------------------- com IA (botão "Rodar agora", relógio real)
await como('authenticated', M, 'update public.engajamento_config set ia_redige = true, ativo = false, orientacao = $1', ['Destaque a Sentinela esta semana'])
await q('delete from public.engajamento_mensagens')
ok((await como('authenticated', M, "select public.admin_engajamento_rodar('manha') n"))[0].n === 2, 'botão "Rodar agora" roda o turno para todos, mesmo com a rotina desligada')
let msgs2 = await q('select id, org_id, status from public.engajamento_mensagens')
ok(msgs2.length === 2 && msgs2.every((m) => m.status === 'rascunho'), 'com a IA, a mensagem fica como rascunho')
const rasc = (await q('select public.engajamento_rascunhos($1) r', [token]))[0].r
const rB = rasc.find((r) => r.cliente === 'Org B')
ok(rasc.length === 2 && rB.orientacao_geral === 'Destaque a Sentinela esta semana' && rB.orientacao_cliente === 'Cliente do ramo de papelaria' && rB.tom === 'animado' && rB.sinais.empresa === 'B Comércio' && rB.org_id === orgB, 'rascunhos levam o cliente, sinais, tom e orientações para a IA')
ok((await q('select public.engajamento_publicar($1, $2, $3, $4) r', [token, rB.id, 'Bruna, sua semana', 'Texto reescrito pela IA para a Bruna.']))[0].r === true, 'servidor publica o texto da IA')
const pub = (await q('select status, titulo, redigida_por_ia from public.engajamento_mensagens where id = $1', [rB.id]))[0]
ok(pub.status === 'enviada' && pub.titulo === 'Bruna, sua semana' && pub.redigida_por_ia, 'mensagem sai com o texto da IA')
ok((await q('select public.engajamento_publicar($1, $2, $3, $4) r', [token, rB.id, 'Outra', 'Outro texto qualquer']))[0].r === false, 'a mesma mensagem não sai duas vezes')
// A IA não respondeu: depois de 20 minutos sai o texto pronto.
const rA = rasc.find((r) => r.cliente === 'Org A')
await q("update public.engajamento_mensagens set created_at = now() - interval '25 minutes' where id = $1", [rA.id])
await q('select licitaflow_engajamento.disparar()')
const semIA = (await q('select status, redigida_por_ia from public.engajamento_mensagens where id = $1', [rA.id]))[0]
ok(semIA.status === 'enviada' && !semIA.redigida_por_ia, 'sem resposta da IA em 20 min, sai o texto pronto')

// ---------------------------------------------------------------- revisão do master
await q('delete from public.engajamento_mensagens')
await como('authenticated', M, 'update public.engajamento_config set revisao = true, ia_redige = false')
ok((await como('authenticated', M, "select public.admin_engajamento_rodar('almoco') n"))[0].n === 2, 'rodar o meio do dia com revisão ligada')
const hoje = (await q("select (now() at time zone 'America/Sao_Paulo')::date::text d"))[0].d
msgs = await q("select id, org_id, status from public.engajamento_mensagens where dia = $1 and turno = 'almoco'", [hoje])
ok(msgs.every((m) => m.status === 'revisao'), 'com revisão ligada, as mensagens esperam o master')
const vA = msgs.find((m) => m.org_id === orgA).id, vB = msgs.find((m) => m.org_id === orgB).id
ok((await como('authenticated', M, 'select public.admin_engajamento_revisar($1, $2, $3, $4) r', [vB, 'aprovar', 'Título ajustado', 'Texto ajustado pelo master']))[0].r === true, 'master aprova com o texto ajustado')
ok((await q('select status, texto from public.engajamento_mensagens where id = $1', [vB]))[0].texto === 'Texto ajustado pelo master', 'sai o texto ajustado')
ok((await como('authenticated', M, "select public.admin_engajamento_revisar($1, 'descartar') r", [vA]))[0].r === true, 'master descarta')
ok((await q('select status from public.engajamento_mensagens where id = $1', [vA]))[0].status === 'descartada', 'descartada não sai')
ok((await como('authenticated', M, "select public.admin_engajamento_rodar('almoco', array[$1::uuid]) n", [orgA]))[0].n === 0, 'turno já rodado para o cliente não repete')

// ---------------------------------------------------------------- painel
await q("update public.notificacoes set lida_em = now() where tipo = 'engajamento' and org_id = $1 and titulo = 'Título ajustado'", [orgB])
const painel = (await como('authenticated', M, 'select public.admin_engajamento_painel(30) p'))[0].p
const linhaB = painel.hoje.find((x) => x.id === vB)
ok(linhaB?.status === 'enviada' && linhaB.lida === true && linhaB.cliente === 'Org B', 'painel mostra a mensagem do dia e se foi lida')
ok(painel.dias.length >= 1 && painel.clientes.some((c) => c.org_id === orgB && c.enviadas >= 1), 'painel resume os dias e cada cliente')

// Revisão esquecida expira no dia seguinte.
await q("insert into public.engajamento_mensagens(org_id, dia, turno, gatilho, titulo, texto, status) values ($1, '2026-12-01', 'manha', 'sempre', 'Velha', 'Mensagem antiga', 'revisao')", [orgA])
await q('select licitaflow_engajamento.disparar()')
ok((await q("select status from public.engajamento_mensagens where titulo = 'Velha'"))[0].status === 'descartada', 'revisão de dia anterior expira sem sair')

// ---------------------------------------------------------------- rotina pessoal (migração 20261222120000)
await q("update auth.users set last_sign_in_at = '2026-12-14 08:00-03' where id in ($1, $2)", [A, B])
const rotinaDe = async (u, dia) => q('select bloco, momento, status, titulo, texto from public.engajamento_rotina where user_id = $1 and dia = $2 order by created_at', [u, dia])
const sinoDe = async (u) => (await q("select count(*)::int n from public.notificacoes where user_id = $1 and tipo = 'engajamento'", [u]))[0].n
const salvarRotina = (u, a) => como('authenticated', u, 'select public.engajamento_minha_rotina_salvar($1,$2,$3,$4,$5,$6,$7,$8) r', a)
ok((await q("select licitaflow_engajamento.rotina_pessoal('2026-12-15 08:05-03') n"))[0].n === 0, 'rotina pessoal nasce desligada')
ok(await falha(() => como('authenticated', A, 'update public.engajamento_config set rotina_pessoal = true')) || (await q('select rotina_pessoal from public.engajamento_config'))[0].rotina_pessoal === false, 'cliente não liga a rotina pessoal')
await como('authenticated', M, 'update public.engajamento_config set rotina_pessoal = true, ativo = false')
ok(await falha(() => salvarRotina(B, [true, 'Marte/Base_Alfa', '08:00', '12:00', '17:00', true, true, true])), 'fuso desconhecido é recusado')
ok(await falha(() => salvarRotina(B, [true, 'America/Sao_Paulo', '03:00', '12:00', '17:00', true, true, true])), 'planejamento fora das 5h às 11h é recusado')
ok(await falha(() => como('anon', '', 'select public.engajamento_minha_rotina()')), 'anônimo não lê preferências')

// Terça 15/12, 8h05: planejamento para cada pessoa, só com o que falta.
ok((await q("select count(*)::int n from licitaflow_engajamento.rotina_pendentes('2026-12-15 07:55-03')"))[0].n === 0, 'antes das 8h nada chega')
const sinoB0 = await sinoDe(B)
ok((await q("select licitaflow_engajamento.rotina_pessoal('2026-12-15 08:05-03') n"))[0].n === 2, '8h: planejamento para as duas pessoas')
let xA = (await rotinaDe(A, '2026-12-15'))[0], xB = (await rotinaDe(B, '2026-12-15'))[0]
ok(xA.momento === 'planejamento' && xA.texto.includes('1 meta para hoje: Cadastrar a sua empresa'), 'planejamento cita a meta que falta, com o número real')
ok(xB.status === 'enviada' && xB.titulo === 'Seu plano para hoje', 'B recebe o plano de hoje')
ok(await sinoDe(B) === sinoB0 + 1 && (await q("select count(*)::int n from public.notificacoes_envios where user_id = $1 and refs[1] like 'rot:%' and canal = 'push'", [B]))[0].n === 1, 'vai ao sino e à fila de push de quem tem aparelho')
ok((await q("select licitaflow_engajamento.rotina_pessoal('2026-12-15 08:20-03') n"))[0].n === 0, 'cada momento sai uma vez por dia')
// A cumpre a meta antes do meio-dia: o acompanhamento não lembra o que já foi feito.
await q("insert into public.empresas(org_id,cnpj,razao_social) values($1,'98765432000110','A Ltda')", [orgA])
const sinoA0 = await sinoDe(A)
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-15 12:05-03')")
xA = (await rotinaDe(A, '2026-12-15')).find((r) => r.bloco === 'meio')
ok(xA.status === 'sem_pendencia' && await sinoDe(A) === sinoA0, 'meta cumprida: o acompanhamento não manda nada')
xB = (await rotinaDe(B, '2026-12-15')).find((r) => r.bloco === 'meio')
ok(xB?.status === 'enviada' && /\d+ de \d+ metas de hoje cumpridas\. Falta:/.test(xB.texto), 'acompanhamento de B traz quantas cumpriu e o que falta')

// Fuso da pessoa: B no Acre (2 h atrás de Brasília) recebe às 8h de lá.
ok((await salvarRotina(B, [true, 'America/Rio_Branco', '08:00', null, '17:00', true, true, true]))[0].r === true, 'pessoa muda o fuso e desliga o acompanhamento')
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-16 08:05-03')")
ok((await rotinaDe(B, '2026-12-16')).length === 0 && (await rotinaDe(A, '2026-12-16')).length === 1, '8h de Brasília: só quem está em Brasília recebe')
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-16 10:05-03')")
ok((await rotinaDe(B, '2026-12-16'))[0]?.momento === 'planejamento', '8h do Acre (10h de Brasília): B recebe')
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-16 14:05-03')")
ok(!(await rotinaDe(B, '2026-12-16')).some((r) => r.bloco === 'meio'), 'acompanhamento desligado não sai')
ok((await como('authenticated', A, 'select * from public.engajamento_usuarios')).length === 0, 'cada pessoa só vê as próprias preferências')
await salvarRotina(B, [true, 'America/Sao_Paulo', '08:00', '12:00', '17:00', true, true, true])

// Sexta: resumo da semana no lugar da revisão; sábado fora dos dias da rotina.
await como('authenticated', B, "select public.plano_meta_salvar($1,'Decidir 5 oportunidades na semana','oportunidades',5,'semana')", [orgB])
await como('authenticated', B, "select public.plano_meta_salvar($1,'Dois processos no mês','processos',2,'mes')", [orgB])
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-18 17:05-03')")
xB = (await rotinaDe(B, '2026-12-18')).find((r) => r.bloco === 'fim')
ok(xB?.momento === 'sexta' && xB.titulo === 'Resumo da semana' && xB.texto.includes('Decidir 5 oportunidades na semana: 0 de 5'), 'sexta 17h: resumo da semana com realizado e alvo')
ok((await q("select count(*)::int n from licitaflow_engajamento.rotina_pendentes('2026-12-19 08:05-03')"))[0].n === 0, 'sábado fora dos dias da rotina')
// Segunda: planejamento da semana.
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-21 08:05-03')")
xB = (await rotinaDe(B, '2026-12-21'))[0]
ok(xB?.momento === 'semana' && xB.texto.startsWith('Metas da semana: Decidir 5 oportunidades na semana (alvo 5)'), 'segunda 8h: planejamento da semana com as metas da semana')
// Último dia do mês: fechamento.
await q("select licitaflow_engajamento.rotina_pessoal('2026-12-31 17:05-03')")
xB = (await rotinaDe(B, '2026-12-31')).find((r) => r.bloco === 'fim')
ok(xB?.momento === 'mes' && xB.titulo === 'Fechamento de dezembro' && xB.texto.includes('Dois processos no mês: 1 de 2'), 'último dia do mês: fechamento com o realizado real do mês (1 processo)')
await salvarRotina(B, [true, 'America/Sao_Paulo', '08:00', '12:00', '17:00', true, true, false])
await q("delete from public.engajamento_rotina where user_id = $1 and dia = '2026-12-31'", [B])
ok((await q("select momento from licitaflow_engajamento.rotina_pendentes('2026-12-31 17:05-03', $1)", [B]))[0]?.momento === 'revisao', 'com o fechamento do mês desligado, o último dia tem a revisão de sempre')

// Prévia, painel do master e desligar por pessoa.
const minha = (await como('authenticated', B, 'select public.engajamento_minha_rotina($1) r', [orgB]))[0].r
ok(minha.liberada && minha.fuso === 'America/Sao_Paulo' && minha.mes === false && minha.previa.length === 6 && minha.ultimas.length >= 3, 'pessoa vê preferências, prévia de cada momento e as últimas mensagens')
ok(await falha(() => como('authenticated', A, 'select public.admin_engajamento_rotina_resumo()')), 'cliente não vê o resumo do master')
const resumoRot = (await como('authenticated', M, 'select public.admin_engajamento_rotina_resumo() r'))[0].r
ok(resumoRot.enviadas_7d >= 1 && resumoRot.sem_pendencia_7d >= 1, 'master vê o que a rotina pessoal mandou')
await salvarRotina(B, [false, 'America/Sao_Paulo', '08:00', '12:00', '17:00', true, true, true])
ok((await q("select count(*)::int n from licitaflow_engajamento.rotina_pendentes('2027-01-05 08:05-03', $1)", [B]))[0].n === 0, 'quem desliga não recebe a rotina pessoal')
await como('authenticated', M, 'update public.engajamento_config set revisao = false, ia_redige = false')
const sinoB1 = await sinoDe(B)
ok((await como('authenticated', M, "select public.admin_engajamento_rodar('tarde', array[$1::uuid]) n", [orgB]))[0].n === 1, 'turno da IA de engajamento roda para a empresa')
ok(await sinoDe(B) === sinoB1, 'quem desligou também não recebe as mensagens dos turnos')
await como('authenticated', M, 'update public.engajamento_config set rotina_pessoal = false')
ok((await q("select licitaflow_engajamento.rotina_pessoal('2027-01-05 08:05-03') n"))[0].n === 0, 'master desliga: nada sai')

console.log(`\n${n} verificações da IA de engajamento passaram`)
await db.close()
