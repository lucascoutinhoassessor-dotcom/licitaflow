begin;
-- Nenhuma data de sessão é inventada nas publicações federais que não a informam.
alter table public.pecas_processos alter column sessao drop not null;
alter table public.pecas_processos add column chave_federal text;
create unique index pecas_processos_chave_federal on public.pecas_processos(chave_federal) where chave_federal is not null;
create unique index pecas_federais_arquivo on public.pecas_juridicas(codigo,tipo,arquivo_url) where codigo<0;
create sequence licitaflow_juridico.federal_codigo increment by -1 minvalue -2147483647 maxvalue -1 start -1;
create table licitaflow_juridico.federal_paginas(
 fonte text not null check(fonte in('pf','mcom')),url text not null check(length(url)<=2000),
 profundidade integer not null default 0 check(profundidade between 0 and 10),processo jsonb,
 ultima_coleta timestamptz,tentativa timestamptz,reserva uuid,erro text,pdf_cursor integer not null default 0,
 primary key(fonte,url)
);
alter table licitaflow_juridico.federal_paginas enable row level security;
revoke all on licitaflow_juridico.federal_paginas from public,anon,authenticated;
create function licitaflow_juridico.federal_url(p_fonte text,p_url text) returns boolean language sql immutable set search_path='' as $$
 select length(p_url)<=2000 and case p_fonte
 when 'pf' then p_url like 'https://www.gov.br/pf/pt-br/assuntos/licitacoes/%'
 when 'mcom' then p_url like 'https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1/%' else false end;
$$;
create function public.pecas_federais_proximo(p_token text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r licitaflow_juridico.federal_paginas;
begin
 if p_token is null or p_token<>(select token from licitaflow_juridico.config where id) then raise exception 'Token inválido';end if;
 if not(select ativo from licitaflow_juridico.config where id) then return null;end if;
 insert into licitaflow_juridico.federal_paginas(fonte,url) values
 ('pf','https://www.gov.br/pf/pt-br/assuntos/licitacoes/'||extract(year from current_date)::int),
 ('pf','https://www.gov.br/pf/pt-br/assuntos/licitacoes/'||(extract(year from current_date)::int-1)),
 ('mcom','https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1/concorrencia') on conflict do nothing;
 select * into r from licitaflow_juridico.federal_paginas where (ultima_coleta is null or ultima_coleta<now()-interval '1 day')
 and(tentativa is null or tentativa<now()-interval '30 minutes') order by tentativa nulls first,ultima_coleta nulls first,profundidade,url for update skip locked limit 1;
 if not found then return null;end if;
 update licitaflow_juridico.federal_paginas set tentativa=now(),reserva=gen_random_uuid() where fonte=r.fonte and url=r.url returning * into r;
 return to_jsonb(r);
end $$;
create function public.pecas_federais_gravar(p_token text,p_fonte text,p_url text,p_reserva uuid,p_paginas jsonb default '[]',p_processos jsonb default '[]',p_erro text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r licitaflow_juridico.federal_paginas;p jsonb;x jsonb;v_codigo integer;n integer:=0;raiz text;k text;z integer;
begin
 if p_token is null or p_token<>(select token from licitaflow_juridico.config where id) then raise exception 'Token inválido';end if;
 select * into r from licitaflow_juridico.federal_paginas where fonte=p_fonte and url=p_url and reserva=p_reserva for update;
 if not found then raise exception 'Reserva inválida';end if;
 if p_erro is not null then update licitaflow_juridico.federal_paginas set erro=left(p_erro,160),reserva=null where fonte=p_fonte and url=p_url;return jsonb_build_object('erro',true);end if;
 if jsonb_typeof(p_paginas)<>'array' or jsonb_array_length(p_paginas)>200 or jsonb_typeof(p_processos)<>'array' or jsonb_array_length(p_processos)>30 then raise exception 'Lote inválido';end if;
 if r.profundidade<10 and (select count(*) from licitaflow_juridico.federal_paginas)<10000 then
  for x in select * from jsonb_array_elements(p_paginas) loop
   if licitaflow_juridico.federal_url(p_fonte,x->>'url') and length(x->>'url')<=2000 then
    insert into licitaflow_juridico.federal_paginas(fonte,url,profundidade,processo) values(p_fonte,x->>'url',r.profundidade+1,x->'processo') on conflict(fonte,url) do update set processo=coalesce(excluded.processo,licitaflow_juridico.federal_paginas.processo);
   end if;
  end loop;
 end if;
 for p in select * from jsonb_array_elements(p_processos) loop
  if not licitaflow_juridico.federal_url(p_fonte,p->>'url') or coalesce(jsonb_array_length(p->'pecas'),0)>100 then raise exception 'Processo federal inválido';end if;
  k:=p_fonte||'|'||coalesce(p->>'chave',p->>'url');
  insert into public.pecas_processos(codigo,portal,chave_federal,orgao,municipio,uf,modalidade,numero,objeto,lei14133,sessao,url)
  values(nextval('licitaflow_juridico.federal_codigo')::int,'govbr-'||p_fonte,k,
   case p_fonte when 'pf' then 'Polícia Federal' else 'Ministério das Comunicações' end,left(p->>'municipio',120),left(p->>'uf',2),left(p->>'modalidade',80),left(p->>'numero',60),left(coalesce(p->>'objeto',''),400),null,null,p->>'url')
  on conflict(chave_federal) where chave_federal is not null do update set atualizado_em=now(),objeto=case when length(excluded.objeto)>length(public.pecas_processos.objeto) then excluded.objeto else public.pecas_processos.objeto end
  returning codigo into v_codigo;
  for x in select * from jsonb_array_elements(p->'pecas') loop
   if x->>'tipo' not in('impugnacao','esclarecimento','intencao-recurso','recurso','contrarrazoes') or x->>'papel' not in('pedido','resposta') or not licitaflow_juridico.federal_url(p_fonte,x->>'arquivo_url') or x->>'arquivo_url' !~* '\.pdf(/@@(display-file|download)/file)?$' then raise exception 'Peça federal inválida';end if;
   insert into public.pecas_juridicas(codigo,tipo,papel,titulo,empresa,item,arquivo_url,trecho,data,conteudo)
   values(v_codigo,x->>'tipo',x->>'papel',left(x->>'titulo',200),null,left(x->>'item',40),x->>'arquivo_url',null,null,
    case when length(coalesce(x->>'texto',''))>=80 then strip(to_tsvector('pg_catalog.portuguese',public.oportunidades_normalizar(left(x->>'texto',2500)))) end)
   on conflict(codigo,tipo,arquivo_url) where codigo<0 do update set titulo=excluded.titulo,papel=excluded.papel,conteudo=coalesce(excluded.conteudo,public.pecas_juridicas.conteudo);
   get diagnostics z=row_count;n:=n+z;
  end loop;
 end loop;
 update licitaflow_juridico.federal_paginas set ultima_coleta=now(),erro=null,reserva=null,pdf_cursor=pdf_cursor+2 where fonte=p_fonte and url=p_url;
 return jsonb_build_object('pecas',n,'paginas_descobertas',jsonb_array_length(p_paginas));
end $$;
create function licitaflow_juridico.disparar_federal() returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_juridico.config;
begin
 select * into c from licitaflow_juridico.config where id;
 if not c.ativo or to_regnamespace('net') is null then return false;end if;
 perform net.http_get(url:=replace(c.url,'acao=coletar','acao=coletar-federal'),headers:=jsonb_build_object('x-coleta',c.token),timeout_milliseconds:=60000);
 return true;
end $$;
revoke all on all functions in schema licitaflow_juridico from public,anon,authenticated;
revoke all on function public.pecas_federais_proximo(text),public.pecas_federais_gravar(text,text,text,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.pecas_federais_proximo(text),public.pecas_federais_gravar(text,text,text,uuid,jsonb,jsonb,text) to service_role;
insert into licitaflow_juridico.federal_paginas(fonte,url) values
 ('pf','https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/diretoria-de-administracao-e-logistica-policial-dlog/inexigibilidade-de-licitacao/pregao-eletronico-no-149-2026-uasg-200334'),
 ('mcom','https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1/concorrencia') on conflict do nothing;
do $$begin if to_regnamespace('cron') is not null then perform cron.schedule('licitaflow-juridico-federal','*/5 * * * *','select licitaflow_juridico.disparar_federal();');end if;end $$;
create or replace function public.buscar_pecas(p_filtros jsonb default '{}', p_pagina integer default 1)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare q tsquery; parte text; termo text := trim(coalesce(p_filtros->>'busca', '')); tipos text[]; v_uf text := upper(coalesce(p_filtros->>'uf', ''));
  org text := public.oportunidades_normalizar(trim(coalesce(p_filtros->>'orgao', ''))); nova boolean := coalesce((p_filtros->>'novaLei')::boolean, false);
  tam constant integer := 20; res jsonb;
begin
  if auth.uid() is null then raise exception 'Autenticação necessária'; end if;
  if p_pagina is null or p_pagina not between 1 and 500 or length(termo) > 300 or length(org) > 120 or v_uf !~ '^([A-Z]{2})?$' then raise exception 'Filtros inválidos'; end if;
  select array_agg(x) into tipos from jsonb_array_elements_text(coalesce(p_filtros->'tipos', '["impugnacao","esclarecimento","intencao-recurso","recurso","contrarrazoes"]')) x;
  if coalesce(array_length(tipos, 1), 0) = 0 then raise exception 'Selecione ao menos um tipo de peça'; end if;
  foreach parte in array string_to_array(termo, ';') loop
    if public.oportunidades_termos(parte) is not null then q := case when q is null then public.oportunidades_termos(parte) else q || public.oportunidades_termos(parte) end; end if;
  end loop;
  if termo <> '' and q is null then raise exception 'Informe uma palavra-chave para pesquisar'; end if;
  with achadas as materialized (
    select j.id, j.codigo, j.tipo, j.papel, j.titulo, j.empresa, j.item, j.arquivo_url, j.trecho, j.data,
           coalesce(j.data, p.sessao::timestamp at time zone 'America/Sao_Paulo',p.atualizado_em) ordem
      from public.pecas_juridicas j join public.pecas_processos p on p.codigo = j.codigo
     where j.tipo = any(tipos)
       and (q is null or j.busca @@ q or j.conteudo @@ q or p.busca @@ q)
       and (v_uf = '' or p.uf = v_uf)
       and (org = '' or public.oportunidades_normalizar(p.orgao || ' ' || coalesce(p.municipio, '')) like '%' || org || '%')
       and (not nova or p.lei14133)
  ), pagina as (
    select * from achadas order by ordem desc, id desc offset (p_pagina - 1) * tam limit tam
  )
  select jsonb_build_object(
    'total', (select count(*) from achadas),
    'porTipo', coalesce((select jsonb_object_agg(tipo, n) from (select tipo, count(*) n from achadas group by tipo) t), '{}'),
    'data', coalesce((select jsonb_agg(jsonb_build_object(
        'id', g.id, 'tipo', g.tipo, 'papel', g.papel, 'titulo', g.titulo, 'empresa', g.empresa, 'item', g.item,
        'arquivoUrl', g.arquivo_url, 'trecho', g.trecho, 'data', g.data,
        'processo', jsonb_build_object('codigo', p.codigo, 'portal', p.portal, 'orgao', p.orgao, 'municipio', p.municipio, 'uf', p.uf, 'modalidade', p.modalidade,
          'numero', p.numero, 'objeto', p.objeto, 'lei14133', p.lei14133, 'sessao', p.sessao, 'url', p.url))
        order by g.ordem desc, g.id desc)
      from pagina g join public.pecas_processos p on p.codigo = g.codigo), '[]')
  ) into res;
  return res;
end $$;
revoke all on function public.buscar_pecas(jsonb, integer) from public, anon;
grant execute on function public.buscar_pecas(jsonb, integer) to authenticated;

create or replace function public.pecas_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pecas', (select count(*) from public.pecas_juridicas),
    'pecasFederais',(select count(*) from public.pecas_juridicas j join public.pecas_processos p on p.codigo=j.codigo where p.portal like 'govbr-%'),
    'comTexto', (select count(*) from public.pecas_juridicas where conteudo is not null),
    'processos', (select count(*) from public.pecas_processos),
    'desde', (select min(sessao) from public.pecas_processos),
    'ate', (select max(sessao) from public.pecas_processos),
    'ultimaColeta', greatest((select ultima_coleta from licitaflow_juridico.config where id),(select max(ultima_coleta) from licitaflow_juridico.federal_paginas)),
    'diasPendentes', (select count(*) from licitaflow_juridico.dias where concluido_em is null),
    'diasConcluidos', (select count(*) from licitaflow_juridico.dias where concluido_em is not null)
  ) where auth.uid() is not null;
$$;
revoke all on function public.pecas_status() from public, anon;
grant execute on function public.pecas_status() to authenticated;

commit;
