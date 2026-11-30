import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
const db = new PGlite()
await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;
 grant usage on schema auth,public to authenticated,anon,service_role;`)
for (const f of ['20261117035403_indice_oportunidades', '20261121000032_pecas_juridicas', '20261121000033_pecas_data_sessao', '20261121000034_pecas_texto', '20261130142447_juridico_fontes_federais']) await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
await db.exec(`create schema net;create table net.pedidos(id bigint generated always as identity,url text,headers jsonb);
 create function net.http_get(url text,params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 2000) returns bigint language plpgsql as $$declare v bigint;begin insert into net.pedidos(url,headers) values(url,headers) returning id into v;return v;end$$;`)


let n=0;const ok=(v,m)=>{if(!v)throw Error(m);n++;console.log('PASS',m)};
const token=(await db.query('select token from licitaflow_juridico.config')).rows[0].token;
async function como(role,sql,params=[]){await db.exec('set role '+role);try{return(await db.query(sql,params)).rows}finally{await db.exec('reset role')}}
const proximo=async(t=token)=>(await como('service_role','select public.pecas_federais_proximo($1) r',[t]))[0].r;
const falha=async fn=>{try{await fn();return false}catch{return true}};
ok(await falha(()=>proximo('invalido')),'token errado não reserva a coleta');
ok(await falha(()=>como('authenticated','select public.pecas_federais_proximo($1)',[token])),'cliente não retira nem executa coleta federal');
let r=await proximo();ok(!!r?.reserva,'coletor recebe reserva específica da página');
const raiz=r.fonte==='pf'?'https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/proc':'https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1/concorrencia';
const pecas=['impugnacao','esclarecimento','intencao-recurso','recurso','contrarrazoes'].map(tipo=>({tipo,papel:'pedido',titulo:tipo,arquivo_url:raiz+'/'+tipo+'.pdf',texto:'Solicitação de esclarecimento sobre exigência de atestado de capacidade técnica para contrato de engenharia.'}));
const processo={url:raiz,orgao:'Nome recebido',modalidade:'Pregão eletrônico',numero:'1/2026',objeto:'Fornecimento de equipamentos',pecas};
async function gravar(v,p=[processo],paginas=[],erro=null,reserva=v.reserva){return(await como('service_role','select public.pecas_federais_gravar($1,$2,$3,$4,$5,$6,$7) r',[token,v.fonte,v.url,reserva,paginas,p,erro]))[0].r}
ok(await falha(()=>gravar(r,[processo],[],null,'11111111-1111-1111-1111-111111111111')),'reserva errada não grava');
ok(await falha(()=>gravar(r,[{...processo,url:'https://evil.com/recurso'}])),'processo fora do órgão é rejeitado');
const g=await gravar(r,[processo],[{url:raiz+'/esclarecimentos',processo}]);ok(g.pecas===5,'grava os cinco tipos de peças com texto para pesquisa');
const p=(await db.query('select * from public.pecas_processos where codigo<0')).rows[0];
ok(p.codigo<0&&p.portal==='govbr-'+r.fonte,'IDs negativos separam fonte federal do código do PCP');
ok(p.sessao===null&&p.lei14133===null,'não inventa data da sessão nem regime legal');
ok(p.orgao===(r.fonte==='pf'?'Polícia Federal':'Ministério das Comunicações'),'nome do órgão vem da fonte autorizada');
ok((await db.query('select count(*)::int n from public.pecas_juridicas where conteudo is not null')).rows[0].n===5,'texto parcial fica somente como índice de busca');
ok((await db.query('select count(*)::int n from licitaflow_juridico.federal_paginas where processo is not null')).rows[0].n===1,'fila mantém contexto ao descobrir subpágina');
const ids=(await db.query('select id from public.pecas_juridicas order by id')).rows.map(x=>x.id);
await db.exec('update licitaflow_juridico.federal_paginas set tentativa=now()');await db.query("update licitaflow_juridico.federal_paginas set tentativa=null,ultima_coleta=now()-interval '2 days' where fonte=$1 and url=$2",[r.fonte,r.url]);
r=await proximo();await gravar(r);ok(JSON.stringify(ids)===JSON.stringify((await db.query('select id from public.pecas_juridicas order by id')).rows.map(x=>x.id)),'recoleta é idempotente e preserva os IDs das peças');
await db.exec('update licitaflow_juridico.federal_paginas set tentativa=now()');await db.query("update licitaflow_juridico.federal_paginas set tentativa=null,ultima_coleta=now()-interval '2 days' where fonte=$1 and url=$2",[r.fonte,r.url]);r=await proximo();await gravar(r,[],[],'Fonte indisponível');
ok((await db.query('select count(*)::int n from public.pecas_juridicas')).rows[0].n===5,'falha da fonte não apaga as peças indexadas');
await db.exec("set role authenticated;select set_config('request.jwt.sub','11111111-1111-1111-1111-111111111111',false)");
const busca=(await db.query("select public.buscar_pecas('{\"busca\":\"atestado\"}') r")).rows[0].r;
ok(busca.total===5&&busca.data.every(p=>p.processo.portal.startsWith('govbr-')),'pesquisa existente inclui peças federais e informa a fonte');
ok((await db.query('select * from public.pecas_juridicas')).rows.length===5,'leitura das peças públicas permanece disponível ao cliente');
ok(await falha(()=>db.query('select * from licitaflow_juridico.federal_paginas')),'cliente não lê a fila nem o token privado');
await db.exec('reset role');ok(!(await db.query("select has_function_privilege('anon','public.pecas_federais_proximo(text)','execute') v")).rows[0].v,'visitante não pode executar coletor');
console.log(n+' verificações do Jurídico federal passaram');await db.close();
