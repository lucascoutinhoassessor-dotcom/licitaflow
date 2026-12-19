begin;
-- WhatsApp com grupos automáticos (Master → WhatsApp e grupos).
-- Um número comum, conectado por QR Code na Evolution API (servidor próprio na Oracle Cloud grátis), cria um grupo
-- por empresa cliente com as pessoas da empresa e o celular do master (administrador). As mensagens da IA de
-- engajamento saem também nesse grupo. Tudo nasce DESLIGADO e só o master liga, pausa ou remove.
-- A chave da Evolution é cifrada pelo servidor (Vercel); o navegador nunca lê a chave.
-- Quem fala com a Evolution é a Vercel: ação "whatsapp-grupos" de /api/push, chamada pelo banco com o token do agendador.
-- Depende de 20261127000010 (licitaflow_lembretes.config, lembretes_autorizar) e 20261212090000 (engajamento_mensagens).

create schema if not exists licitaflow_whatsapp;
revoke all on schema licitaflow_whatsapp from public, anon, authenticated;

-- =========================================================
-- 1. Configuração (linha única)
-- =========================================================
create table public.whatsapp_config (
  id boolean primary key default true check (id),
  ativo boolean not null default false,
  url text check (url is null or url ~ '^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?$'),
  instancia text not null default 'licitaforce' check (instancia ~ '^[A-Za-z0-9_-]{3,60}$'),
  chave_cifrada text,
  tem_chave boolean generated always as (chave_cifrada is not null) stored,
  telefone_master text check (telefone_master is null or telefone_master ~ '^55[0-9]{10,11}$'),
  numero_conectado text,
  conectado_em timestamptz,
  verificado_em timestamptz,
  -- Grupos automáticos para cada empresa ativa e envio da IA de engajamento nos grupos.
  criar_grupos boolean not null default false,
  incluir_teste boolean not null default true,
  enviar_engajamento boolean not null default false,
  -- Contra bloqueio do número: poucos grupos novos por hora.
  grupos_por_hora integer not null default 4 check (grupos_por_hora between 1 and 20),
  nome_grupo text not null default 'LicitaForce · {empresa}' check (length(nome_grupo) between 3 and 100 and position('{empresa}' in nome_grupo) > 0),
  boas_vindas text not null default E'*Bem-vindos ao grupo do LicitaForce*\nAqui chegam os avisos da plataforma para a {empresa}: oportunidades do Radar, prazos, disputas e dicas do dia.'
    check (length(boas_vindas) between 1 and 1000),
  updated_at timestamptz not null default now(),
  check (not ativo or (url is not null and chave_cifrada is not null))
);
insert into public.whatsapp_config default values;
alter table public.whatsapp_config enable row level security;
revoke all on public.whatsapp_config from public, anon, authenticated;
grant select (id, ativo, url, instancia, tem_chave, telefone_master, numero_conectado, conectado_em, verificado_em, criar_grupos, incluir_teste,
  enviar_engajamento, grupos_por_hora, nome_grupo, boas_vindas, updated_at) on public.whatsapp_config to authenticated;
create policy whatsapp_config_master on public.whatsapp_config for select to authenticated using ((select public.is_platform_admin()));
create trigger whatsapp_config_atualizado before update on public.whatsapp_config for each row execute function public.set_updated_at();

-- =========================================================
-- 2. Grupo de cada empresa
-- =========================================================
-- pendente: na fila para criar · criado · erro (tenta de novo até 3 vezes) · pausado (master: não recebe nada)
-- removido (master: o número saiu do grupo e a criação automática não recria).
create table public.whatsapp_grupos (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'criado', 'erro', 'pausado', 'removido')),
  grupo_jid text unique check (grupo_jid is null or grupo_jid ~ '^[0-9-]{10,60}@g\.us$'),
  convite text check (convite is null or convite ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]+$'),
  nome text,
  participantes text[] not null default '{}',
  tentativas integer not null default 0,
  erro text,
  proxima_em timestamptz not null default now(),
  criado_em timestamptz,
  updated_at timestamptz not null default now()
);
create index whatsapp_grupos_fila on public.whatsapp_grupos(proxima_em) where status in ('pendente', 'erro');
alter table public.whatsapp_grupos enable row level security;
revoke all on public.whatsapp_grupos from public, anon, authenticated;
grant select on public.whatsapp_grupos to authenticated;
create policy whatsapp_grupos_master on public.whatsapp_grupos for select to authenticated using ((select public.is_platform_admin()));
create trigger whatsapp_grupos_atualizado before update on public.whatsapp_grupos for each row execute function public.set_updated_at();

-- =========================================================
-- 3. Fila de mensagens nos grupos
-- =========================================================
create table public.whatsapp_envios (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  origem text not null check (origem in ('engajamento', 'master', 'boas_vindas', 'teste')),
  ref text not null check (length(ref) between 1 and 120),
  texto text not null check (length(texto) between 1 and 4000),
  status text not null default 'pendente' check (status in ('pendente', 'enviando', 'enviada', 'erro', 'cancelada')),
  tentativas integer not null default 0,
  erro text,
  proxima_em timestamptz not null default now(),
  enviada_em timestamptz,
  created_at timestamptz not null default now(),
  unique (origem, ref, org_id)
);
create index whatsapp_envios_fila on public.whatsapp_envios(proxima_em) where status in ('pendente', 'enviando');
create index whatsapp_envios_org on public.whatsapp_envios(org_id, created_at desc);
create index whatsapp_envios_recentes on public.whatsapp_envios(created_at desc);
alter table public.whatsapp_envios enable row level security;
revoke all on public.whatsapp_envios from public, anon, authenticated;
grant select on public.whatsapp_envios to authenticated;
create policy whatsapp_envios_master on public.whatsapp_envios for select to authenticated using ((select public.is_platform_admin()));

-- =========================================================
-- 4. Funções de apoio
-- =========================================================
-- Celular brasileiro em formato internacional (igual a telefoneWhatsapp do servidor), ou null.
create function licitaflow_whatsapp.telefone(p text) returns text
language sql immutable set search_path = '' as $$
  select case when d ~ '^55[0-9]{10,11}$' then d end from (
    select case when length(x) in (10, 11) then '55' || x else x end as d from (
      select regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^00', '') as x) a) b
$$;

-- Celulares das pessoas da empresa (perfil), sem repetição.
create function licitaflow_whatsapp.telefones(p_org uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct t order by t), '{}') from (
    select licitaflow_whatsapp.telefone(p.telefone) t from public.memberships m join public.profiles p on p.id = m.user_id where m.org_id = p_org) x
  where t is not null
$$;

-- Para o servidor (botões do master): celulares de uma empresa.
create function public.whatsapp_telefones_empresa(p_org uuid) returns text[]
language sql stable security definer set search_path = '' as $$ select licitaflow_whatsapp.telefones(p_org) $$;

-- Empresas que podem ter grupo: ativas, não canceladas (e fora do teste grátis se o master quiser).
create function licitaflow_whatsapp.empresa_elegivel(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organizations o, public.whatsapp_config c
    where o.id = p_org and c.id and not o.suspensa and o.plano <> 'cancelado' and (c.incluir_teste or o.plano <> 'trial'))
$$;

-- Texto no formato do WhatsApp: título em negrito, mensagem e o link do LicitaForce.
create function licitaflow_whatsapp.texto(p_titulo text, p_texto text, p_link text) returns text
language sql immutable set search_path = '' as $$
  select left('*' || trim(p_titulo) || '*' || case when nullif(trim(p_texto), '') is not null then E'\n' || trim(p_texto) else '' end
    || case when coalesce(p_link, '') = '' then '' when p_link like 'https://%' then E'\n\n' || p_link else E'\n\nhttps://licitaforce.com.br' || p_link end, 4000)
$$;

-- Chama a Vercel com o token do agendador (pg_net é assíncrono: sai depois do commit).
create function licitaflow_whatsapp.acionar() returns void
language plpgsql security definer set search_path = '' as $$
declare l licitaflow_lembretes.config;
begin
  if to_regnamespace('net') is null then return; end if;
  if not exists (select 1 from public.whatsapp_config where id and ativo) then return; end if;
  select * into l from licitaflow_lembretes.config where id;
  if l.token is null or l.url is null then return; end if;
  perform net.http_post(url := l.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-coleta', l.token),
    body := '{"acao":"whatsapp-grupos"}'::jsonb, timeout_milliseconds := 60000);
end $$;

-- =========================================================
-- 5. IA de engajamento → grupo da empresa
-- =========================================================
create function licitaflow_whatsapp.do_engajamento() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'enviada' and old.status is distinct from 'enviada'
    and exists (select 1 from public.whatsapp_config where id and ativo and enviar_engajamento)
    and exists (select 1 from public.whatsapp_grupos g where g.org_id = new.org_id and g.status = 'criado' and g.grupo_jid is not null) then
    insert into public.whatsapp_envios(org_id, origem, ref, texto)
      values (new.org_id, 'engajamento', new.id::text, licitaflow_whatsapp.texto(new.titulo, new.texto, new.link))
      on conflict do nothing;
  end if;
  return null;
end $$;
create trigger engajamento_mensagens_whatsapp after update of status on public.engajamento_mensagens
  for each row execute function licitaflow_whatsapp.do_engajamento();

-- Uma chamada à Vercel por comando que encheu a fila (não uma por mensagem).
create function licitaflow_whatsapp.fila_acionar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform licitaflow_whatsapp.acionar();
  return null;
end $$;
create trigger whatsapp_envios_acionar after insert on public.whatsapp_envios
  for each statement execute function licitaflow_whatsapp.fila_acionar();

-- =========================================================
-- 6. Trabalho da Vercel (token do agendador)
-- =========================================================
-- Devolve o que fazer agora: grupos a criar (no limite por hora), grupos com gente nova e um lote de mensagens.
create function public.whatsapp_lote(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.whatsapp_config; criados integer; vagas integer; criar jsonb := '[]'; sincronizar jsonb := '[]'; envios jsonb := '[]';
begin
  perform public.lembretes_autorizar(p_token);
  select * into c from public.whatsapp_config where id;
  if not coalesce(c.ativo, false) then return jsonb_build_object('ativo', false); end if;

  if c.criar_grupos then
    -- Empresas novas entram na fila sozinhas (uma linha por empresa; removido/pausado nunca volta sozinho).
    insert into public.whatsapp_grupos(org_id)
      select o.id from public.organizations o
      where not o.suspensa and o.plano <> 'cancelado' and (c.incluir_teste or o.plano <> 'trial')
        and not exists (select 1 from public.whatsapp_grupos g where g.org_id = o.id)
        and cardinality(licitaflow_whatsapp.telefones(o.id)) > 0
      on conflict do nothing;
  end if;

  select count(*) into criados from public.whatsapp_grupos where criado_em > now() - interval '1 hour';
  vagas := greatest(0, least(2, c.grupos_por_hora - criados));
  if vagas > 0 then
    with alvo as (
      select g.org_id from public.whatsapp_grupos g
      where g.status in ('pendente', 'erro') and g.proxima_em <= now() and g.tentativas < 3 and licitaflow_whatsapp.empresa_elegivel(g.org_id)
      order by g.proxima_em limit vagas for update skip locked
    ), reservado as (
      update public.whatsapp_grupos g set tentativas = g.tentativas + 1, proxima_em = now() + interval '20 minutes'
      from alvo where g.org_id = alvo.org_id returning g.org_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('org', r.org_id, 'empresa', o.nome, 'telefones', to_jsonb(licitaflow_whatsapp.telefones(r.org_id)))), '[]')
      into criar from reservado r join public.organizations o on o.id = r.org_id;
  end if;

  -- Gente nova na empresa: entra no grupo que já existe (até 5 grupos por rodada).
  select coalesce(jsonb_agg(x), '[]') into sincronizar from (
    select jsonb_build_object('org', g.org_id, 'grupo', g.grupo_jid,
      'novos', to_jsonb(array(select t from unnest(licitaflow_whatsapp.telefones(g.org_id)) t where not t = any(g.participantes)))) x
    from public.whatsapp_grupos g
    where g.status = 'criado' and g.grupo_jid is not null
      and exists (select 1 from unnest(licitaflow_whatsapp.telefones(g.org_id)) t where not t = any(g.participantes))
    limit 5) s;

  with alvo as (
    select e.id from public.whatsapp_envios e
    where e.status in ('pendente', 'enviando') and e.proxima_em <= now()
    order by e.created_at limit 20 for update skip locked
  ), reservado as (
    update public.whatsapp_envios e set status = 'enviando', tentativas = e.tentativas + 1, proxima_em = now() + interval '10 minutes'
    from alvo where e.id = alvo.id returning e.id, e.org_id, e.texto
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'texto', x.texto, 'grupo', case when g.status = 'criado' then g.grupo_jid end)), '[]') into envios
  from reservado x left join public.whatsapp_grupos g on g.org_id = x.org_id;

  return jsonb_build_object('ativo', true, 'criar', criar, 'sincronizar', sincronizar, 'envios', envios);
end $$;

-- Resultado da criação de um grupo (p_erro preenchido = falhou).
create function public.whatsapp_grupo_concluir(p_token text, p_org uuid, p_jid text, p_convite text, p_nome text, p_participantes text[], p_erro text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  if p_erro is null then
    update public.whatsapp_grupos set status = 'criado', grupo_jid = p_jid, convite = p_convite, nome = left(p_nome, 100),
      participantes = coalesce(p_participantes, '{}'), erro = null, tentativas = 0, criado_em = now()
    where org_id = p_org;
  else
    update public.whatsapp_grupos set status = 'erro', erro = left(p_erro, 300), proxima_em = now() + make_interval(mins => 30 * greatest(tentativas, 1))
    where org_id = p_org and status in ('pendente', 'erro');
  end if;
end $$;

-- Celulares já tentados no grupo (adicionados ou não): não se tenta de novo a cada rodada.
create function public.whatsapp_grupo_participantes(p_token text, p_org uuid, p_telefones text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  update public.whatsapp_grupos set participantes = array(select distinct t from unnest(participantes || coalesce(p_telefones, '{}')) t order by t)
  where org_id = p_org;
end $$;

create function public.whatsapp_envio_concluir(p_token text, p_id uuid, p_ok boolean, p_erro text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  update public.whatsapp_envios set
    status = case when p_ok then 'enviada' when tentativas >= 3 then 'erro' else 'pendente' end,
    enviada_em = case when p_ok then now() end,
    erro = case when p_ok then null else left(coalesce(p_erro, 'Falha no envio'), 300) end,
    proxima_em = now() + make_interval(mins => 15 * tentativas)
  where id = p_id and status = 'enviando';
end $$;

-- =========================================================
-- 7. Painel do master
-- =========================================================
create function public.admin_whatsapp_painel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Acesso restrito ao master'; end if;
  select jsonb_build_object(
    'empresas', coalesce((select jsonb_agg(x order by x->>'empresa') from (
      select jsonb_build_object('org', o.id, 'empresa', o.nome, 'plano', o.plano, 'suspensa', o.suspensa,
        'telefones', cardinality(licitaflow_whatsapp.telefones(o.id)), 'pessoas', (select count(*) from public.memberships m where m.org_id = o.id),
        'status', g.status, 'grupo', g.grupo_jid, 'convite', g.convite, 'nome_grupo', g.nome, 'participantes', cardinality(coalesce(g.participantes, '{}')),
        'erro', g.erro, 'criado_em', g.criado_em,
        'ultima_mensagem', (select max(e.enviada_em) from public.whatsapp_envios e where e.org_id = o.id and e.status = 'enviada')) x
      from public.organizations o left join public.whatsapp_grupos g on g.org_id = o.id
      where o.plano <> 'cancelado' or g.org_id is not null) t), '[]'),
    'envios', coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('id', e.id, 'empresa', o.nome, 'origem', e.origem, 'status', e.status, 'texto', left(e.texto, 300), 'erro', e.erro,
        'quando', coalesce(e.enviada_em, e.created_at)) x
      from public.whatsapp_envios e join public.organizations o on o.id = e.org_id order by e.created_at desc limit 100) t), '[]'),
    'fila', (select count(*) from public.whatsapp_envios where status in ('pendente', 'enviando')),
    'enviadas_7d', (select count(*) from public.whatsapp_envios where status = 'enviada' and enviada_em > now() - interval '7 days'),
    'erros_7d', (select count(*) from public.whatsapp_envios where status = 'erro' and created_at > now() - interval '7 days')
  ) into r;
  return r;
end $$;

-- =========================================================
-- 8. Agendador: a cada 10 minutos, só chama a Vercel se houver trabalho
-- =========================================================
create function licitaflow_whatsapp.disparar() returns void
language plpgsql security definer set search_path = '' as $$
declare c public.whatsapp_config;
begin
  select * into c from public.whatsapp_config where id;
  if not coalesce(c.ativo, false) then return; end if;
  if exists (select 1 from public.whatsapp_envios where status in ('pendente', 'enviando') and proxima_em <= now())
    or exists (select 1 from public.whatsapp_grupos where status in ('pendente', 'erro') and tentativas < 3 and proxima_em <= now())
    or (c.criar_grupos and exists (select 1 from public.organizations o where not o.suspensa and o.plano <> 'cancelado'
          and (c.incluir_teste or o.plano <> 'trial') and not exists (select 1 from public.whatsapp_grupos g where g.org_id = o.id)))
    or exists (select 1 from public.whatsapp_grupos g where g.status = 'criado'
          and exists (select 1 from unnest(licitaflow_whatsapp.telefones(g.org_id)) t where not t = any(g.participantes))) then
    perform licitaflow_whatsapp.acionar();
  end if;
  delete from public.whatsapp_envios where created_at < now() - interval '180 days';
end $$;

revoke all on function licitaflow_whatsapp.telefone(text), licitaflow_whatsapp.telefones(uuid), licitaflow_whatsapp.empresa_elegivel(uuid),
  licitaflow_whatsapp.texto(text, text, text), licitaflow_whatsapp.acionar(), licitaflow_whatsapp.do_engajamento(),
  licitaflow_whatsapp.fila_acionar(), licitaflow_whatsapp.disparar() from public, anon, authenticated;
revoke all on function public.whatsapp_lote(text), public.whatsapp_grupo_concluir(text, uuid, text, text, text, text[], text),
  public.whatsapp_grupo_participantes(text, uuid, text[]), public.whatsapp_envio_concluir(text, uuid, boolean, text),
  public.whatsapp_telefones_empresa(uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_telefones_empresa(uuid) to service_role;
grant execute on function public.whatsapp_lote(text), public.whatsapp_grupo_concluir(text, uuid, text, text, text, text[], text),
  public.whatsapp_grupo_participantes(text, uuid, text[]), public.whatsapp_envio_concluir(text, uuid, boolean, text) to service_role;
revoke all on function public.admin_whatsapp_painel() from public, anon;
grant execute on function public.admin_whatsapp_painel() to authenticated;

do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-whatsapp-grupos';
  perform cron.schedule('licitaflow-whatsapp-grupos', '3-59/10 * * * *',
    'set statement_timeout = ''15s''; set lock_timeout = ''5s''; select licitaflow_whatsapp.disparar() from (select pg_try_advisory_xact_lock(73481091) livre) t where t.livre');
end $$;

commit;
