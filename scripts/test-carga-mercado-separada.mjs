import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const value=async(sql,args=[]) => (await db.query(sql,args)).rows[0].r
const role=async(n)=>{await db.exec('reset role'); if(n) await db.exec('set role '+n)}
const isoDia=(await value("select to_char(now() at time zone 'America/Sao_Paulo','YYYY-MM-DD') r"))
const worker=()=>role('service_role')
const adm=async(v='true')=>{await role('authenticated');await db.query("select set_config('fixture.admin',$1,false)",[v]);}
const pedir=(base)=>value('select public.admin_dados_mercado_pedir($1) r',[base])
const status=()=>value('select public.admin_dados_mercado_status() r')
const proxima=(base)=>value('select public.svc_dados_mercado_proxima($1) r',[base])
const snapshot=(base)=>value('select public.svc_dados_mercado_snapshot($1) r',[base])
const payload=(base, x=1)=>JSON.stringify({versao:1,base,escopo:'parcial',conteudo:{x}})
const concluir=(r,body,rows=null,ver=null)=>value('select public.svc_dados_mercado_concluir($1,$2,$3,$4,$5,\'fonte\',$6) r',[r.id,r.reserva,body,body?isoDia:null,rows,ver])
try {
 await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create function public.exigir_admin() returns void language plpgsql as $$
   begin if current_setting('fixture.admin',true) is distinct from 'true' then raise exception 'Acesso negado'; end if; end
  $$;
  create table public.testemunha_oportunidades(id int primary key,estado text);
  insert into public.testemunha_oportunidades values(7,'intacta');
 `)
 await db.exec(readFileSync('docs/carga-mercado/schema-candidato.sql','utf8'))
 for(const h of [0,1,2,4,6,7,8,10,13,16,19,20,22,23]) {
  const w=await value("select licitaflow_dados_mercado.janela(($1::timestamp at time zone 'America/Sao_Paulo'))::text r",[`2026-12-09 ${String(h).padStart(2,'0')}:18:00`])
  assert.equal(w!==null,[1,7,10,13,16,19,22].includes(h))
 }
 await role('anon');await assert.rejects(status(),/permission denied/);await assert.rejects(value("select public.svc_dados_mercado_sinal('pca') r"),/permission denied/)
 await adm('false');await assert.rejects(pedir('pca'),/Acesso negado/)
 await adm();await assert.rejects(proxima('pca'),/permission denied/)
 await assert.rejects(snapshot('pca'),/permission denied/)
 await assert.rejects(db.query('select * from licitaflow_dados_mercado.bases'),/permission denied/)
 assert.equal((await pedir('pca')).acao,'indisponivel')
 await assert.rejects(pedir('turso'),/Base inválida/)
 const s=await status();assert.deepEqual(s.horarios,[1,7,10,13,16,19,22]);assert.equal(s.bases[0].automatico,false)
 await worker();assert.equal(await proxima('pca'),null);assert.equal(await proxima('homologadas'),null)
 await adm();assert.equal((await pedir('pca')).acao,'agendada');assert.equal((await pedir('pca')).acao,'ja_na_fila');assert.equal((await pedir('homologadas')).acao,'ocupada_outra')
 await worker();const p=await proxima('pca');assert.equal(p.origem,'manual');assert.equal(await proxima('homologadas'),null)
 await assert.rejects(concluir(p,payload('homologadas'),120),/Artefato incompatível/)
 assert.equal(await concluir({...p,reserva:'00000000-0000-0000-0000-000000000001'},payload('pca'),120),false)
 assert.equal(await concluir(p,payload('pca'),120),true)
 let x=await snapshot('pca');assert.match(x.versao,/^[a-f0-9]{64}$/);assert.equal(x.linhas,120)
 await adm();assert.equal((await pedir('homologadas')).acao,'agendada');await worker();
 const h=await proxima('homologadas');assert(h);assert.equal(await concluir(h,null),true)
 assert.equal((await snapshot('homologadas')).snapshot,null)
 await adm();assert.equal((await pedir('pca')).acao,'aguarde')
 await role();await db.exec("update licitaflow_dados_mercado.pedidos set solicitado_em=now()-interval '7 min' where base='pca'")
 await adm();assert.equal((await pedir('pca')).acao,'agendada')
 await worker();const v=await proxima('pca');assert(v)
 await assert.rejects(concluir(v,payload('pca',2),121),/versão ativa mudou/)
 await assert.rejects(concluir(v,payload('pca',2),119,x.versao),/perda de cobertura/)
 assert.equal(await concluir(v,null),true)
 assert.deepEqual(await snapshot('pca'),x)
 await role()
 await db.exec(`create or replace function licitaflow_dados_mercado.janela(p_hora timestamptz) returns timestamp
 language sql stable set search_path='' as $$select timestamp '2026-12-09 07:00:00'$$;
 update licitaflow_dados_mercado.bases set automatico=(id='homologadas');`)
 await worker();const auto=await proxima('homologadas');assert.equal(auto.origem,'automatica')
 assert.equal(await proxima('homologadas'),null)
 assert.equal(await concluir(auto,payload('homologadas'),30),true)
 assert.equal(await proxima('homologadas'),null,'a mesma janela nunca duplica ainda que a primeira tenha terminado')
 await role();await db.exec("update licitaflow_dados_mercado.pedidos set solicitado_em=now()-interval '7 min' where base='homologadas' and origem='manual'")
 await adm();assert.equal((await pedir('homologadas')).acao,'agendada','manual independente da janela automática')
 await worker();const manual=await proxima('homologadas');assert.equal(manual.origem,'manual')
 const anterior=await snapshot('homologadas')
 assert.equal(await value("select public.svc_dados_mercado_concluir($1,$2,null,null,null,null,$3,true) r",[manual.id,manual.reserva,anterior.versao]),true)
 assert.deepEqual(await snapshot('homologadas'),anterior,'sem alteração não inventa uma carga nova')
 await role();await db.exec("update licitaflow_dados_mercado.pedidos set solicitado_em=now()-interval '7 min' where base='homologadas' and origem='manual'")
 await db.exec("update licitaflow_dados_mercado.bases set snapshot=null,versao=null,atualizado_ate=null,linhas=null,ultimo_sucesso=null where id='homologadas'")
 await adm();assert.equal((await pedir('homologadas')).acao,'agendada')
 await worker();const inicial=await proxima('homologadas');assert(inicial)
 assert.equal(await value("select public.svc_dados_mercado_concluir($1,$2,p_sem_alteracao=>true) r",[inicial.id,inicial.reserva]),true)
 assert.equal((await snapshot('homologadas')).snapshot,null)
 await adm();const statusSemDados=(await status()).bases.find(b=>b.base==='homologadas')
 assert.equal(statusSemDados.pedido.motivo,'sem_alteracao')
 assert.equal(statusSemDados.ultimo_sucesso,null)
 await role()
 const w=(await db.query('select * from public.testemunha_oportunidades')).rows[0]
 assert.deepEqual(w,{id:7,estado:'intacta'})
 assert.equal(await value("select to_regclass('cron.job')::text r"),null)
 console.log('PASS: sete horários Brasília, autorização, dois acervos, deduplicação manual, pausa quando indisponível, lease exclusivo, atomicidade/CAS e última carga preservada. Nenhuma dependência de Oportunidades ou cron ativado.')
} finally {await db.close()}
