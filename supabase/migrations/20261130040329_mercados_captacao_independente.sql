begin;
alter table public.mercados_modulos add column coleta_ativa boolean not null default true;
alter table public.mercados_fontes add column solicitada_em timestamptz;
alter table public.mercados_fontes drop constraint mercados_fontes_tipo_check;
alter table public.mercados_fontes add constraint mercados_fontes_tipo_check check(tipo in('caixa','caixa-leilao','json'));
create or replace function public.mercados_retirar_fonte() returns jsonb language sql security definer set search_path='' as $$
 with candidata as(select f.id from public.mercados_fontes f join public.mercados_modulos m on m.id=f.modulo
  where f.ativo and m.coleta_ativa and (f.ultima_coleta is null or f.ultima_coleta<now()-interval '1 day' or f.solicitada_em>f.ultima_coleta)
   and(f.ultima_tentativa is null or f.ultima_tentativa<now()-interval '10 minutes')
  order by f.ultima_coleta nulls first,f.id for update of f skip locked limit 1),
 reservada as(update public.mercados_fontes f set ultima_tentativa=now() from candidata c where f.id=c.id returning f.*)
 select to_jsonb(r) from reservada r;
$$;
create function public.admin_coleta_mercado(p_modulo text,p_ativa boolean) returns void language plpgsql security definer set search_path='' as $$
begin perform public.exigir_admin();update public.mercados_modulos set coleta_ativa=p_ativa where id=p_modulo;if not found then raise exception 'Módulo inválido';end if;end $$;
create function public.admin_agendar_mercado(p_modulo text) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin perform public.exigir_admin();update public.mercados_fontes set solicitada_em=now() where modulo=p_modulo and ativo;get diagnostics n=row_count;return n;end $$;
create function public.admin_fonte_mercado_ativa(p_id text,p_ativa boolean) returns void language plpgsql security definer set search_path='' as $$
begin perform public.exigir_admin();update public.mercados_fontes set ativo=p_ativa where id=p_id;if not found then raise exception 'Fonte inválida';end if;end $$;
create function public.admin_contexto_mercado(p_modulo text) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin perform public.exigir_admin();return(select to_jsonb(m) from public.mercados_modulos m where id=p_modulo);end $$;
revoke all on function public.admin_coleta_mercado(text,boolean),public.admin_agendar_mercado(text),public.admin_fonte_mercado_ativa(text,boolean),public.admin_contexto_mercado(text) from public,anon;
grant execute on function public.admin_coleta_mercado(text,boolean),public.admin_agendar_mercado(text),public.admin_fonte_mercado_ativa(text,boolean),public.admin_contexto_mercado(text) to authenticated;
insert into public.mercados_fontes(id,modulo,nome,tipo,url,ativo)
 select 'caixa-leilao-'||lower(uf),'leiloes-extrajudiciais','CAIXA · leilões · '||uf,'caixa-leilao','https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_'||uf||'.csv',true
 from unnest(string_to_array('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO',' '))uf;
commit;
