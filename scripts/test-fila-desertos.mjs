// Fila de desertos e alarme da base (migration 20261224120000) num Postgres em memória.
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
const db=new PGlite(), ler=f=>readFileSync(`supabase/migrations/${f}.sql`,'utf8')
await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create schema auth;create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;`+
 `create schema net;create table net.http_request_queue(id bigint generated always as identity primary key,url text,params jsonb);create table net._http_response(id bigint,status_code integer,headers jsonb,content text,timed_out boolean,error_msg text,created timestamptz default now());
 create function net.http_get(url text,params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 5000) returns bigint language sql as $$insert into net.http_request_queue(url,params) values(url,params) returning id$$;`)
for(const f of ['20261117035403_indice_oportunidades','20261117035735_coleta_oportunidades','20261119000010_enxugar_catalogo','20261119000011_ampliar_modalidades','20261120000012_itens_removidos',
 '20261120000014_pesquisa_avancada','20261120000015_periodo_abertura','20261120000017_coletas_mais_leves','20261120000018_coletor_mais_barato','20261120000019_tipo_pelo_objeto',
 '20261120000020_dias_uteis','20261121000021_itens_enxutos','20261121000022_itens_campos_de_volta','20261121000023_inverter_ordem','20261121000024_busca_mais_leve',
 '20261121000026_fila_sem_indice_janela','20261121000029_oportunidades_desertas'])await db.exec(ler(f))
await db.exec('create schema if not exists licitaflow_turso;create table if not exists licitaflow_turso.config(ativo boolean)')
const trecho=(f,nome)=>{const s=ler(f),i=s.indexOf('create or replace function '+nome);if(i<0)throw Error(nome);const p=s.slice(i),m=/as (\$\w*\$)/.exec(p),fim=p.indexOf(m[1],m.index+m[0].length)+m[1].length;return p.slice(0,p.indexOf(';',fim)+1)}
await db.exec(ler('20261121000040_fatia_desertos'))
// Mesmo ajuste de 4 para 8 por rodada da migration 20261127130000, que depende do pg_cron.
await db.exec(`do $$begin execute replace(pg_get_functiondef('licitaflow_coleta.tick()'::regprocedure),'least(4-voo,24-janela)','least(8-voo,24-janela)');end$$`)
await db.exec(trecho('20261221022106_auditoria_coleta','licitaflow_coleta.diagnostico()'))
await db.exec(`update licitaflow_coleta.estado set ativo=true,ultimo_delta_em=now(),ultima_varredura_em=now(),ultima_manutencao_em=now();update public.oportunidades_catalogo_status set carga_inicial_concluida=true`)
let n=0
const ok=(v,m)=>{if(!v)throw Error(m);n++;console.log('PASS',m)}
const q=async(s,p=[])=>(await db.query(s,p)).rows
const dias=d=>new Date(Date.now()-d*864e5).toISOString().slice(0,19), id=s=>`12345678000190-1-${String(s).padStart(6,'0')}/2026`
const edital=async(s,d)=>{await q('select licitaflow_coleta.registrar_compra($1::jsonb)',[JSON.stringify({numeroControlePNCP:id(s),numeroCompra:String(s),anoCompra:2026,sequencialCompra:s,objetoCompra:'Material',
 orgaoEntidade:{cnpj:'12345678000190',razaoSocial:'Prefeitura'},unidadeOrgao:{ufSigla:'SP',municipioNome:'Campinas'},modalidadeId:6,modalidadeNome:'Pregão eletrônico',dataPublicacaoPncp:dias(d+15),
 dataEncerramentoProposta:dias(d),srp:false,valorTotalEstimado:1,usuarioNome:'Compras.gov.br',dataAtualizacaoGlobal:dias(d+15)})]);return id(s)}
const por=(c,v,extra='')=>q(`insert into licitaflow_coleta.jobs(tipo,ciclo,controle${extra&&',pagina'}) values('desertos',$1||'/deserto-'||$2::text,$1${extra})`,[c,String(v)])

const editais=[];for(let s=1;s<=40;s++)editais.push(await edital(s,s<=20?3:10))
await db.exec('delete from licitaflow_coleta.jobs')
// Fila como está em produção: repetida, órfã e definitiva.
await por(editais[20],1);await por(editais[20],2);await por(id(999),1);await por(editais[0],1)
await q("insert into licitaflow_coleta.jobs(tipo,ciclo,controle,concluido,concluida_em,erro) values('desertos','x/deserto-1','x',true,now(),'Contratação não encontrada na fonte')")
const alertas=async()=>(await q('select licitaflow_coleta.diagnostico() d'))[0].d
ok((await alertas()).alertas.includes('desertos com falhas sem nova tentativa'),'antes: "não encontrada" dispara o alarme falso')
const antes=await q('select count(*)::int n from public.oportunidades_indice')
const migracao=ler('20261224120000_fila_desertos_e_alarme')
await db.exec(migracao);await db.exec(migracao)
ok((await q('select count(*)::int n from public.oportunidades_indice'))[0].n===antes[0].n,'nenhum edital é apagado, nem aplicando duas vezes')
ok((await q("select ciclo from licitaflow_coleta.jobs where not concluido order by id")).map(x=>x.ciclo.split('/deserto-')[1]).join()==='2,1','sai só a conferência repetida e a de edital removido')
const a=await alertas();ok(!a.alertas.some(x=>x.startsWith('desertos'))&&a.limite===524288000,'"não encontrada" deixa de ser falha e o limite de 500 MB é vigiado')
await q("insert into licitaflow_coleta.jobs(tipo,ciclo,controle,concluido,concluida_em,erro) values('desertos','y/deserto-1','y',true,now(),'Falha temporária na fonte')")
ok((await alertas()).alertas.includes('desertos com falhas sem nova tentativa'),'falha de verdade continua avisando')

// Ordem e ritmo.
await db.exec('delete from licitaflow_coleta.jobs')
for(let i=0;i<20;i++)await por(editais[i],1)
await por(editais[30],2,',2')
await q("insert into licitaflow_coleta.jobs(tipo,ciclo,modalidade,inicio,fim) values('atualizacao','delta/t',6,current_date,current_date)")
await q('select licitaflow_coleta.tick()')
const voo=await q('select tipo,controle,pagina from licitaflow_coleta.jobs where request_id is not null')
ok(voo.length===12,'até 12 consultas por rodada')
ok(voo.some(x=>x.tipo==='atualizacao'),'editais novos continuam na frente')
ok(voo.some(x=>x.pagina===2)&&voo.some(x=>x.controle===editais[19])&&!voo.some(x=>x.controle===editais[0]),'continuação e licitações mais recentes saem primeiro')
await q("update licitaflow_coleta.jobs set request_id=null,proxima_em=now()+interval '1 hour' where request_id is not null")
await q('select licitaflow_coleta.tick()');await q("insert into licitaflow_coleta.envios(request_id) select 9000+g from generate_series(1,30) g")
const v1=(await q('select count(*)::int n from licitaflow_coleta.jobs where request_id is not null'))[0].n
await q('select licitaflow_coleta.tick()');ok((await q('select count(*)::int n from licitaflow_coleta.jobs where request_id is not null'))[0].n===v1,'teto de 24 consultas por minuto respeitado')
await db.exec('delete from licitaflow_coleta.jobs;delete from licitaflow_coleta.envios')
await por(editais[1],1);await q('select licitaflow_coleta.tick()')
await q("insert into net._http_response(id,status_code,headers,content,timed_out) select request_id,429,'{\"Retry-After\":\"300\"}','',false from licitaflow_coleta.jobs")
await q('select licitaflow_coleta.tick()')
ok((await q('select pausa_ate>now() v from licitaflow_coleta.estado'))[0].v,'pausa pedida pelo PNCP respeitada')

// Itens decididos encerram as conferências; em andamento, não.
const reg=(c,s,p=1)=>q('select licitaflow_coleta.registrar_desertos($1,$2::jsonb,$3)',[c,JSON.stringify(s.map((x,i)=>({numeroItem:i+1,situacaoCompraItem:x}))),p])
const ver=async c=>(await q('select verificacoes_deserto v from public.oportunidades_indice where controle=$1',[c]))[0].v
await q('update public.oportunidades_indice set verificacoes_deserto=1')
await reg(editais[2],[2,4,5,3]);ok(await ver(editais[2])===3&&(await q('select 1 from public.oportunidades_desertos where controle=$1',[editais[2]])).length===2,'tudo decidido: guarda os desertos e não confere de novo')
await reg(editais[3],[4,1]);await reg(editais[4],[]);await reg(editais[5],Array(500).fill(2));await reg(editais[6],[2,null])
ok((await Promise.all([3,4,5,6].map(i=>ver(editais[i])))).every(v=>v===1),'em andamento, vazio, página cheia ou situação desconhecida: continua conferindo')
await db.exec("delete from licitaflow_coleta.jobs;update public.oportunidades_indice set verificacoes_deserto=1,encerramento=now()-interval '10 days' where controle='"+editais[7]+"';update public.oportunidades_indice set verificacoes_deserto=3 where controle<>'"+editais[7]+"'")
await por(editais[7],1);ok((await q('select licitaflow_coleta.agendar_desertos(200) n'))[0].n===1,'segunda conferência agendada')
ok((await q('select ciclo from licitaflow_coleta.jobs')).map(x=>x.ciclo).join()===editais[7]+'/deserto-2','a nova substitui a antiga que não saiu')
console.log('Fila de desertos aprovada:',n);await db.close()
