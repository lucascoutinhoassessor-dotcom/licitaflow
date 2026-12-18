-- Fila de IAs dos agentes (provedor 'fila'): várias IAs em ordem, com a lista cifrada no campo "cifrada".
-- Só amplia a regra do provedor; nenhum dado muda.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.ia_chaves_agentes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%provedor%anthropic%' loop
    execute format('alter table public.ia_chaves_agentes drop constraint %I', c.conname);
  end loop;
  for c in select conname from pg_constraint
    where conrelid = 'public.ia_uso'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%provedor%licitaforce%' loop
    execute format('alter table public.ia_uso drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.ia_chaves_agentes add constraint ia_chaves_agentes_provedor_check
  check (provedor in ('anthropic', 'google', 'openai', 'fila'));
alter table public.ia_uso add constraint ia_uso_provedor_check
  check (provedor in ('licitaforce', 'anthropic', 'google', 'openai', 'fila'));
