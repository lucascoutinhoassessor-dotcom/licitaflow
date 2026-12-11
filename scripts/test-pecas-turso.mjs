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
console.log(`\n${asserts} verificações OK`)
