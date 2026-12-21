// Ensaia mercados, coleta diária e isolamento da cobrança em Postgres em memória.
// Uso: node scripts/test-mercados.mjs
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
const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222', U3 = '33333333-3333-3333-3333-333333333333'
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'a@t.com'), ('${U2}', 'b@t.com'), ('${U3}', 'c@t.com')`)
async function como(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.sub', '${uid}', false);`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec(`reset role; select set_config('request.jwt.sub', '', false);`) }
}
const falha = async (uid, sql, params) => { try { await como(uid, sql, params); return false } catch (e) { return e.message } }


const org=(await como(U1,`select public.criar_organizacao('Cliente A','fornecedor') id`))[0].id
const outra=(await como(U2,`select public.criar_organizacao('Cliente B','fornecedor') id`))[0].id
await db.query(`insert into public.platform_admins(user_id) values($1)`,[U3])
ok((await db.query(`select count(*)::int n from public.mercados_modulos where id='imoveis' and coleta_ativa and not ativo and not venda_ativa`)).rows[0].n===1,'captação começa ativa sem habilitar vendas nem acesso pago')
const inicial=(await db.query(`select public.mercados_retirar_fonte() f`)).rows[0].f
ok(!!inicial,'fonte é coletada com o módulo oculto para clientes')
ok(!!await falha(U1,`select public.admin_coleta_mercado('imoveis',false)`),'cliente não altera a captação diária')
ok(!!await falha(U1,`select public.admin_contexto_mercado('imoveis')`),'cliente não usa a prévia privilegiada do master')
await como(U3,`select public.admin_coleta_mercado('imoveis',false)`)
const outraFonte=(await db.query(`select public.mercados_retirar_fonte() f`)).rows[0].f
ok(outraFonte?.modulo!=='imoveis','pausar a captação impede retirar novas fontes do módulo')
await como(U3,`select public.admin_coleta_mercado('imoveis',true)`)
await db.exec(`update public.mercados_fontes set ultima_tentativa=null`)
ok((await como(U1,`select public.mercados_catalogo($1) c`,[org]))[0].c.every(m=>m.id==='veiculos'),'módulos pagos novos começam desativados')
ok(!!await falha(U2,`select public.mercados_catalogo($1)`,[org]),'outra organização não lê o catálogo do cliente')
ok(!!await falha(U1,`select public.admin_salvar_mercado($1)`,[{id:'imoveis',nome:'Casa',termos:'casa',ativo:true}]),'cliente não ativa mercado')
await como(U3,`select public.admin_salvar_mercado($1)`,[{id:'imoveis',nome:'Imóveis',termos:'casa;imovel',ativo:true,venda_ativa:true,preco_centavos:9900,dias:30}])
ok(!!await falha(U1,`select public.mercado_contexto($1,'imoveis')`,[org]),'sem compra ou concessão não consulta anúncios pagos')
ok(!(await como(U1,`select public.mercado_autorizado($1,'veiculos') a`,[org]))[0].a,'veículos avulsos exigem compra ou liberação do master')
const id=(await como(U1,`select public.mercado_comprar($1,'imoveis') id`,[org]))[0].id
ok((await como(U1,`select public.mercado_comprar($1,'imoveis') id`,[org]))[0].id===id,'duplo clique reaproveita a cobrança pendente')
await db.query(`update public.plataforma_cobrancas set gateway_id='link_1' where id=$1`,[id])
const pago={externalReference:'mod:'+id,paymentLink:'link_1',status:'CONFIRMED',value:99}
const processar=async(p,prod=true,evento='PAYMENT_CONFIRMED')=>(await db.query(`select public.processar_mercado_pagamento($1,$2,$3) r`,[evento,p,prod])).rows[0].r
ok(await processar(pago,false)==='sandbox ignorado','pagamento sandbox não concede acesso')
ok(await processar({...pago,value:1})==='pagamento não confirmado','preço pago deve corresponder ao preço salvo no banco')
ok(await processar({...pago,status:null,value:null})==='pagamento não confirmado','campos ausentes não liberam acesso')
ok(!!await falha(U1,`select public.processar_mercado_pagamento('PAYMENT_CONFIRMED',$1,true)`,[pago]),'cliente não confirma o próprio pagamento')
ok(await processar(pago)==='módulo liberado','pagamento de produção confirmado libera o módulo')
const fim=(await db.query(`select valido_ate from public.mercados_compras where id=$1`,[id])).rows[0].valido_ate
ok(await processar(pago)==='já processado','reenvio do webhook não duplica vigência')
ok(String((await db.query(`select valido_ate from public.mercados_compras where id=$1`,[id])).rows[0].valido_ate)===String(fim),'vigência não muda no evento repetido')
ok((await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a,'cliente autorizado acessa seu módulo')
ok(!(await como(U2,`select public.mercado_autorizado($1,'imoveis') a`,[outra]))[0].a,'pagamento não vaza acesso para outra organização')
ok(await processar(pago,true,'PAYMENT_REFUNDED')==='acesso da compra revogado','estorno revoga o acesso da compra')
ok(!(await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a,'módulo deixa de responder após estorno')
ok(await processar(pago)==='já processado','evento pago antigo não restaura compra estornada')
await como(U3,`select public.admin_acesso_mercado($1,'imoveis',7)`,[org])
ok((await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a,'master libera acesso manual sem cobrança')
ok((await como(U1,`select public.modulos_da_org($1) m`,[org]))[0].m.mercados==='liberado','área Mercados especializados continua liberada para todos até o master mudar')
await como(U3,`select public.admin_salvar_modulo('mercados','oculto','{}')`)
ok((await como(U1,`select public.modulos_da_org($1) m`,[org]))[0].m.mercados==='oculto' && !(await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a,'área oculta some do menu e bloqueia os dados no servidor')
await como(U3,`select public.admin_salvar_modulo('mercados','em_breve','{}')`)
ok(!(await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a,'área em breve aparece sem abrir')
await como(U3,`select public.admin_salvar_modulo('mercados','teste',$1)`,[[org]])
ok((await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a && (await como(U1,`select public.modulos_da_org($1) m`,[org]))[0].m.mercados==='liberado','área em Plano/cliente abre para o cliente escolhido')
ok((await como(U2,`select public.modulos_da_org($1) m`,[outra]))[0].m.mercados==='oculto','área em Plano/cliente fica oculta para os demais')
await como(U3,`select public.admin_salvar_modulo('mercados','liberado','{}')`)
ok((await db.query(`select count(*)::int n from public.plataforma_modulos where id='mercados'`)).rows[0].n===1 && (await db.query(`select ativo from public.mercados_modulos where id='imoveis'`)).rows[0].ativo,'área não se confunde com os mercados (mercado-<id>)')
await como(U3,`select public.admin_acesso_mercado($1,'imoveis',0)`,[org])
ok(!(await como(U1,`select public.mercado_autorizado($1,'imoveis') a`,[org]))[0].a,'master pode encerrar a concessão manual')
ok((await como(U1,`select * from public.mercados_compras`)).length===0,'RLS impede leitura direta de compras de módulos')
ok(!!await falha(U1,`insert into public.mercados_acessos values($1,'imoveis',now()+interval '1 year')`,[org]),'cliente não concede acesso a si mesmo')
ok(!!await falha(U1,`select public.mercados_retirar_fonte()`),'cliente não executa a coleta privilegiada')
const fonte=(await db.query(`select public.mercados_retirar_fonte() f`)).rows[0].f
ok(!!fonte,'coleta retira uma fonte diária habilitada')
await db.exec(`update public.mercados_fontes set ultima_coleta=now()-interval '1 hour',ultima_tentativa=null where modulo='imoveis'`)
const agendadas=(await como(U3,`select public.admin_agendar_mercado('imoveis') n`))[0].n
ok(agendadas===27,'master solicita a atualização das 27 fontes sem apagar o histórico')
ok((await db.query(`select count(*)::int n from public.mercados_fontes where modulo='imoveis' and ultima_coleta is not null and solicitada_em>ultima_coleta`)).rows[0].n===27,'agendamento preserva data da última coleta e torna fontes elegíveis')
ok((await como(U3,`select public.admin_contexto_mercado('imoveis') m`))[0].m.id==='imoveis','master consulta o contexto do módulo sem compra')
ok((await db.query(`select count(*)::int n from public.mercados_modulos where editais`)).rows[0].n===0,'nenhum mercado reutiliza licitações')
ok((await db.query(`select count(*)::int n from public.mercados_fontes where id like 'receita-federal-%' and ativo`)).rows[0].n===2,'Receita possui fontes próprias para lotes e veículos')
console.log(n+' verificações de mercados e cobrança passaram');await db.close()
