// Ensaia a migration 20261218120000 (Radar integrado ao funil, ações em massa, carteira de fornecedores)
// num Postgres em memória. Uso: node scripts/test-radar-funil.mjs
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
// Reaplica os grants restritos da migration (o grant amplo acima é só do ambiente de teste, como nos outros ensaios).
await db.exec('revoke insert, update, delete on public.acoes_auditoria, public.radar_sugestoes, public.processos_lixeira from authenticated')

let n = 0
const ok = (v, m) => { if (!v) { console.log('FAIL', m); process.exit(1) } n++; console.log('PASS', m) }
const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222'
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'a@t.com'), ('${U2}', 'b@t.com')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec(`reset role; select set_config('request.jwt.sub', '', false);`) }
}
const falha = async (uid, sql, params) => { try { await como(uid, sql, params); return false } catch { return true } }

const o1 = (await como(U1, `select public.criar_organizacao('Org Ana', 'fornecedor') id`))[0].id
const o2 = (await como(U2, `select public.criar_organizacao('Org Beto', 'fornecedor') id`))[0].id
await db.exec(`update public.organizations set plano = 'profissional'`)
const e1 = (await como(U1, `insert into public.empresas (org_id, cnpj, razao_social, uf, palavras_chave) values ($1, '12345678000190', 'Papelaria Ana LTDA', 'MG', '{papel,toner}') returning id`, [o1]))[0].id
const e2 = (await como(U2, `insert into public.empresas (org_id, cnpj, razao_social, palavras_chave) values ($1, '98765432000110', 'Beto LTDA', '{papel}') returning id`, [o2]))[0].id
await db.exec(`update public.plataforma_modulos set estado = 'liberado' where id = 'agentes'`)

const edital = (i, objeto, uf, dias, valor = 1000) => db.query(
  `insert into public.oportunidades_indice (controle, objeto, orgao_cnpj, orgao_nome, uf, modalidade, portal_id, publicacao, encerramento, situacao, valor, srp, compra)
   values ($1, $2, '11222333000144', 'Prefeitura ' || $3, $3, 6, 'comprasnet', now() - interval '1 day', now() + ($4 || ' days')::interval, 1, $5, false, $6)`,
  [`11222333000144-1-${String(i).padStart(6, '0')}/2026`, objeto, uf, String(dias), valor,
    JSON.stringify({ numeroControlePNCP: `11222333000144-1-${String(i).padStart(6, '0')}/2026`, objetoCompra: objeto, modalidadeId: 6, numeroCompra: `9${i}/2026`, orgaoEntidade: { cnpj: '11222333000144', razaoSocial: 'Prefeitura' }, unidadeOrgao: { ufSigla: uf, municipioNome: 'Cidade' } })])
for (let i = 1; i <= 8; i++) await edital(i, `Aquisição de papel A4 lote ${i}`, i % 2 ? 'MG' : 'SP', 5 + i)
await edital(20, 'Compra de toner', 'RJ', 9)

await db.query('select licitaflow_radar.rodada()')
const sugs = async (empresa) => (await db.query('select * from public.radar_sugestoes where empresa_id = $1 order by id', [empresa])).rows
let s = await sugs(e1)
ok(s.length === 9, 'rodada sugere os 9 editais da empresa 1')
ok(s.every((x) => x.status === 'nova' && !x.adicionada_auto), 'modo manual (padrão): nada vai ao funil sozinho')
ok((await db.query('select count(*)::int c from public.processos')).rows[0].c === 0, 'nenhum processo criado no modo manual')

// --- Adição manual, idempotente e concorrente ---
const sid = s[0].id
const r1 = (await como(U1, 'select public.radar_adicionar($1) r', [sid]))[0].r
ok(r1.processo_id && r1.ja_existia === false, 'adicionar ao funil cria o processo no banco')
const p1 = (await db.query('select * from public.processos where id = $1', [r1.processo_id])).rows[0]
ok(p1.etapa === 'captacao' && p1.pncp_controle === s[0].controle && p1.org_id === o1 && p1.modalidade === 'pregao_eletronico' && p1.numero === '91/2026', 'processo com etapa padrão e dados da contratação')
const r2 = (await como(U1, 'select public.radar_adicionar($1) r', [sid]))[0].r
ok(r2.ja_existia === true && r2.processo_id === r1.processo_id, 'segundo clique não duplica: informa que já está no funil')
ok((await db.query('select count(*)::int c from public.processos where pncp_controle = $1', [s[0].controle])).rows[0].c === 1, 'um processo só por contratação')
ok(await falha(U2, 'select public.radar_adicionar($1)', [s[1].id]), 'outra organização não adiciona sugestão alheia')
// Processo criado antes por outro caminho (Oportunidades): o Radar só vincula.
const manual = (await como(U1, `insert into public.processos (org_id, empresa_id, objeto, pncp_controle) values ($1, $2, 'Já existia', $3) returning id`, [o1, e1, s[1].controle]))[0].id
const r3 = (await como(U1, 'select public.radar_adicionar($1) r', [s[1].id]))[0].r
ok(r3.ja_existia === true && r3.processo_id === manual, 'processo existente da mesma contratação é reaproveitado')
ok(await falha(U1, `update public.radar_sugestoes set status = 'excluida' where id = $1`, [s[2].id]) || (await db.query('select status from public.radar_sugestoes where id = $1', [s[2].id])).rows[0].status === 'nova', 'sem escrita direta na tabela de sugestões')

// --- Arquivar / excluir / restaurar (individual e em massa) ---
const arq = (await como(U1, `select public.radar_acao(array[$1]::bigint[], 'arquivar') r`, [s[2].id]))[0].r
ok(arq.processados === 1 && arq.falhas.length === 0, 'arquivar individual')
const lote = [s[3].id, s[4].id, s[5].id]
const exc = (await como(U1, `select public.radar_acao($1::bigint[], 'excluir') r`, [lote]))[0].r
ok(exc.processados === 3, 'excluir em massa (lixeira)')
const arqP = (await como(U1, `select public.radar_acao($1::bigint[], 'arquivar') r`, [[r1 && sid, s[6].id]]))[0].r
ok(arqP.processados === 2, 'arquivar em massa (inclui uma que está no funil)')
ok((await db.query('select arquivado_em from public.processos where id = $1', [r1.processo_id])).rows[0].arquivado_em === null, 'arquivar no Radar não arquiva o processo')
const excP = (await como(U1, `select public.radar_acao(array[$1]::bigint[], 'excluir') r`, [sid]))[0].r
ok(excP.processados === 1 && (await db.query('select count(*)::int c from public.processos where id = $1', [r1.processo_id])).rows[0].c === 1, 'excluir no Radar não exclui o processo')
ok((await db.query('select count(*)::int c from public.oportunidades_indice')).rows[0].c === 9, 'base global intacta')
const cont = (await como(U1, 'select public.radar_contagens($1) r', [o1]))[0].r
ok(cont.excluida === 4 && cont.arquivada === 2 && cont.adicionada === 1 && cont.todas === 5, 'contagens por visão (lixeira, arquivadas, no funil, todas)')
const idsLixeira = (await como(U1, `select public.radar_ids_da_visao($1, 'excluida') r`, [o1]))[0].r
ok(idsLixeira.length === 4, '"todos os resultados filtrados" vem do banco pela mesma regra')
ok(await falha(U2, `select public.radar_ids_da_visao($1, 'excluida')`, [o1]), 'outra organização não lista ids alheios')
const outra = (await como(U2, `select public.radar_acao($1::bigint[], 'restaurar') r`, [idsLixeira]))[0].r
ok(outra.processados === 0 && outra.falhas.length === 4, 'outra organização não restaura (falha por item, sem efeito)')
const rest = (await como(U1, `select public.radar_acao($1::bigint[], 'restaurar') r`, [idsLixeira]))[0].r
ok(rest.processados === 4, 'restaurar em massa')
const depois = Object.fromEntries((await sugs(e1)).map((x) => [x.id, x.status]))
ok(depois[sid] === 'adicionada' && depois[s[3].id] === 'nova', 'restaurada volta ao estado anterior (no funil continua no funil)')
const dup = (await como(U1, `select public.radar_acao(array[$1]::bigint[], 'restaurar') r`, [s[3].id]))[0].r
ok(dup.processados === 0 && dup.falhas[0].motivo, 'restaurar de novo não duplica: informa a falha')
// Persistência: arquivada/excluída não volta na próxima sincronização.
await como(U1, `select public.radar_acao($1::bigint[], 'excluir')`, [[s[3].id]])
await db.exec(`delete from licitaflow_radar.execucoes; update public.radar_perfis set updated_at = now()`)
await db.query('select licitaflow_radar.rodada()')
const apos = await sugs(e1)
ok(apos.length === 9 && apos.find((x) => x.id === s[3].id).status === 'excluida' && apos.find((x) => x.id === s[2].id).status === 'arquivada', 'arquivadas e excluídas não reaparecem após nova sincronização')
const aud = await como(U1, `select modulo, acao, quantidade from public.acoes_auditoria order by id`)
ok(aud.some((a) => a.acao === 'excluir' && a.quantidade === 3) && aud.some((a) => a.acao === 'adicionar_funil'), 'auditoria registra ações individuais e em massa')
ok((await como(U2, `select * from public.acoes_auditoria where org_id = '${o1}'`)).length === 0 && (await como(U1, `select * from public.acoes_auditoria where org_id = '${o1}'`)).length > 0, 'auditoria isolada por organização')

// --- Página e adição em lote ---
const pag = (await como(U1, `select public.radar_pagina($1, 'nova', null, 0, 2) r`, [o1]))[0].r
ok(pag.total >= 2 && pag.lista.length === 2 && pag.lista[0].pontuacao >= pag.lista[1].pontuacao, 'página da visão vem do banco, ordenada e com total')
ok((await como(U1, `select public.radar_pagina($1, 'excluida') r`, [o1]))[0].r.total === (await como(U1, 'select public.radar_contagens($1) r', [o1]))[0].r.excluida, 'página e contagem usam a mesma regra')
ok(await falha(U2, `select public.radar_pagina($1, 'nova')`, [o1]), 'outra organização não lê a página')
const novas = (await como(U1, `select public.radar_ids_da_visao($1, 'nova') r`, [o1]))[0].r.slice(0, 2)
const lot = (await como(U1, 'select public.radar_adicionar_lote($1::bigint[]) r', [[...novas, s[3].id, 999999]]))[0].r
ok(lot.adicionadas.length === 2 && lot.falhas.some((f) => f.motivo === 'Está na lixeira') && lot.falhas.some((f) => f.motivo === 'Não encontrada'), 'adicionar em lote: processa, pula lixeira e informa falhas')
const lot2 = (await como(U1, 'select public.radar_adicionar_lote($1::bigint[]) r', [novas]))[0].r
ok(lot2.adicionadas.length === 0 && lot2.ja_existiam.length === 2, 'adicionar em lote de novo não duplica (já estavam no funil)')
await como(U1, `select public.radar_acao($1::bigint[], 'arquivar')`, [novas])

// --- Modo automático ---
await como(U1, `insert into public.radar_perfis (empresa_id, org_id, modo, compat_min, limite_dia, etapa_inicial) values ($1, $2, 'automatico', 60, 2, 'analise')
  on conflict (empresa_id) do update set modo = 'automatico', compat_min = 60, limite_dia = 2, etapa_inicial = 'analise'`, [e1, o1])
ok((await db.query('select automacao_autorizada_em, automacao_autorizada_por from public.radar_perfis where empresa_id = $1', [e1])).rows[0].automacao_autorizada_por === U1, 'autorização do modo automático registrada (quem e quando)')
const antes = (await db.query('select count(*)::int c from public.processos')).rows[0].c
await db.query('select licitaflow_radar.automatizar($1)', [e1])
ok((await db.query('select count(*)::int c from public.processos')).rows[0].c === antes, 'sem o recurso liberado pelo master, o automático não age')
for (let i = 30; i <= 32; i++) await edital(i, `Papel A4 para secretarias ${i}`, 'MG', 12)
await db.exec(`delete from licitaflow_radar.execucoes; update public.radar_perfis set updated_at = now()`)
await db.query('select licitaflow_radar.buscar_base($1)', [e1])
await db.query(`insert into public.plataforma_modulos (id, estado) values ('recurso-radar-automatico', 'liberado') on conflict (id) do update set estado = 'liberado'`)
// O processo da sugestão 7 vai para a lixeira: o automático não pode recriá-lo.
const s7 = apos.find((x) => x.id === s[7].id)
const p7 = (await como(U1, `insert into public.processos (org_id, empresa_id, objeto, pncp_controle) values ($1, $2, 'Excluído pelo usuário', $3) returning id`, [o1, e1, s7.controle]))[0].id
await como(U1, 'select public.processos_para_lixeira(array[$1]::uuid[])', [p7])
const feitos = (await db.query('select licitaflow_radar.automatizar($1) n', [e1])).rows[0].n
const autos = (await db.query('select s.*, p.etapa from public.radar_sugestoes s join public.processos p on p.id = s.processo_id where s.adicionada_auto')).rows
ok(feitos === 2 && autos.length === 2 && autos.every((a) => a.etapa === 'analise'), 'automático respeita o limite do dia e a etapa inicial configurada')
ok(!autos.some((a) => a.controle === s7.controle) && (await db.query('select count(*)::int c from public.processos where pncp_controle = $1', [s7.controle])).rows[0].c === 0, 'automático não recria processo que está na lixeira')
ok((await db.query('select licitaflow_radar.automatizar($1) n', [e1])).rows[0].n === 0, 'limite diário: nova rodada no mesmo dia não adiciona mais')
ok(!(await sugs(e1)).some((x) => ['arquivada', 'excluida'].includes(x.status) && x.adicionada_auto), 'automático não toca nas arquivadas/excluídas')
await como(U1, `update public.radar_perfis set modo = 'manual' where empresa_id = $1`, [e1])
ok((await db.query('select automacao_autorizada_em from public.radar_perfis where empresa_id = $1', [e1])).rows[0].automacao_autorizada_em === null, 'voltar ao manual revoga a autorização')
ok(await falha(U1, `update public.radar_perfis set limite_dia = 999 where empresa_id = $1`, [e1]), 'limite diário de automações tem teto')

// --- Processos em lote ---
const procs = (await como(U1, `insert into public.processos (org_id, empresa_id, objeto) values ($1, $2, 'A'), ($1, $2, 'B'), ($1, $2, 'C') returning id`, [o1, e1])).map((x) => x.id)
const mov = (await como(U1, `select public.processos_lote($1::uuid[], 'mover', 'proposta') r`, [procs]))[0].r
ok(mov.processados === 3 && (await db.query(`select count(*)::int c from public.processos where etapa = 'proposta'`)).rows[0].c === 3, 'mover em massa numa chamada só')
const col = (await como(U1, `insert into public.processo_colunas (org_id, nome, cor, ordem) values ($1, 'Minha', '#123456', 1) returning id`, [o1]))[0].id
ok((await como(U1, `select public.processos_lote($1::uuid[], 'mover', $2) r`, [[procs[0]], `c:${col}`]))[0].r.processados === 1, 'mover para coluna do cliente')
const arqL = (await como(U1, `select public.processos_lote($1::uuid[], 'arquivar') r`, [procs]))[0].r
ok(arqL.processados === 3 && (await db.query('select arquivado_por from public.processos where id = $1', [procs[1]])).rows[0].arquivado_por === U1, 'arquivar em massa registra quem arquivou')
ok((await como(U1, `select public.processos_lote($1::uuid[], 'arquivar') r`, [procs]))[0].r.falhas.length === 3, 'arquivar de novo informa as falhas')
await como(U1, `select public.processos_lote($1::uuid[], 'desarquivar')`, [procs])
const pc = (await db.query('select etapa, coluna_id from public.processos where id = $1', [procs[0]])).rows[0]
ok(pc.etapa === 'proposta' && pc.coluna_id === col, 'desarquivar volta para a etapa/coluna anterior')
ok((await como(U2, `select public.processos_lote($1::uuid[], 'arquivar') r`, [procs]))[0].r.processados === 0, 'outra organização não mexe nos processos')
ok(await falha(U1, `select public.processos_lote($1::uuid[], 'mover', 'inexistente')`, [procs]), 'etapa inválida recusada')

// --- Carteira de fornecedores e vínculo que sobrevive à lixeira ---
const forn = (await como(U1, `insert into public.fornecedores_carteira (org_id, chave, nome, pais, tipo, favorito) values ($1, 'cnpj:12345678000199', 'Fábrica X', 'Brasil', 'fabricante', true) returning id`, [o1]))[0].id
ok(await falha(U1, `insert into public.fornecedores_carteira (org_id, chave, nome) values ($1, 'cnpj:12345678000199', 'Duplicado')`, [o1]), 'carteira sem duplicidade por organização')
ok(await falha(U1, `insert into public.fornecedores_carteira (org_id, chave, nome) values ($1, 'qualquer coisa', 'X')`, [o1]), 'chave estável validada')
ok((await como(U2, 'select * from public.fornecedores_carteira')).length === 0, 'carteira isolada entre clientes')
ok(await falha(U2, `insert into public.fornecedores_vinculos (org_id, carteira_id, processo_id) values ($1, $2, $3)`, [o2, forn, procs[1]]), 'outra organização não vincula fornecedor alheio')
await como(U1, `insert into public.fornecedores_vinculos (org_id, carteira_id, processo_id, item) values ($1, $2, $3, 'Item 1')`, [o1, forn, procs[1]])
await como(U1, 'select public.processos_para_lixeira(array[$1]::uuid[])', [procs[1]])
ok((await db.query('select count(*)::int c from public.fornecedores_vinculos')).rows[0].c === 0 && (await db.query('select count(*)::int c from public.fornecedores_carteira')).rows[0].c === 1, 'excluir processo guarda o vínculo na lixeira e preserva o fornecedor')
const restL = (await como(U1, 'select public.processos_restaurar_lote($1::uuid[]) r', [[procs[1], '00000000-0000-0000-0000-000000000000']]))[0].r
ok(restL.processados === 1 && restL.falhas.length === 1, 'restaurar em lote: um ok, outro com falha informada')
ok((await db.query('select count(*)::int c from public.fornecedores_vinculos where processo_id = $1', [procs[1]])).rows[0].c === 1, 'restauração devolve o vínculo com o fornecedor')

console.log(`\n${n} verificações do Radar/Processos/Fornecedores passaram.`)
