-- Banco acima do limite do plano (850 MB em 11/12/2026, o plano grátis permite 500 MB).
-- Desde a 056 a coleta de itens no Postgres está pausada: cada edital alterado criava um job de itens já bloqueado e
-- guardava o id em licitaflow_turso.itens_pausados. Nada lê esses jobs (os itens vêm do Turso e, em último caso, do
-- PNCP), então eles só ocupavam espaço: 53 MB de jobs e 43 MB de ids pausados, crescendo todo dia.
-- Daqui em diante um job de itens novo é descartado em vez de nascer bloqueado, e os que estavam parados saem.
--
-- Para religar a coleta de itens no Postgres (não recomendado com o banco no limite):
--   drop trigger if exists jobs_itens_pausados on licitaflow_coleta.jobs;
-- O espaço só volta ao disco depois de um "vacuum full licitaflow_coleta.jobs;" rodado sozinho no SQL Editor.

create or replace function licitaflow_turso.bloquear_job_itens() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.tipo = 'itens' and not new.concluido then
    return null;  -- descarta o job: a coleta de itens no Postgres segue desligada
  end if;
  return new;
end $$;
revoke all on function licitaflow_turso.bloquear_job_itens() from public, anon, authenticated;

drop trigger if exists jobs_itens_pausados on licitaflow_coleta.jobs;
create trigger jobs_itens_pausados before insert on licitaflow_coleta.jobs
  for each row execute function licitaflow_turso.bloquear_job_itens();

delete from licitaflow_coleta.jobs where tipo = 'itens' and bloqueado and not concluido and request_id is null;
truncate licitaflow_turso.itens_pausados;
