import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { lerArtefatosLocais, validarEAplicarCarga } from './integracao-carga-mercado.mjs'

const [captura, pcaLog] = process.argv.slice(2)
if (!captura || !pcaLog) throw new Error('Forneça a captura validada de homologadas e o resultado da sonda PCA.')
const dados = JSON.parse(await readFile(captura))
const capturado = Object.fromEntries(Object.entries(dados).map(([k,v]) => [k,Buffer.from(JSON.stringify(v))]))
const pca = JSON.parse((await readFile(pcaLog, 'utf8')).trim().split('\n').at(-1))
assert(pca.coleta.consultados > 0 && pca.basePreservada, 'Use o replay das consultas verificadas que não adicionaram itens.')
const local = new PGlite()
const q = async (sql, vals) => (await local.query(sql, vals)).rows[0]?.r
const role = n => local.exec(n ? 'reset role; set role '+n : 'reset role')
const args={
  svc_dados_mercado_proxima:['p_base'],
  svc_dados_mercado_snapshot:['p_base'],
  svc_dados_mercado_concluir:['p_id','p_reserva','p_snapshot','p_ate','p_linhas','p_motivo','p_versao_esperada','p_sem_alteracao']
}
const rpc = (f,arg) => q('select public.'+f+'('+args[f].map((_,i)=>'$'+(i+1)).join(',')+') r', args[f].map(k=>arg[k]??null))
const ler = b=> lerArtefatosLocais(b,b==='homologadas'?'src/data':'server/dados-pca')
const pedir = async b=> q('select public.admin_dados_mercado_pedir($1) r',[b])
try {
 await local.exec(`create role anon; create role authenticated; create role service_role;
 create function public.exigir_admin() returns void language plpgsql as $$ begin
 if current_setting('fixture.admin', true) is distinct from 'true' then raise exception 'Acesso negado'; end if;
 end $$;
 create table public.testemunha_oportunidades(id integer primary key, estado text not null);
 insert into public.testemunha_oportunidades values (12,'intacta');`)
 await local.exec(await readFile('docs/carga-mercado/schema-candidato.sql','utf8'))
 await q("select set_config('fixture.admin','true',false) r")
 for (const b of ['homologadas','pca']) {
   await role('service_role')
   assert.equal(await rpc('svc_dados_mercado_proxima',{p_base:b}),null)
   await role('authenticated')
   assert.equal((await pedir(b)).acao,'agendada')
   await role('service_role')
   const resultado = await validarEAplicarCarga({
     base:b,rpc,coletar:()=>b==='homologadas'?capturado:ler(b),basePublicada:ler
   })
   assert.equal(resultado.estado,'sem_alteracao')
   await role('authenticated')
   const s=(await q('select public.admin_dados_mercado_status() r')).bases.find(v=>v.base===b)
   assert.equal(s.pedido.motivo,'sem_alteracao')
   assert.equal(s.ultimo_sucesso,null)
   assert.equal(s.automatico,false)
   console.log(b,resultado.estado,'usuário vê o resultado sem marcar carga nova')
 }
 await role()
 assert.equal(await q('select estado r from public.testemunha_oportunidades where id=12'),'intacta')
} finally { await local.close() }
