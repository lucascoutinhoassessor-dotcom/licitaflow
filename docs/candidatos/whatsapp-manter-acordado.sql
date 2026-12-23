-- Mantém acordada a Evolution na hospedagem gratuita do Render, que dorme após 15 minutos sem visitas.
-- A cada 10 minutos o banco abre a página inicial do servidor salvo no Master. Não envia chave nem dados.
-- Pode ser aplicado mais de uma vez. Para desfazer: select cron.unschedule('licitaflow-whatsapp-acordado');
do $$
begin
  if to_regclass('cron.job') is null or to_regnamespace('net') is null then
    raise exception 'Ative as extensões pg_cron e pg_net antes';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-whatsapp-acordado';
  perform cron.schedule('licitaflow-whatsapp-acordado', '*/10 * * * *',
    $c$select net.http_get(url := url || '/', timeout_milliseconds := 60000) from public.whatsapp_config
       where id and ativo and url ~ '^https://[a-z0-9-]+\.onrender\.com$'$c$);
end $$;
