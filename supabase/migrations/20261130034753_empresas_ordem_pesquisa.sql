begin;
create function public.buscar_fornecedores_ordenados(p_termo text default '', p_uf text default '', p_pagina integer default 1, p_ordem text default 'valor_desc')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_ufs text[] := '{AC,AL,AP,AM,BA,CE,DF,ES,GO,MA,MT,MS,MG,PA,PB,PR,PE,PI,RJ,RN,RS,RO,RR,SC,SP,SE,TO}'::text[]; termo text := trim(coalesce(p_termo, '')); digitos text; q tsquery; v_bit integer := 0; res jsonb; tam integer := 20;
begin
 if auth.uid() is null then raise exception 'Autenticação necessária'; end if;
 if p_ordem is null or p_ordem not in ('valor_desc','valor_asc') then raise exception 'Ordenação inválida'; end if;
 if p_pagina is null or p_pagina not between 1 and 500 or length(termo) > 128 then raise exception 'Filtros inválidos'; end if;
 if coalesce(p_uf, '') <> '' then
  if array_position(v_ufs, p_uf) is null then raise exception 'UF inválida'; end if;
  v_bit := 1 << (array_position(v_ufs, p_uf) - 1);
 end if;
 digitos := regexp_replace(termo, '[^0-9]', '', 'g');
 if termo !~ '[A-Za-zÀ-ÿ]' and length(digitos) = 14 then
  termo := '';
 else
  digitos := null;
  q := public.oportunidades_termos(termo);
  if termo <> '' and q is null then raise exception 'Informe um nome ou CNPJ para pesquisar'; end if;
 end if;
 with filtrados as materialized (
  select f.* from public.fornecedores_resumo f
   where (digitos is null or f.cnpj = digitos)
     and (q is null or to_tsvector('pg_catalog.portuguese', public.oportunidades_normalizar(f.nome)) @@ q)
     and (v_bit = 0 or f.ufs & v_bit <> 0)
 ), pagina as (
  select * from filtrados order by case when p_ordem='valor_asc' then valor_total end asc nulls last, case when p_ordem='valor_desc' then valor_total end desc nulls last, cnpj limit tam offset (p_pagina - 1) * tam
 )
 select jsonb_build_object(
  'data', coalesce((select jsonb_agg(jsonb_build_object(
      'cnpj', p.cnpj, 'nome', p.nome, 'contratos', p.contratos, 'valor_total', p.valor_total, 'maior_valor', p.maior_valor,
      'primeiro', p.primeiro, 'ultimo', p.ultimo, 'orgao_ultimo', p.orgao_ultimo,
      'ufs', (select coalesce(jsonb_agg(u order by u), '[]'::jsonb) from unnest(v_ufs) with ordinality t(u, i) where p.ufs & (1 << (i::integer - 1)) <> 0))
      order by case when p_ordem='valor_asc' then p.valor_total end asc nulls last, case when p_ordem='valor_desc' then p.valor_total end desc nulls last, p.cnpj) from pagina p), '[]'::jsonb),
  'totalRegistros', (select count(*) from filtrados),
  'totalPaginas', ceil((select count(*) from filtrados)::numeric / tam),
  'status', public.fornecedores_status()) into res;
 return res;
end;$$;

revoke all on function public.buscar_fornecedores_ordenados(text,text,integer,text) from public,anon;
grant execute on function public.buscar_fornecedores_ordenados(text,text,integer,text) to authenticated;
create or replace function public.buscar_fornecedores(p_termo text default '',p_uf text default '',p_pagina integer default 1)
returns jsonb language sql stable security invoker set search_path='' as $$
 select public.buscar_fornecedores_ordenados(p_termo,p_uf,p_pagina,'valor_desc');
$$;

commit;
