-- Vigia das cargas do GitHub (12/12/2026)
--
-- A carga diária da Análise de mercado (atualizar-mercado.yml, 06:23) e a semanal das derrotas da
-- Análise de empresas (atualizar-derrotas.yml, domingo 15:17) dependem do agendamento do GitHub,
-- que é "melhor esforço": em 12/12 o primeiro horário da carga diária simplesmente não disparou.
--
-- O que esta migração faz:
--   1. De hora em hora (minuto 41) o banco chama /api/push {acao:'vigia-cargas'} com o token do agendador
--      dos lembretes. O servidor consulta as execuções no GitHub; se a carga passou do horário sem rodar,
--      dispara de novo (até 2 tentativas). Se ainda assim não sair, avisa os masters.
--   2. O aviso entra em notificacoes_envios (origem 'vigia', canal push): sai pelo mesmo entregador dos
--      lembretes, com e-mail/WhatsApp de reserva quando o aparelho não recebe. Uma vez por carga e horário.
--   3. O master vê a situação de cada carga em Integrações (admin_vigia_cargas).
begin;

alter table public.notificacoes_envios drop constraint if exists notificacoes_envios_origem_check;
alter table public.notificacoes_envios add constraint notificacoes_envios_origem_check
  check (origem in ('lembrete', 'aviso', 'ia', 'mentoria', 'sentinela', 'vigia'));
create index if not exists notificacoes_envios_vigia on public.notificacoes_envios using gin (chaves) where origem = 'vigia';

create table if not exists licitaflow_lembretes.vigia_cargas (
  carga text primary key check (carga in ('mercado', 'derrotas', 'github')),
  situacao text not null check (situacao in ('ok', 'aguardando', 'disparada', 'atrasada', 'sem_acesso')),
  detalhe text check (detalhe is null or length(detalhe) <= 500),
  esperado_em timestamptz,
  ultima_ok_em timestamptz,
  disparada_em timestamptz,
  conferido_em timestamptz not null default now()
);
alter table licitaflow_lembretes.vigia_cargas enable row level security;
revoke all on licitaflow_lembretes.vigia_cargas from public, anon, authenticated;

-- O servidor grava o que viu no GitHub (token privado do agendador).
create or replace function public.vigia_cargas_registrar(p_token text, p_cargas jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  if jsonb_typeof(p_cargas) <> 'array' or jsonb_array_length(p_cargas) > 5 then raise exception 'Cargas inválidas'; end if;
  insert into licitaflow_lembretes.vigia_cargas as v (carga, situacao, detalhe, esperado_em, ultima_ok_em, disparada_em, conferido_em)
  select x.carga, x.situacao, left(x.detalhe, 500), x.esperado_em, x.ultima_ok_em, x.disparada_em, now()
  from jsonb_to_recordset(p_cargas) as x(carga text, situacao text, detalhe text, esperado_em timestamptz, ultima_ok_em timestamptz, disparada_em timestamptz)
  on conflict (carga) do update set situacao = excluded.situacao, detalhe = excluded.detalhe, esperado_em = excluded.esperado_em,
    ultima_ok_em = coalesce(excluded.ultima_ok_em, v.ultima_ok_em),
    disparada_em = coalesce(excluded.disparada_em, v.disparada_em), conferido_em = now();
  -- Sem problema com o GitHub nesta rodada: some a linha de "sem acesso".
  if not exists (select 1 from jsonb_to_recordset(p_cargas) as x(carga text) where x.carga = 'github') then
    delete from licitaflow_lembretes.vigia_cargas where carga = 'github';
  end if;
end $$;

-- Avisa cada master uma vez por chave (push, com reserva por e-mail/WhatsApp).
create or replace function public.vigia_cargas_avisar(p_token text, p_chave text, p_titulo text, p_texto text) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform public.lembretes_autorizar(p_token);
  if p_chave is null or length(p_chave) not between 5 and 120 then raise exception 'Chave inválida'; end if;
  if exists (select 1 from public.notificacoes_envios e where e.origem = 'vigia' and e.chaves @> array[p_chave]) then return 0; end if;
  insert into public.notificacoes_envios (user_id, org_id, origem, chaves, titulo, texto, link, canal)
  select pa.user_id, null, 'vigia', array[p_chave], left(p_titulo, 120), left(p_texto, 1000), '/master/integracoes', 'push'
  from public.platform_admins pa;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.vigia_cargas_registrar(text, jsonb), public.vigia_cargas_avisar(text, text, text, text) from public, anon, authenticated;
grant execute on function public.vigia_cargas_registrar(text, jsonb), public.vigia_cargas_avisar(text, text, text, text) to service_role;

-- Tela do master.
-- Sino do master: até onde cada master já leu os avisos do vigia.
create table if not exists licitaflow_lembretes.vigia_leitura (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lido_em timestamptz not null default now()
);
alter table licitaflow_lembretes.vigia_leitura enable row level security;
revoke all on licitaflow_lembretes.vigia_leitura from public, anon, authenticated;

-- Tela e sino do master: situação de cada carga e os avisos dos últimos 14 dias deste master.
create or replace function public.admin_vigia_cargas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare lido timestamptz; agenda boolean := false;
begin
  if not public.is_platform_admin() then raise exception 'Acesso negado'; end if;
  select l.lido_em into lido from licitaflow_lembretes.vigia_leitura l where l.user_id = auth.uid();
  if to_regclass('cron.job') is not null then
    execute 'select coalesce((select active from cron.job where jobname = $1), false)' into agenda using 'licitaflow-vigia-cargas';
  end if;
  return jsonb_build_object(
    'cargas', coalesce((select jsonb_agg(to_jsonb(v) order by v.carga) from licitaflow_lembretes.vigia_cargas v), '[]'::jsonb),
    'agenda', agenda,
    'nao_lidos', (select count(*) from public.notificacoes_envios e
                  where e.origem = 'vigia' and e.user_id = auth.uid() and e.created_at > coalesce(lido, '-infinity'::timestamptz)
                    and e.created_at > now() - interval '14 days'),
    'avisos', coalesce((select jsonb_agg(jsonb_build_object('titulo', a.titulo, 'texto', a.texto, 'status', a.status, 'criado_em', a.created_at,
                          'lido', a.created_at <= coalesce(lido, '-infinity'::timestamptz)) order by a.created_at desc)
      from (select e.titulo, e.texto, e.status, e.created_at from public.notificacoes_envios e
            where e.origem = 'vigia' and e.user_id = auth.uid() and e.created_at > now() - interval '14 days'
            order by e.created_at desc limit 10) a), '[]'::jsonb));
end $$;
revoke all on function public.admin_vigia_cargas() from public, anon;
grant execute on function public.admin_vigia_cargas() to authenticated;

create or replace function public.admin_vigia_ler() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Acesso negado'; end if;
  insert into licitaflow_lembretes.vigia_leitura (user_id, lido_em) values (auth.uid(), now())
  on conflict (user_id) do update set lido_em = now();
end $$;
revoke all on function public.admin_vigia_ler() from public, anon;
grant execute on function public.admin_vigia_ler() to authenticated;

create or replace function licitaflow_lembretes.disparar_vigia() returns void
language plpgsql security definer set search_path = '' as $$
declare c licitaflow_lembretes.config;
begin
  select * into c from licitaflow_lembretes.config where id;
  if c.token is null or to_regnamespace('net') is null then return; end if;
  perform net.http_post(url := c.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-coleta', c.token),
    body := '{"acao":"vigia-cargas"}'::jsonb, timeout_milliseconds := 60000);
end $$;
revoke all on function licitaflow_lembretes.disparar_vigia() from public, anon, authenticated;

do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-vigia-cargas';
  perform cron.schedule('licitaflow-vigia-cargas', '41 * * * *',
    'set statement_timeout = ''15s''; set lock_timeout = ''5s''; select licitaflow_lembretes.disparar_vigia() from (select pg_try_advisory_xact_lock(73481080) livre) t where t.livre');
end $$;

commit;
