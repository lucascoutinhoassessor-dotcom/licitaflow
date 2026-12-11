import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
const db = new PGlite()
const A='6d75e68a-bd9f-4c88-8e38-50cac2321b65',B='85ee3018-aad9-4945-ac78-7db408dbab28',U='742ff923-271a-4f71-9510-81054b20b728'
await db.exec(`
create role anon; create role authenticated; create role service_role; create schema auth;
create function auth.uid() returns uuid language sql as $$select '${U}'::uuid$$;
create table public.organizations(id uuid primary key,suspensa boolean not null default false);
create table public.memberships(org_id uuid,user_id uuid);
create table public.admin_audit(acao text,alvo text);
create function public.auditar_administracao() returns trigger language plpgsql security definer set search_path='' as $$begin insert into public.admin_audit values(tg_op,tg_table_name); return null; end$$;
create function public.exigir_admin() returns void language plpgsql as $$begin if current_setting('app.master',true) is distinct from '1' then raise exception 'Master requerido'; end if; end$$;
create function public.is_member(uuid) returns boolean language sql as $$select exists(select 1 from public.memberships m where m.org_id=$1 and m.user_id=auth.uid())$$;
create function public.has_role(uuid,text[]) returns boolean language sql as $$select true$$;
create function public.teste_encerrado(uuid) returns boolean language sql as $$ select false $$;
create function public.ia_limite_efetivo(uuid,text) returns jsonb language sql as $$select '{"limite":2}'::jsonb$$;
create function public.ia_inicio_mes() returns timestamptz language sql as $$select date_trunc('month',now())$$;
create table public.ia_chaves_cliente(org_id uuid,provedor text,modelo text,final text,ativa boolean,updated_at timestamptz);
create table public.ia_chaves_plataforma(provedor text,modelo text,modelos text[],ativa boolean,updated_at timestamptz);
create table public.ia_preferencia_org(org_id uuid primary key,provedor text,modelo text,updated_at timestamptz);
create table public.ia_assistente_politica(id boolean,ativo boolean,franquia_ativa boolean,pacotes_ativos boolean,custo_credito_centavos numeric);
create table public.ia_assistente_saldos(org_id uuid,saldo bigint);
create table public.ia_plataforma_reservas(id uuid default gen_random_uuid(),org_id uuid,user_id uuid,provedor text,fonte text,custo_estimado_centavos numeric,estado text default 'reservada',created_at timestamptz default now());
create table public.ia_assistente_pacotes(id uuid,nome text,creditos int,preco_centavos int,ativo boolean);
create table public.ia_assistente_compras(id uuid,org_id uuid,pacote_id uuid,creditos int,creditada boolean default false,reembolsada boolean default false,created_at timestamptz default now());
create table public.plataforma_cobrancas(id uuid default gen_random_uuid(),org_id uuid,descricao text,valor_centavos int,vencimento date,gateway text,created_by uuid,finalidade text,status text default 'rascunho');
insert into public.organizations values ('${A}',false), ('${B}',false);
insert into public.memberships values ('${A}','${U}'), ('${B}','${U}');
insert into public.ia_assistente_politica values (true,true,true,true,1);
insert into public.ia_chaves_plataforma values ('google','flash',array['flash'],true,now());
insert into public.ia_chaves_cliente values ('${B}','google','personal','0123',true,now());
insert into public.ia_assistente_pacotes values (gen_random_uuid(),'Test credits',5,100,true);
`)
await db.exec(await readFile(new URL('../supabase/migrations/20261210112000_ia_gemini_por_cliente.sql',import.meta.url),'utf8'))
async function sql(q,args=[]){ return (await db.query(q,args)).rows }
async function val(q,args=[]){ return Object.values((await sql(q,args))[0])[0] }
const ok=(org,destino)=>val('select public.ia_gemini_liberado($1,$2)',[org,destino])
const escolha=(org)=>val("select public.ia_escolher_plataforma($1,'google','flash')",[org])
const reservado=(org)=>val("select public.ia_plataforma_reservar($1,'google',$2)",[org,U])
const resumo=(org)=>val('select public.ia_conexoes_resumo($1)',[org])
const pacote=(org)=>val("select public.ia_assistente_comprar_pacote($1,(select id from public.ia_assistente_pacotes limit 1))",[org])
const autorizar=(org,destino,concede)=>val('select public.admin_ia_gemini_liberar($1,$2,$3)',[destino,org,concede])
assert.equal(await val("select has_table_privilege('authenticated','public.ia_gemini_clientes','select')"),false)
assert.equal(await val("select has_function_privilege('authenticated','public.ia_gemini_liberado(uuid,text)','execute')"),false)
assert.equal(await val("select has_function_privilege('service_role','public.ia_gemini_liberado(uuid,text)','execute')"),true)
assert.equal(await val("select has_function_privilege('anon','public.admin_ia_gemini_liberar(text,uuid,bool)','execute')"),false)
await assert.rejects(autorizar(A,'agentes',true),/Master requerido/)
assert.equal(await ok(A,'agentes'),false)
assert.deepEqual(await resumo(A),[])
assert.deepEqual((await resumo(B)).map(x=>[x.modelo,x.ativa]),[['personal',true]])
await assert.rejects(escolha(B),/Gemini não liberado/)
await assert.rejects(reservado(B),/Gemini não liberado/)
await assert.rejects(pacote(B),/Nenhuma conexão/)
assert.equal(await val('select count(*) from public.plataforma_cobrancas'),0)
await db.exec("set app.master='1'")
await autorizar(A,'agentes',true)
assert.equal(await ok(A,'agentes'),true)
assert.equal(await ok(A,'assistente'),false)
await autorizar(A,'assistente',true)
assert.equal(await ok(B,'assistente'),false)
assert.equal((await resumo(A))[0].provedor,'google')
assert.equal((await escolha(A))[0].ativa,true)
assert.match(String(await reservado(A)),/^[0-9a-f-]{36}$/)
await autorizar(A,'assistente',false)
assert.deepEqual(await resumo(A),[])
await assert.rejects(reservado(A),/Gemini não liberado/)
assert.equal(await ok(A,'agentes'),true)
await db.query('update public.organizations set suspensa=true where id=$1',[A])
assert.equal(await ok(A,'agentes'),false)
assert.deepEqual((await resumo(B)).map(x=>[x.modelo,x.ativa]),[['personal',true]])
assert.equal(await val('select count(*) from public.ia_plataforma_reservas'),1)
assert.equal(await val("select count(*) from public.admin_audit where alvo='ia_gemini_clientes'"),3)
await db.close()
console.log('ACL, separação por destino e org, negação por padrão, revogação, suspensão, credencial própria e proteção contra cobrança verificados.')
