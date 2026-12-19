-- Use only after the exact licensed app build answers a signed check.
-- The installed Supabase vault must contain licitaforce_mercado_agenda with the same
-- scoped secret as MERCADO_COLETA_AGENDA in production. Never insert it in the repo.
begin;
do $$
begin
 if not exists(select 1 from vault.decrypted_secrets
   where name='licitaforce_mercado_agenda' and length(decrypted_secret)>=40) then
  raise exception 'Chave da agenda dedicada ausente.';
 end if;
 if exists(select 1 from cron.job where jobname='licitaforce-mercado-rodada') then
  raise exception 'Verifique a agenda de mercado já instalada.';
 end if;
end $$;
select cron.schedule('licitaforce-mercado-rodada','0 1,4,10,13,16,19,22 * * *',$tarefa$
 select net.http_get(
  url := 'https://licitaforce.com.br/api/mercado?acao=carga',
  headers := jsonb_build_object('Authorization',
   'Bearer '||(select decrypted_secret from vault.decrypted_secrets
   where name='licitaforce_mercado_agenda')),
  timeout_milliseconds := 118000
 )
 where exists(select 1 from licitaflow_dados_mercado.bases where automatico);
$tarefa$);
-- New job and both branches stay paused during verification.
select cron.alter_job((select jobid from cron.job where jobname='licitaforce-mercado-rodada'),active:=false);
commit;
