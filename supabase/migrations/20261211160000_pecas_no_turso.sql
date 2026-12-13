-- Peças jurídicas no Turso (11/12/2026). O banco do Supabase estava no limite de 500 MB do plano, e as peças
-- (public.pecas_processos e public.pecas_juridicas, ~83 MB em 90 dias) passam a ficar no Turso (server/pecasTurso.js).
-- Aqui continuam só a fila de dias, a configuração e as páginas federais (licitaflow_juridico, poucos kB).
-- Esta migração só acrescenta: a coleta nova grava no Turso e avisa o Supabase para avançar a fila.
-- As tabelas antigas saem numa migração seguinte, depois que a cópia para o Turso terminar.

begin;

-- O próximo dia da fila, agora com a janela e o tamanho do texto (a limpeza e o índice acontecem no Turso).
create or replace function public.pecas_coleta_proximo(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; c licitaflow_juridico.config;
begin
  select * into c from licitaflow_juridico.config where id;
  if p_token is null or p_token <> c.token then raise exception 'Token inválido'; end if;
  v := licitaflow_juridico.proximo();
  if v is null then return null; end if;
  update licitaflow_juridico.dias set tentado_em = now() where dia = (v->>'dia')::date and passada = (v->>'passada')::smallint;
  return v || jsonb_build_object('janela', c.janela_dias, 'chars', c.texto_chars);
end $$;

-- A página já foi gravada no Turso: avança a fila (o que o pecas_coleta_gravar fazia depois de gravar).
create function public.pecas_coleta_avancar(p_token text, p_dia date, p_passada smallint, p_pagina integer, p_paginas integer, p_lidos integer, p_com integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or p_token <> (select token from licitaflow_juridico.config where id) then raise exception 'Token inválido'; end if;
  update licitaflow_juridico.dias set
    proxima_pagina = p_pagina + 1, paginas = p_paginas, tentado_em = null,
    processos = case when p_pagina = 1 then 0 else processos end + coalesce(p_lidos, 0),
    com_pecas = case when p_pagina = 1 then 0 else com_pecas end + greatest(coalesce(p_com, 0), 0),
    concluido_em = case when p_pagina >= coalesce(p_paginas, 0) then now() end
  where dia = p_dia and passada = p_passada;
  update licitaflow_juridico.config set ultima_coleta = now() where id;
  return jsonb_build_object('ok', true);
end $$;

-- Andamento da fila para a tela (os totais de peças vêm do Turso).
create function public.pecas_fila_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ultimaColeta', greatest((select ultima_coleta from licitaflow_juridico.config where id),(select max(ultima_coleta) from licitaflow_juridico.federal_paginas)),
    'diasPendentes', (select count(*) from licitaflow_juridico.dias where concluido_em is null),
    'diasConcluidos', (select count(*) from licitaflow_juridico.dias where concluido_em is not null),
    'janela', (select janela_dias from licitaflow_juridico.config where id)
  ) where auth.uid() is not null;
$$;

revoke all on function public.pecas_coleta_proximo(text), public.pecas_coleta_avancar(text, date, smallint, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.pecas_coleta_proximo(text), public.pecas_coleta_avancar(text, date, smallint, integer, integer, integer, integer) to service_role;
revoke all on function public.pecas_fila_status() from public, anon;
grant execute on function public.pecas_fila_status() to authenticated;

commit;
