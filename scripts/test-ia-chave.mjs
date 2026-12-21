// Ensaia a IA do próprio cliente (migration 20261127220000) num Postgres em memória.
// Uso: node scripts/test-ia-chave.mjs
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

const o1 = (await como(U1, `select public.criar_organizacao('Org Ana', 'fornecedor') id`))[0].id
await como(U2, `select public.criar_organizacao('Org Beto', 'fornecedor')`)
await db.query(`insert into public.memberships (org_id, user_id, papel) values ($1, $2, 'membro')`, [o1, U3])

// O servidor (chave de serviço) grava a chave já cifrada.
const gravar = (prov, ativa = false) => db.query(`insert into public.ia_chaves_cliente (org_id, provedor, modelo, cifrada, final, ativa, created_by) values ($1, $2, 'modelo-x', 'v1.cifradacifradacifrada', 'a1B2', $3, $4)`, [o1, prov, ativa, U1])
await gravar('anthropic', true)
await gravar('google')

ok((await como(U1, 'select * from public.ia_chaves_cliente')).length === 0, 'cliente não lê a tabela das chaves (nem a cifrada)')
ok(await falha(U1, `insert into public.ia_chaves_cliente (org_id, provedor, modelo, cifrada, final) values ($1, 'openai', 'x1', 'v1.aaaaaaaaaaaaaaaaaaaa', 'abcd')`, [o1]), 'cliente não grava chave direto (só pelo servidor)')
const resumo = (await como(U3, 'select public.ia_chaves_resumo($1) r', [o1]))[0].r
ok(resumo.length === 2 && resumo.every((c) => !('cifrada' in c)) && resumo.find((c) => c.provedor === 'anthropic').ativa, 'membro vê provedor, modelo, final e qual está ativa, sem a chave')
ok(await falha(U2, 'select public.ia_chaves_resumo($1)', [o1]), 'outra organização não vê as chaves')
ok(String(await falha(U3, `select public.ia_ativar_chave($1, 'google')`, [o1])).includes('dono ou um administrador'), 'membro comum não troca a IA')
const r2 = (await como(U1, `select public.ia_ativar_chave($1, 'google') r`, [o1]))[0].r
ok(r2.filter((c) => c.ativa).map((c) => c.provedor).join() === 'google', 'dono troca a chave ativa (só uma ativa por vez)')
ok(await falha(U1, `select public.ia_ativar_chave($1, 'openai')`, [o1]), 'não ativa provedor sem chave cadastrada')
ok((await como(U1, `select public.ia_ativar_chave($1, null) r`, [o1]))[0].r.every((c) => !c.ativa), 'voltar para a IA do LicitaForce desliga todas')
ok(await falha(U2, `select public.ia_remover_chave($1, 'google')`, [o1]), 'outra organização não remove chave')
ok((await como(U1, `select public.ia_remover_chave($1, 'google') r`, [o1]))[0].r.length === 1, 'dono remove a chave')

// Uso com a chave do cliente não conta no limite do plano.
await db.query(`insert into public.ia_uso (org_id, user_id, agente, nova, provedor) values ($1, $2, 'juridico', true, 'licitaforce'), ($1, $2, 'juridico', true, 'anthropic'), ($1, $2, 'juridico', true, 'google')`, [o1, U1])
ok((await db.query(`select public.ia_usos_mes($1, 'juridico') n`, [o1])).rows[0].n === 1, 'só o uso com a IA do LicitaForce conta no limite')
ok(await db.query(`insert into public.ia_uso (org_id, agente, provedor) values ($1, 'juridico', 'outro')`, [o1]).then(() => false, () => true), 'provedor fora da lista é recusado')

await db.exec(`insert into public.ia_chaves_plataforma(provedor,cifrada,final,modelo,modelos,disponiveis,ativa,limite_mensal)
 values('google','cifrada-nao-publica','abcd','gemini-a',array['gemini-a','gemini-b'],array['gemini-a','gemini-b','gemini-c'],true,2)`)
await db.exec(`update public.ia_assistente_politica set ativo=true; update public.plataforma_planos set limites_ia=limites_ia||'{"assistente-ia":2}'::jsonb`)
ok((await como(U1, 'select * from public.ia_chaves_plataforma')).length === 0, 'RLS protege as chaves da plataforma mesmo com grant acidental')
ok(await falha(U2, 'select public.ia_conexoes_resumo($1)', [o1]), 'resumo de conexões não atravessa organizações')
ok(await falha(U3, `select public.ia_escolher_plataforma($1,'google','gemini-a')`, [o1]), 'membro não escolhe conexão custeada pela plataforma')
ok(await falha(U1, `select public.ia_escolher_plataforma($1,'google','gemini-c')`, [o1]), 'modelo listado mas não liberado pelo master é recusado')
ok(await falha(U1, `select public.ia_escolher_plataforma($1,'google','gemini-b')`, [o1]), 'Gemini sem liberação do master para a organização é recusado')
await db.query(`insert into public.ia_gemini_clientes(org_id,destino) values ($1,'agentes'),($1,'assistente')`, [o1])
const compartilhada = (await como(U1, `select public.ia_escolher_plataforma($1,'google','gemini-b') r`, [o1]))[0].r
ok(compartilhada.filter(c => c.ativa).length === 1 && compartilhada.find(c => c.ativa).origem === 'plataforma', 'escolher plataforma desativa chave própria')
ok(!JSON.stringify(compartilhada).includes('cifrada') && compartilhada.find(c => c.origem === 'plataforma').modelos.length === 2, 'cliente recebe somente metadados e modelos liberados')
ok(await falha(U1, `select public.ia_plataforma_reservar($1,'google',$2)`, [o1,U1]), 'cliente não reserva cota diretamente')
await db.exec('set role service_role')
const reservar = () => db.query(`select public.ia_plataforma_reservar($1,'google',$2) id`, [o1,U1])
const reserva = (await reservar()).rows[0].id
await reservar()
ok(await reservar().then(() => false, e => e.message.includes('Franquia')), 'reserva pendente já conta e terceira solicitação é bloqueada')
await db.query(`update public.ia_plataforma_reservas set estado='falha' where id=$1`, [reserva])
ok((await reservar()).rows.length === 1, 'falha devolve a vaga para nova solicitação')
ok(await db.query(`select public.ia_plataforma_reservar($1,'google',$2)`, [o1,U2]).then(() => false, () => true), 'reserva de usuário de outra organização é recusada')
await db.exec('reset role')
await como(U1, `select public.ia_ativar_chave($1,'anthropic')`, [o1])
ok((await db.query('select * from public.ia_preferencia_org where org_id=$1',[o1])).rows.length === 0, 'reativar chave própria remove preferência da plataforma')
await db.exec(`update public.ia_chaves_plataforma set ativa=false where provedor='google'`)
ok(await falha(U1, `select public.ia_escolher_plataforma($1,'google','gemini-a')`, [o1]), 'conexão desativada pelo master não pode ser escolhida')

// Comercial: franquia por plano, pacotes pagos e reversões verificadas no banco.
await db.exec(`update public.ia_chaves_plataforma set ativa=true where provedor='google'; update public.ia_assistente_politica set pacotes_ativos=true`)
const pacote = (await db.query(`insert into public.ia_assistente_pacotes(nome,creditos,preco_centavos,ativo) values('Pacote teste',3,1500,true) returning id`)).rows[0].id
ok(await falha(U3,'select public.ia_assistente_comprar_pacote($1,$2)',[o1,pacote]),'membro não gera compra de créditos')
ok(await falha(U2,'select public.ia_assistente_comprar_pacote($1,$2)',[o1,pacote]),'outra organização não gera compra de créditos')
const compra = (await como(U1,'select public.ia_assistente_comprar_pacote($1,$2) id',[o1,pacote]))[0].id
ok((await como(U1,'select public.ia_assistente_comprar_pacote($1,$2) id',[o1,pacote]))[0].id===compra,'tentativa repetida recupera a mesma cobrança pendente')
ok((await db.query('select valor_centavos,finalidade from public.plataforma_cobrancas where id=$1',[compra])).rows[0].valor_centavos===1500,'valor da cobrança vem do pacote no banco')
await db.query(`update public.plataforma_cobrancas set gateway_id='plink_teste' where id=$1`,[compra])
const pagamento={id:'pay_teste',externalReference:`ia:${compra}`,paymentLink:'plink_teste',value:15,status:'CONFIRMED'}
const saldo = async () => Number((await db.query('select saldo from public.ia_assistente_saldos where org_id=$1',[o1])).rows[0]?.saldo??0)
const processar=async(evento,p=pagamento,producao=true)=>db.query('select public.processar_creditos_ia_pagamento($1,$2,$3)',[evento,JSON.stringify(p),producao])
await processar('PAYMENT_CONFIRMED',pagamento,false)
ok(await saldo()===0,'pagamento de sandbox não libera créditos na produção')
ok(await processar('PAYMENT_CONFIRMED',{...pagamento,value:1}).then(()=>false,()=>true),'pagamento com valor divergente é recusado')
ok(await processar('PAYMENT_CONFIRMED',{...pagamento,paymentLink:'outra_cobranca'}).then(()=>false,()=>true),'pagamento de outra cobrança é recusado')
await processar('PAYMENT_CONFIRMED')
await processar('PAYMENT_RECEIVED')
ok(await saldo()===3,'pagamento confirmado libera uma única vez, mesmo com eventos diferentes')
ok(await falha(U1,'select public.processar_creditos_ia_pagamento($1,$2,true)',['PAYMENT_CONFIRMED',JSON.stringify(pagamento)]),'cliente não confirma o próprio pagamento')
await db.exec('set role service_role')
const extra=(await reservar()).rows[0].id
await db.exec('reset role')
ok(await saldo()===2,'franquia esgotada usa um crédito extra')
await db.query(`select public.ia_assistente_finalizar($1,'falha')`,[extra])
await db.query(`select public.ia_assistente_finalizar($1,'falha')`,[extra])
ok(await saldo()===3,'falha devolve crédito extra uma única vez')
await db.exec(`update public.ia_assistente_politica set pacotes_ativos=false`)
ok(await falha(U1,'select public.ia_assistente_comprar_pacote($1,$2)',[o1,pacote]),'master pode suspender novas compras')
await db.exec('set role service_role')
const extra2=(await reservar()).rows[0].id
await db.exec('reset role')
await db.query(`select public.ia_assistente_finalizar($1,'concluida')`,[extra2])
ok(await saldo()===2,'suspender vendas preserva uso de créditos já pagos')
await processar('PAYMENT_PARTIALLY_REFUNDED',{...pagamento,refunds:[{status:'DONE',value:5},{status:'PENDING',value:5}]})
ok(await saldo()===1,'estorno parcial remove créditos proporcionais só aos valores concluídos')
await processar('PAYMENT_PARTIALLY_REFUNDED',{...pagamento,refunds:[{status:'DONE',value:5}]})
ok(await saldo()===1,'repetir estorno parcial não desconta outra vez')
await processar('PAYMENT_REFUNDED')
await processar('PAYMENT_REFUNDED')
ok(await saldo()===-1,'estorno remove o pacote uma única vez, incluindo o crédito já consumido')
await processar('PAYMENT_CONFIRMED')
ok(await saldo()===-1,'evento pago antigo não restaura saldo estornado')
const resumoFinal=(await como(U1,'select public.ia_assistente_resumo($1) r',[o1]))[0].r
ok(resumoFinal.saldo_extra===-1&&resumoFinal.usadas===2&&resumoFinal.pacotes.length===0,'cliente vê saldo e franquia reais, sem pacotes suspensos')
await db.exec(`update public.ia_assistente_politica set pacotes_ativos=true`)
const compra2=(await como(U1,'select public.ia_assistente_comprar_pacote($1,$2) id',[o1,pacote]))[0].id
ok(compra2!==compra,'nova compra não reutiliza checkout de pacote estornado')
await db.query(`update public.plataforma_cobrancas set gateway_id='plink_2' where id=$1`,[compra2])
const pagamento2={...pagamento,id:'pay_2',externalReference:`ia:${compra2}`,paymentLink:'plink_2'}
await processar('PAYMENT_PARTIALLY_REFUNDED',{...pagamento2,refunds:[{status:'DONE',value:5}]})
await processar('PAYMENT_CONFIRMED',pagamento2)
ok(await saldo()===1,'pagamento recebido após evento parcial só libera créditos líquidos do estorno')
await db.exec(`update public.ia_assistente_politica set ativo=false`)
ok(await falha(U1,`select public.ia_escolher_plataforma($1,'google','gemini-a')`,[o1]),'controle geral do master impede seleção de IA oferecida')
ok((await como(U1,'select public.ia_conexoes_resumo($1) r',[o1]))[0].r.every(c=>c.origem==='cliente'),'suspensão do assistente não oculta a chave própria do cliente')

console.log(`\n${n} verificações da IA do cliente e plataforma ok`)
