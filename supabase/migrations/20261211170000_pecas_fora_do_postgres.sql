-- Peças jurídicas: fim da passagem para o Turso (11/12/2026). A cópia do Postgres para o Turso terminou
-- (coleta_estado.pecas_copia = 'fim' no Turso) e a pesquisa já lê de lá. Aqui saem as tabelas antigas e as funções
-- que liam ou gravavam nelas (~83 MB no Supabase).
-- A janela passa de 90 dias para 1 ano: o Turso não tem o limite de 500 MB do plano do Supabase.

begin;

-- Coleta federal: o Supabase só guarda as páginas descobertas; os processos vão para o Turso (server/pecasTurso.js).
create or replace function public.pecas_federais_gravar(p_token text,p_fonte text,p_url text,p_reserva uuid,p_paginas jsonb default '[]',p_processos jsonb default '[]',p_erro text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r licitaflow_juridico.federal_paginas;x jsonb;
begin
 if p_token is null or p_token<>(select token from licitaflow_juridico.config where id) then raise exception 'Token inválido';end if;
 select * into r from licitaflow_juridico.federal_paginas where fonte=p_fonte and url=p_url and reserva=p_reserva for update;
 if not found then raise exception 'Reserva inválida';end if;
 if p_erro is not null then update licitaflow_juridico.federal_paginas set erro=left(p_erro,160),reserva=null where fonte=p_fonte and url=p_url;return jsonb_build_object('erro',true);end if;
 if jsonb_typeof(p_paginas)<>'array' or jsonb_array_length(p_paginas)>200 then raise exception 'Lote inválido';end if;
 if coalesce(jsonb_array_length(p_processos),0)>0 then raise exception 'Os processos federais são gravados no Turso';end if;
 if r.profundidade<10 and (select count(*) from licitaflow_juridico.federal_paginas)<10000 then
  for x in select * from jsonb_array_elements(p_paginas) loop
   if licitaflow_juridico.federal_url(p_fonte,x->>'url') and length(x->>'url')<=2000 then
    insert into licitaflow_juridico.federal_paginas(fonte,url,profundidade,processo) values(p_fonte,x->>'url',r.profundidade+1,x->'processo') on conflict(fonte,url) do update set processo=coalesce(excluded.processo,licitaflow_juridico.federal_paginas.processo);
   end if;
  end loop;
 end if;
 update licitaflow_juridico.federal_paginas set ultima_coleta=now(),erro=null,reserva=null,pdf_cursor=pdf_cursor+2 where fonte=p_fonte and url=p_url;
 return jsonb_build_object('pecas',0,'paginas_descobertas',jsonb_array_length(p_paginas));
end $$;
revoke all on function public.pecas_federais_gravar(text,text,text,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.pecas_federais_gravar(text,text,text,uuid,jsonb,jsonb,text) to service_role;

drop function if exists public.buscar_pecas(jsonb, integer);
drop function if exists public.pecas_status();
drop function if exists public.pecas_coleta_gravar(text, date, smallint, integer, integer, integer, jsonb);
drop table if exists public.pecas_juridicas;
drop table if exists public.pecas_processos;
drop sequence if exists licitaflow_juridico.federal_codigo;

-- Um ano de sessões. Os dias novos (de 91 a 365 dias atrás) são lidos uma vez só: a sessão já tem mais de 60 dias,
-- então a passada 1 já pega os recursos e decisões que chegam depois (a passada 2 nasce concluída).
update licitaflow_juridico.config set janela_dias = 365 where id;
insert into licitaflow_juridico.dias(dia, passada, concluido_em)
  select d::date, 2, now() from generate_series(current_date - 365, current_date - 91, interval '1 day') d
on conflict do nothing;
-- Relê a passada 1 dos dias já coletados: o Postgres não tinha o texto dos PDFs, e a busca por palavra volta a achá-lo.
update licitaflow_juridico.dias set concluido_em = null, proxima_pagina = 1, tentado_em = null where passada = 1;

commit;
