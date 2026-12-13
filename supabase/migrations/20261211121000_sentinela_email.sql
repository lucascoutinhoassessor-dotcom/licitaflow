-- E-mail da Sentinela. O master liga o envio e escolhe o padrão (na hora ou resumo diário, no horário dos
-- lembretes); cada usuário pode trocar para si em Configurações → Lembretes e avisos, ou deixar de receber.
-- Vai para os membros da organização do processo (o mesmo público do push), só para mudanças médias e altas e
-- só de processos com monitoramento ligado. A entrega usa a fila de notificações (SMTP de Master → Integrações).

alter table public.notificacoes_config
  add column if not exists sentinela_email_ativo boolean not null default false,
  add column if not exists sentinela_email_padrao text not null default 'diario';
alter table public.notificacoes_config drop constraint if exists notificacoes_config_sentinela_email_padrao_check;
alter table public.notificacoes_config add constraint notificacoes_config_sentinela_email_padrao_check
  check (sentinela_email_padrao in ('na_hora', 'diario'));
grant select (sentinela_email_ativo, sentinela_email_padrao) on public.notificacoes_config to authenticated;
grant update (sentinela_email_ativo, sentinela_email_padrao) on public.notificacoes_config to authenticated;

alter table public.push_agentes_preferencias add column if not exists sentinela_email text;
alter table public.push_agentes_preferencias drop constraint if exists push_agentes_preferencias_sentinela_email_check;
alter table public.push_agentes_preferencias add constraint push_agentes_preferencias_sentinela_email_check
  check (sentinela_email is null or sentinela_email in ('na_hora', 'diario', 'nunca'));

alter table public.notificacoes_envios drop constraint if exists notificacoes_envios_origem_check;
alter table public.notificacoes_envios add constraint notificacoes_envios_origem_check
  check (origem in ('lembrete', 'aviso', 'ia', 'mentoria', 'sentinela'));

create schema if not exists licitaflow_sentinela;

-- Mudanças à espera do e-mail: uma linha por processo e mudança (vem da linha do tempo do processo).
create table if not exists licitaflow_sentinela.email_fila (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  processo_id uuid not null,
  titulo text not null,
  nivel text not null default 'medio',
  criado_em timestamptz not null default now(),
  na_hora_em timestamptz,
  diario_em timestamptz
);
create index if not exists email_fila_pendentes on licitaflow_sentinela.email_fila (criado_em) where na_hora_em is null or diario_em is null;
alter table licitaflow_sentinela.email_fila enable row level security;
revoke all on licitaflow_sentinela.email_fila from public, anon, authenticated;

create table if not exists licitaflow_sentinela.email_estado (
  id boolean primary key default true check (id),
  diario_data date
);
insert into licitaflow_sentinela.email_estado default values on conflict do nothing;
alter table licitaflow_sentinela.email_estado enable row level security;
revoke all on licitaflow_sentinela.email_estado from public, anon, authenticated;

create or replace function licitaflow_sentinela.guardar_para_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.tipo = 'sentinela' and coalesce(new.dados ->> 'nivel', 'medio') <> 'baixo' then
    insert into licitaflow_sentinela.email_fila (org_id, processo_id, titulo, nivel)
    values (new.org_id, new.processo_id, left(regexp_replace(new.titulo, '^Sentinela:\s*', ''), 300), coalesce(new.dados ->> 'nivel', 'medio'));
  end if;
  return new;
end $$;
drop trigger if exists processo_eventos_sentinela_email on public.processo_eventos;
create trigger processo_eventos_sentinela_email after insert on public.processo_eventos
  for each row execute function licitaflow_sentinela.guardar_para_email();

-- Monta os e-mails: "na hora" a cada rodada e o resumo diário uma vez por dia, a partir do horário dos lembretes.
create or replace function licitaflow_sentinela.enfileirar_emails(p_agora timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  cfg public.notificacoes_config;
  est licitaflow_sentinela.email_estado;
  local timestamp := p_agora at time zone 'America/Sao_Paulo';
  n integer := 0;
  k integer;
  fazer_diario boolean;
begin
  select * into cfg from public.notificacoes_config where id;
  select * into est from licitaflow_sentinela.email_estado where id for update;
  delete from licitaflow_sentinela.email_fila where criado_em < p_agora - interval '7 days';
  if cfg is null or not cfg.sentinela_email_ativo then
    -- Desligado: descarta o que chegou, para não mandar um acumulado quando o master ligar.
    update licitaflow_sentinela.email_fila set na_hora_em = coalesce(na_hora_em, p_agora), diario_em = coalesce(diario_em, p_agora)
    where na_hora_em is null or diario_em is null;
    return 0;
  end if;
  fazer_diario := est.diario_data is distinct from local::date and extract(hour from local) >= cfg.hora;

  with pend as (
    select f.* from licitaflow_sentinela.email_fila f where f.na_hora_em is null and f.criado_em > p_agora - interval '2 days'
  ), dest as (
    select m.user_id, p.org_id, p.id as processo_id, coalesce(nullif(p.numero, '') || ' · ', '') || left(p.objeto, 90) as nome, f.titulo, f.nivel, f.criado_em
    from pend f
    join public.processos p on p.id = f.processo_id and coalesce(p.monitorar, true)
    join public.organizations o on o.id = p.org_id and not o.suspensa
    join public.memberships m on m.org_id = p.org_id
    left join public.push_agentes_preferencias pr on pr.user_id = m.user_id
    where coalesce(pr.sentinela_email, cfg.sentinela_email_padrao) = 'na_hora'
  ), por_usuario as (
    select user_id, (array_agg(org_id order by criado_em))[1] as org_id, count(*) as total,
      count(distinct processo_id) as processos, (array_agg(processo_id order by criado_em))[1] as processo1,
      (array_agg(titulo order by nivel = 'alto' desc, criado_em))[1] as titulo1,
      string_agg('• ' || nome || ': ' || titulo, E'\n' order by nivel = 'alto' desc, criado_em) as linhas
    from dest group by user_id
  )
  insert into public.notificacoes_envios (user_id, org_id, origem, chaves, titulo, texto, link, canal)
  select user_id, org_id, 'sentinela', array['na_hora'],
    case when total = 1 then 'Sentinela: ' || left(titulo1, 120) else 'Sentinela: ' || total || ' mudanças nos editais' end,
    left(linhas, 3500),
    case when processos = 1 then '/app/processos/' || processo1 else '/app/agentes/sentinela' end,
    'email'
  from por_usuario;
  get diagnostics k = row_count;
  n := n + k;
  update licitaflow_sentinela.email_fila set na_hora_em = p_agora where na_hora_em is null;

  if fazer_diario then
    with pend as (
      select f.* from licitaflow_sentinela.email_fila f where f.diario_em is null and f.criado_em > p_agora - interval '2 days'
    ), dest as (
      select m.user_id, p.org_id, p.id as processo_id, coalesce(nullif(p.numero, '') || ' · ', '') || left(p.objeto, 90) as nome, f.titulo, f.nivel, f.criado_em
      from pend f
      join public.processos p on p.id = f.processo_id and coalesce(p.monitorar, true)
      join public.organizations o on o.id = p.org_id and not o.suspensa
      join public.memberships m on m.org_id = p.org_id
      left join public.push_agentes_preferencias pr on pr.user_id = m.user_id
      where coalesce(pr.sentinela_email, cfg.sentinela_email_padrao) = 'diario'
    ), por_usuario as (
      select user_id, (array_agg(org_id order by criado_em))[1] as org_id, count(*) as total,
        count(distinct processo_id) as processos, (array_agg(processo_id order by criado_em))[1] as processo1,
        string_agg('• ' || nome || ': ' || titulo, E'\n' order by nivel = 'alto' desc, criado_em) as linhas
      from dest group by user_id
    )
    insert into public.notificacoes_envios (user_id, org_id, origem, chaves, titulo, texto, link, canal)
    select user_id, org_id, 'sentinela', array['diario'],
      'Resumo da Sentinela: ' || total || case when total = 1 then ' mudança' else ' mudanças' end || ' nos editais',
      left(linhas, 3500),
      case when processos = 1 then '/app/processos/' || processo1 else '/app/agentes/sentinela' end,
      'email'
    from por_usuario;
    get diagnostics k = row_count;
    n := n + k;
    update licitaflow_sentinela.email_fila set diario_em = p_agora where diario_em is null;
    update licitaflow_sentinela.email_estado set diario_data = local::date where id;
  end if;
  return n;
end $$;
revoke execute on function licitaflow_sentinela.enfileirar_emails(timestamptz) from public, anon, authenticated;
revoke execute on function licitaflow_sentinela.guardar_para_email() from public, anon, authenticated;

-- Para a tela de preferências do usuário: o envio está ligado e qual é o padrão.
create or replace function public.sentinela_email_padrao() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('ativo', sentinela_email_ativo, 'padrao', sentinela_email_padrao, 'hora', hora)
    from public.notificacoes_config where id), jsonb_build_object('ativo', false, 'padrao', 'diario', 'hora', 9));
$$;
revoke execute on function public.sentinela_email_padrao() from public, anon;
grant execute on function public.sentinela_email_padrao() to authenticated;

do $$ begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('licitaflow-sentinela-email', '*/10 * * * *', 'select licitaflow_sentinela.enfileirar_emails()');
  end if;
end $$;
