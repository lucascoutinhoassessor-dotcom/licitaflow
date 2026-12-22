-- Preserva somente categoria pública enumerada e teto numérico para refinamento da busca.
begin;
create or replace function licitaflow_central.filtros_memoria(f text,a jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(k,v),'{}'::jsonb)
 from jsonb_each(case when jsonb_typeof(a)='object' then a else '{}'::jsonb end) e(k,v)
 where case k
 when 'uf' then f in ('oportunidades','precos','pca') and jsonb_typeof(v)='string' and (v #>> '{}')=any(string_to_array('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO',' '))
 when 'esfera' then f in ('oportunidades','pca') and v in ('"F"','"E"','"M"','"D"')
 when 'dia' then f='oportunidades' and v in ('0','1','2','3','4')
 when 'modalidade' then f in ('oportunidades','precos') and (v::text) ~ '^([1-9]|1[0-3])$'
 when 'min' then f='oportunidades' and case when jsonb_typeof(v)='number' then (v::text)::numeric between 0 and 1000000000000 else false end
 when 'max' then f='oportunidades' and case when jsonb_typeof(v)='number' then (v::text)::numeric between 0 and 1000000000000 else false end
 when 'categoria' then f='oportunidades' and v=to_jsonb('informatica'::text)
 when 'ano' then f='pca' and v::text ~ '^(202[1-9]|20[3-9][0-9])$'
 when 'posicao' then f='edital' and v in ('1','2','3')
 when 'tipo' then f='precos' and v in ('"catmat"','"catser"','"pdm"')
 when 'analise' then f='precos' and v in ('"fornecedor"','"marca"','"orgao"')
 when 'codigo' then f='precos' and jsonb_typeof(v)='string' and (v #>> '{}') ~ '^[1-9][0-9]{1,9}$'
 when 'de' then f='precos' and jsonb_typeof(v)='string' and (v #>> '{}') ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
 when 'ate' then f='precos' and jsonb_typeof(v)='string' and (v #>> '{}') ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
 when 'confirmacao_pendente' then f in ('oportunidades','precos','pca') and v='true'::jsonb
 when 'requer_termo' then f in ('oportunidades','pca') and v='true'::jsonb
 when 'requer_municipio' then f in ('oportunidades','precos') and v='true'::jsonb
 else false end
$$;

commit;
