-- Localizar edital com vários termos ao mesmo tempo (28/11/2026).
--
-- O campo juntava tudo num termo só: "96/2026; 160122" virava o número 962026160122 e não achava nada. Agora cada
-- termo (número da compra com ou sem ano, UASG, código de 17 dígitos do Compras.gov, CNPJ do órgão ou nº de controle)
-- é procurado como antes e o resultado é a interseção: o edital precisa casar com TODOS os termos.
-- Mesmas regras e índices de localizar_edital (SECURITY DEFINER pelo motivo da migração 20261127200000).
create or replace function public.localizar_editais(p_termos jsonb, p_uf text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_uf text:=coalesce(p_uf,'');termo text;t text;d text;num text;ano integer;ids text[];s text[];n integer:=0;res jsonb;
begin
 if auth.uid() is null then raise exception 'Autenticação necessária';end if;
 if p_termos is null or jsonb_typeof(p_termos)<>'array' or jsonb_array_length(p_termos) not between 1 and 6 or v_uf !~ '^([A-Z]{2})?$' then
  raise exception 'Filtros inválidos';end if;
 for termo in select jsonb_array_elements_text(p_termos) loop
  t:=trim(termo);
  if length(t) not between 1 and 200 then raise exception 'Filtros inválidos';end if;
  d:=regexp_replace(t,'\D','','g');
  if d='' then raise exception 'Informe um número';end if;
  ano:=null;
  -- "90012/2026" ou "Pregão 12/2026": número e ano. Sem barra: só o número.
  if t ~ '/\s*\d{4}\s*$' then
   ano:=substring(t from '/\s*(\d{4})\s*$')::integer;
   num:=ltrim(regexp_replace(regexp_replace(t,'/\s*\d{4}\s*$',''),'\D','','g'),'0');
  else num:=ltrim(d,'0');end if;
  select coalesce(array_agg(distinct x.controle),'{}') into s from (
   select o.controle from public.oportunidades_indice o where o.controle=t
   union select o.controle from public.oportunidades_indice o
    where num<>'' and ltrim(regexp_replace(split_part(coalesce(o.compra->>'numeroCompra',''),'/',1),'\D','','g'),'0')=num
      and (ano is null or (o.compra->>'anoCompra')=ano::text)
   union select o.controle from public.oportunidades_indice o
    where length(d)=17 and substring(o.compra->>'linkSistemaOrigem' from 'compra=(\d{17})')=d
   union select o.controle from public.oportunidades_indice o
    where length(d)=6 and substring(o.compra->>'linkSistemaOrigem' from 'compra=(\d{6})\d{11}')=d
   union select o.controle from public.oportunidades_indice o where length(d)=14 and o.orgao_cnpj=d
  ) x;
  ids:=case when n=0 then s else array(select unnest(ids) intersect select unnest(s)) end;
  n:=n+1;
  exit when cardinality(ids)=0;
 end loop;
 with filtrados as materialized (
  select o.controle,o.encerramento,o.compra from public.oportunidades_indice o where o.controle=any(ids) and (v_uf='' or o.uf=v_uf)
 ), pagina as (select * from filtrados order by encerramento desc nulls last,controle limit 50)
 select jsonb_build_object('data',coalesce((select jsonb_agg(compra order by encerramento desc nulls last,controle) from pagina),'[]'::jsonb),
  'total',(select count(*) from filtrados)) into res;
 return res;
end;$$;
revoke all on function public.localizar_editais(jsonb,text) from public,anon;
grant execute on function public.localizar_editais(jsonb,text) to authenticated;
