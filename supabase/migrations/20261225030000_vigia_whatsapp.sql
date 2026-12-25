-- Confere a conexão do WhatsApp a cada 10 minutos (/api/push whatsapp-vigia). Sem isto, a conferência é de hora em hora.
create or replace function licitaflow_whatsapp.vigiar() returns void
language plpgsql security definer set search_path='' as $$
declare l licitaflow_lembretes.config;
begin
  if to_regnamespace('net') is null or not exists (select 1 from public.whatsapp_config where id and ativo) then return; end if;
  select * into l from licitaflow_lembretes.config where id;
  if l.token is null or l.url is null then return; end if;
  perform net.http_post(url := l.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-coleta', l.token),
    body := '{"acao":"whatsapp-vigia"}'::jsonb, timeout_milliseconds := 100000);
end $$;
revoke all on function licitaflow_whatsapp.vigiar() from public, anon, authenticated;
do $$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('licitaflow-whatsapp-vigia', '6-59/10 * * * *', 'select licitaflow_whatsapp.vigiar()');
  end if;
end $$;
