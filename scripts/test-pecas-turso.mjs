// Peças no Turso: o Supabase só guarda a fila (migration 20261211160000) e avança depois da gravação no Turso.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
const db = new PGlite()
await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;
 grant usage on schema auth,public to authenticated,anon,service_role;`)
for (const f of ['20261117035403_indice_oportunidades', '20261121000032_pecas_juridicas', '20261121000033_pecas_data_sessao', '20261121000034_pecas_texto', '20261130142447_juridico_fontes_federais', '20261211160000_pecas_no_turso']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))

let asserts = 0
function ok(v, m) { if (!v) throw Error(m); asserts++; console.log('PASS', m) }
async function falha(p, m) { try { await p } catch { return ok(true, m) } throw Error(m) }
const uid = '11111111-1111-1111-1111-111111111111'
async function como(role, sql, params = []) {
  await db.exec(`set role ${role};select set_config('request.jwt.sub','${role === 'authenticated' ? uid : ''}',false)`)
  try { return await db.query(sql, params) } finally { await db.exec('reset role') }
}
const token = (await db.query('select token from licitaflow_juridico.config')).rows[0].token

const prox = (await como('service_role', 'select public.pecas_coleta_proximo($1) r', [token])).rows[0].r
ok(prox.janela === 90 && prox.chars === 2000 && prox.pagina === 1, 'o próximo dia traz a janela e o tamanho do texto')
await falha(como('service_role', 'select public.pecas_coleta_avancar($1,$2,$3,1,2,50,3)', ['errado', prox.dia, prox.passada]), 'token errado não avança a fila')
await falha(como('authenticated', 'select public.pecas_coleta_avancar($1,$2,$3,1,2,50,3)', [token, prox.dia, prox.passada]), 'cliente não avança a fila')
await como('service_role', 'select public.pecas_coleta_avancar($1,$2,$3,1,2,50,3)', [token, prox.dia, prox.passada])
let d = (await db.query('select * from licitaflow_juridico.dias where dia=$1 and passada=$2', [prox.dia, prox.passada])).rows[0]
ok(d.proxima_pagina === 2 && d.processos === 50 && d.com_pecas === 3 && d.concluido_em === null && d.tentado_em === null, 'a página 1 de 2 avança a fila sem concluir o dia')
await como('service_role', 'select public.pecas_coleta_avancar($1,$2,$3,2,2,20,1)', [token, prox.dia, prox.passada])
d = (await db.query('select * from licitaflow_juridico.dias where dia=$1 and passada=$2', [prox.dia, prox.passada])).rows[0]
ok(d.processos === 70 && d.com_pecas === 4 && d.concluido_em !== null, 'a última página conclui o dia e soma os contadores')
ok((await db.query('select ultima_coleta from licitaflow_juridico.config')).rows[0].ultima_coleta !== null, 'marca a última coleta')
ok((await db.query('select count(*)::int n from public.pecas_juridicas')).rows[0].n === 0, 'nada é gravado no Postgres')

const st = (await como('authenticated', 'select public.pecas_fila_status() r')).rows[0].r
ok(st.diasConcluidos === 1 && st.diasPendentes > 0 && st.janela === 90 && st.ultimaColeta, 'andamento da fila para a tela')
ok((await como('anon', 'select public.pecas_fila_status() r').catch(() => ({ rows: [{ r: null }] }))).rows[0].r === null, 'anônimo não vê o andamento')

// Fim da passagem (migration 20261211170000): sem tabelas no Postgres, janela de 1 ano, passada 1 relida.
await db.exec(readFileSync('supabase/migrations/20261211170000_pecas_fora_do_postgres.sql', 'utf8'))
ok((await db.query("select count(*)::int n from pg_class where relname in ('pecas_juridicas','pecas_processos','federal_codigo')")).rows[0].n === 0, 'tabelas antigas e sequência saem do Postgres')
ok((await db.query("select count(*)::int n from pg_proc where proname in ('buscar_pecas','pecas_status','pecas_coleta_gravar')")).rows[0].n === 0, 'funções que liam as tabelas saem')
ok((await db.query('select janela_dias from licitaflow_juridico.config')).rows[0].janela_dias === 365, 'janela de 1 ano')
ok((await db.query('select count(*)::int n from licitaflow_juridico.dias where passada = 1 and concluido_em is not null')).rows[0].n === 0, 'a passada 1 é relida (texto dos PDFs)')
const p2 = (await db.query("select count(*)::int n, count(*) filter (where concluido_em is null)::int pendentes from licitaflow_juridico.dias where passada = 2 and dia < current_date - 90")).rows[0]
ok(p2.n === 275 && p2.pendentes === 0, 'dias antigos não têm passada 2')
const p1 = (await como('service_role', 'select public.pecas_coleta_proximo($1) r', [token])).rows[0].r
ok(p1.janela === 365 && p1.passada === 1, 'a fila segue pela passada 1 com a janela nova')
ok((await db.query('select count(*)::int n from licitaflow_juridico.dias where passada = 1')).rows[0].n === 345, 'a fila cobre 345 dias de sessão (21 a 365 dias atrás)')
await db.query("insert into licitaflow_juridico.federal_paginas(fonte,url,reserva) values('pf','https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/x','00000000-0000-0000-0000-000000000001')")
const args = [token, 'pf', 'https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/x', '00000000-0000-0000-0000-000000000001']
await falha(como('service_role', "select public.pecas_federais_gravar($1,$2,$3,$4::uuid,'[]','[{\"url\":\"x\"}]')", args), 'processos federais não vão mais para o Postgres')
const g = (await como('service_role', "select public.pecas_federais_gravar($1,$2,$3,$4::uuid,'[{\"url\":\"https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/y\"}]','[]') r", args)).rows[0].r
ok(g.paginas_descobertas === 1 && (await db.query("select count(*)::int n from licitaflow_juridico.federal_paginas where url like '%/2026/y'")).rows[0].n === 1, 'a coleta federal ainda guarda as páginas descobertas')
console.log(`\n${asserts} verificações OK`)
