begin;
-- Grupos de WhatsApp da mentoria. Hoje (sem custo): o mentor cria o grupo de cada empresa à mão no WhatsApp, cola o
-- link de convite aqui e manda as mensagens pelo botão "Mandar no WhatsApp". Em espera (desligado, custa assinatura):
-- envio automático pela Z-API (API não oficial: um número comum conectado por QR Code).
-- Um grupo por empresa mentorada: o número conectado (a IA), o celular do mentor e as pessoas da empresa.
-- As mensagens do assistente daquela empresa e os avisos do mentor entram numa fila, que a Vercel entrega
-- (ação "mentoria-whatsapp" de /api/push). Credenciais cifradas pelo servidor; o navegador nunca lê os tokens.
-- Depende de 20261204190000_mentoria_grupos e 20261204200000_mentoria_agente.

-- =========================================================
-- 1. Configuração da Z-API (linha única de notificacoes_config)
-- =========================================================
alter table public.notificacoes_config
  add column zapi_ativo boolean not null default false,
  add column zapi_instancia text check (zapi_instancia is null or zapi_instancia ~ '^[A-Za-z0-9_-]{6,80}$'),
  add column zapi_token_cifrado text,
  add column zapi_client_token_cifrado text,
  add column zapi_telefone_mentor text check (zapi_telefone_mentor is null or zapi_telefone_mentor ~ '^55[0-9]{10,11}$'),
  add column zapi_testado_em timestamptz,
  add constraint notificacoes_config_zapi_completa check (not zapi_ativo or (zapi_instancia is not null and zapi_token_cifrado is not null));
grant select (zapi_ativo, zapi_instancia, zapi_telefone_mentor, zapi_testado_em) on public.notificacoes_config to authenticated;

-- =========================================================
-- 2. Grupo de WhatsApp de cada empresa mentorada e canal no assistente
-- =========================================================
alter table public.mentoria_membros
  add column whatsapp_grupo_id text check (whatsapp_grupo_id is null or whatsapp_grupo_id ~ '^[0-9]{6,40}-group$'),
  add column whatsapp_convite text check (whatsapp_convite is null or whatsapp_convite ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]+$'),
  add column whatsapp_criado_em timestamptz;

alter table public.mentoria_agente add column canal_grupo_whatsapp boolean not null default true;

create or replace function public.mentoria_agente_salvar(p_grupo uuid, p_cfg jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  insert into public.mentoria_agente(grupo_id) values (p_grupo) on conflict do nothing;
  update public.mentoria_agente a set
    ativo = coalesce((p_cfg->>'ativo')::boolean, a.ativo),
    nome = coalesce(nullif(trim(p_cfg->>'nome'), ''), a.nome),
    hora = coalesce((p_cfg->>'hora')::integer, a.hora),
    cobrar_oportunidades = coalesce((p_cfg->>'cobrar_oportunidades')::boolean, a.cobrar_oportunidades),
    cobrar_metas = coalesce((p_cfg->>'cobrar_metas')::boolean, a.cobrar_metas),
    cobrar_prazos = coalesce((p_cfg->>'cobrar_prazos')::boolean, a.cobrar_prazos),
    cobrar_inatividade = coalesce((p_cfg->>'cobrar_inatividade')::boolean, a.cobrar_inatividade),
    parabenizar = coalesce((p_cfg->>'parabenizar')::boolean, a.parabenizar),
    dias_inatividade = coalesce((p_cfg->>'dias_inatividade')::integer, a.dias_inatividade),
    canal_whatsapp = coalesce((p_cfg->>'canal_whatsapp')::boolean, a.canal_whatsapp),
    canal_email = coalesce((p_cfg->>'canal_email')::boolean, a.canal_email),
    canal_grupo_whatsapp = coalesce((p_cfg->>'canal_grupo_whatsapp')::boolean, a.canal_grupo_whatsapp),
    ia_redigir = coalesce((p_cfg->>'ia_redigir')::boolean, a.ia_redigir)
  where a.grupo_id = p_grupo;
end $$;

-- Link do grupo criado à mão pelo mentor (vazio apaga). O mentorado vê o botão "Entrar no grupo".
create function public.mentoria_definir_whatsapp(p_grupo uuid, p_org uuid, p_convite text) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(split_part(trim(coalesce(p_convite, '')), '?', 1), '');
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  if v is not null and v !~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]+$' then raise exception 'Cole o link de convite do grupo (https://chat.whatsapp.com/...)'; end if;
  update public.mentoria_membros set whatsapp_convite = v where grupo_id = p_grupo and org_id = p_org;
  if not found then raise exception 'Empresa não está neste grupo'; end if;
end $$;
revoke all on function public.mentoria_definir_whatsapp(uuid, uuid, text) from public, anon;
grant execute on function public.mentoria_definir_whatsapp(uuid, uuid, text) to authenticated;

-- =========================================================
-- 3. Fila das mensagens nos grupos (Z-API, em espera)
-- =========================================================
create table public.mentoria_whatsapp_envios (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.mentoria_grupos(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  origem text not null check (origem in ('agente', 'aviso')),
  ref uuid not null,
  texto text not null check (length(texto) between 1 and 4000),
  status text not null default 'pendente' check (status in ('pendente', 'enviando', 'enviada', 'erro')),
  tentativas integer not null default 0,
  erro text,
  proxima_em timestamptz not null default now(),
  enviada_em timestamptz,
  created_at timestamptz not null default now(),
  unique (origem, ref, org_id)
);
create index mentoria_whatsapp_envios_fila on public.mentoria_whatsapp_envios(proxima_em) where status in ('pendente', 'enviando');
create index mentoria_whatsapp_envios_grupo on public.mentoria_whatsapp_envios(grupo_id, created_at desc);
alter table public.mentoria_whatsapp_envios enable row level security;
revoke all on public.mentoria_whatsapp_envios from public, anon, authenticated;
grant select on public.mentoria_whatsapp_envios to authenticated;
create policy mentoria_whatsapp_envios_ver on public.mentoria_whatsapp_envios for select to authenticated using (public.mentoria_pode_gerir(grupo_id));

-- Chama a Vercel com o token do agendador (pg_net é assíncrono: sai depois do commit).
create function licitaflow_mentoria.acionar(p_acao text) returns void
language plpgsql security definer set search_path = '' as $$
declare l licitaflow_lembretes.config;
begin
  if to_regnamespace('net') is null then return; end if;
  select * into l from licitaflow_lembretes.config where id;
  if l.token is null or l.url is null then return; end if;
  perform net.http_post(url := l.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-coleta', l.token),
    body := jsonb_build_object('acao', p_acao), timeout_milliseconds := 60000);
end $$;

-- Texto no formato do WhatsApp: título em negrito, mensagem e o link completo do LicitaForce.
create function licitaflow_mentoria.texto_whatsapp(p_titulo text, p_texto text, p_link text) returns text
language sql immutable set search_path = '' as $$
  select left('*' || trim(p_titulo) || '*' || case when nullif(trim(p_texto), '') is not null then E'\n' || trim(p_texto) else '' end
    || case when coalesce(p_link, '') = '' then '' when p_link like 'https://%' then E'\n\n' || p_link else E'\n\nhttps://licitaforce.com.br' || p_link end, 4000)
$$;

-- Mensagem do assistente publicada: vai também para o grupo de WhatsApp da empresa (se o grupo existir).
create function licitaflow_mentoria.whatsapp_da_mensagem() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'enviada' and old.status is distinct from 'enviada'
    and exists (select 1 from public.notificacoes_config where id and zapi_ativo)
    and exists (select 1 from public.mentoria_agente a where a.grupo_id = new.grupo_id and a.canal_grupo_whatsapp)
    and exists (select 1 from public.mentoria_membros m where m.grupo_id = new.grupo_id and m.org_id = new.org_id and m.whatsapp_grupo_id is not null) then
    insert into public.mentoria_whatsapp_envios(grupo_id, org_id, origem, ref, texto)
      values (new.grupo_id, new.org_id, 'agente', new.id, licitaflow_mentoria.texto_whatsapp(new.titulo, new.texto, new.link))
      on conflict do nothing;
  end if;
  return null;
end $$;
create trigger mentoria_agente_mensagens_whatsapp after update of status on public.mentoria_agente_mensagens
  for each row execute function licitaflow_mentoria.whatsapp_da_mensagem();

-- Aviso do mentor entregue a uma empresa: vai também para o grupo de WhatsApp dela.
create function licitaflow_mentoria.whatsapp_do_aviso() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a public.mentoria_avisos;
begin
  if not exists (select 1 from public.notificacoes_config where id and zapi_ativo) then return null; end if;
  select * into a from public.mentoria_avisos where id = new.aviso_id;
  if exists (select 1 from public.mentoria_membros m where m.grupo_id = a.grupo_id and m.org_id = new.org_id and m.whatsapp_grupo_id is not null) then
    insert into public.mentoria_whatsapp_envios(grupo_id, org_id, origem, ref, texto)
      values (a.grupo_id, new.org_id, 'aviso', a.id,
        licitaflow_mentoria.texto_whatsapp(a.titulo, a.texto, case when a.link <> '' then a.link else '/app/mentoria#' || a.id end))
      on conflict do nothing;
  end if;
  return null;
end $$;
create trigger mentoria_entregas_whatsapp after insert on public.mentoria_entregas
  for each row execute function licitaflow_mentoria.whatsapp_do_aviso();

-- Uma chamada à Vercel por comando que encheu a fila (não uma por mensagem).
create function licitaflow_mentoria.whatsapp_acionar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform licitaflow_mentoria.acionar('mentoria-whatsapp');
  return null;
end $$;
create trigger mentoria_whatsapp_envios_acionar after insert on public.mentoria_whatsapp_envios
  for each statement execute function licitaflow_mentoria.whatsapp_acionar();

-- Vercel (token do agendador): reserva um lote e devolve o resultado de cada mensagem.
create function public.mentoria_whatsapp_lote(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform public.lembretes_autorizar(p_token);
  with alvo as (
    select e.id from public.mentoria_whatsapp_envios e
    where e.status in ('pendente', 'enviando') and e.proxima_em <= now()
    order by e.created_at limit 30 for update skip locked
  ), reservado as (
    update public.mentoria_whatsapp_envios e set status = 'enviando', tentativas = e.tentativas + 1, proxima_em = now() + interval '10 minutes'
    from alvo where e.id = alvo.id
    returning e.id, e.grupo_id, e.org_id, e.texto
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'texto', x.texto, 'grupo', m.whatsapp_grupo_id)), '[]') into r
  from reservado x left join public.mentoria_membros m on m.grupo_id = x.grupo_id and m.org_id = x.org_id;
  return r;
end $$;

create function public.mentoria_whatsapp_concluir(p_token text, p_id uuid, p_ok boolean, p_erro text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  update public.mentoria_whatsapp_envios set
    status = case when p_ok then 'enviada' when tentativas >= 3 then 'erro' else 'pendente' end,
    enviada_em = case when p_ok then now() end,
    erro = case when p_ok then null else left(coalesce(p_erro, 'Falha no envio'), 300) end,
    proxima_em = now() + make_interval(mins => 15 * tentativas)
  where id = p_id and status = 'enviando';
end $$;

-- =========================================================
-- 4. "Rodar o assistente agora" num grupo (teste do mentor)
-- =========================================================
drop function licitaflow_mentoria.preparar(timestamptz, boolean);
-- Com p_grupo: só aquele grupo, a qualquer hora e com a rodada completa (as regras de "já cobrado" continuam valendo).
create function licitaflow_mentoria.preparar(p_agora timestamptz default now(), p_forcar_diario boolean default false, p_grupo uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare g record; mb record; h integer := extract(hour from p_agora at time zone 'America/Sao_Paulo'); itens jsonb; n integer := 0; v uuid; total integer;
begin
  if p_grupo is null and (h < 7 or h > 20) then return 0; end if;
  for g in select gr.id, a as cfg from public.mentoria_grupos gr join public.mentoria_agente a on a.grupo_id = gr.id
      where gr.ativo and a.ativo and (p_grupo is null or gr.id = p_grupo) loop
    for mb in select m.org_id, m.entrou_em from public.mentoria_membros m join public.organizations o on o.id = m.org_id
        where m.grupo_id = g.id and not o.suspensa and o.plano <> 'cancelado' loop
      select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem), '[]'), count(*) into itens, total
        from licitaflow_mentoria.cobrancas(g.id, mb.org_id, mb.entrou_em, g.cfg, p_forcar_diario or p_grupo is not null or h = (g.cfg).hora, p_agora) c;
      if total = 0 then continue; end if;
      -- No máximo 4 cobranças por mensagem (as mais urgentes); as demais ficam para a próxima rodada.
      select coalesce(jsonb_agg(x order by (x->>'ordem')::integer), '[]') into itens from (select x from jsonb_array_elements(itens) x limit 4) t;
      total := jsonb_array_length(itens);
      insert into public.mentoria_agente_mensagens(grupo_id, org_id, itens, titulo, texto, link, created_at)
      values (g.id, mb.org_id, itens,
        case when total = 1 then itens->0->>'titulo' else (g.cfg).nome || ': ' || total || ' pontos para hoje' end,
        case when total = 1 then itens->0->>'frase' else (select string_agg('• ' || (x->>'frase'), E'\n') from jsonb_array_elements(itens) x) end,
        itens->0->>'link', p_agora)
      returning id into v;
      insert into public.mentoria_agente_cobrancas(mensagem_id, org_id, chave, ref, created_at)
        select v, mb.org_id, x->>'chave', x->>'ref', p_agora from jsonb_array_elements(itens) x on conflict do nothing;
      -- Sem IA: publica já. Com IA: fica como rascunho para a Vercel reescrever (ou sai sozinha em 30 min).
      if not (g.cfg).ia_redigir then perform licitaflow_mentoria.publicar(v); end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function licitaflow_mentoria.preparar(timestamptz, boolean, uuid) from public, anon, authenticated;

create function public.mentoria_agente_rodar(p_grupo uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n integer; rascunhos integer;
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  if not exists (select 1 from public.mentoria_grupos where id = p_grupo and ativo) then raise exception 'Grupo pausado: reative para rodar o assistente'; end if;
  if not exists (select 1 from public.mentoria_agente where grupo_id = p_grupo and ativo) then raise exception 'Assistente desligado: ligue-o na configuração'; end if;
  n := licitaflow_mentoria.preparar(now(), true, p_grupo);
  select count(*) into rascunhos from public.mentoria_agente_mensagens where grupo_id = p_grupo and status = 'rascunho';
  if rascunhos > 0 then perform licitaflow_mentoria.acionar('mentoria-agente'); end if;
  return jsonb_build_object('mensagens', n, 'rascunhos', rascunhos);
end $$;

-- O agendador da hora também reenvia o que ficou na fila do WhatsApp (falhas voltam em 15/30 min).
create or replace function licitaflow_mentoria.disparar() returns void
language plpgsql security definer set search_path = '' as $$
declare c licitaflow_mentoria.config; hora timestamptz := date_trunc('hour', now()); r record;
begin
  select * into c from licitaflow_mentoria.config where id for update;
  if c.preparado_hora is distinct from hora then
    perform licitaflow_mentoria.preparar();
    update licitaflow_mentoria.config set preparado_hora = hora where id;
  end if;
  -- A IA não respondeu em 30 minutos: sai o texto pronto.
  for r in select id from public.mentoria_agente_mensagens where status = 'rascunho' and created_at < now() - interval '30 minutes' limit 200 loop
    perform licitaflow_mentoria.publicar(r.id);
  end loop;
  if exists (select 1 from public.mentoria_agente_mensagens where status = 'rascunho') then perform licitaflow_mentoria.acionar('mentoria-agente'); end if;
  if exists (select 1 from public.mentoria_whatsapp_envios where status in ('pendente', 'enviando') and proxima_em <= now()) then
    perform licitaflow_mentoria.acionar('mentoria-whatsapp');
  end if;
  delete from public.mentoria_whatsapp_envios where created_at < now() - interval '180 days';
end $$;

revoke all on function licitaflow_mentoria.acionar(text), licitaflow_mentoria.texto_whatsapp(text, text, text),
  licitaflow_mentoria.whatsapp_da_mensagem(), licitaflow_mentoria.whatsapp_do_aviso(), licitaflow_mentoria.whatsapp_acionar(),
  licitaflow_mentoria.disparar() from public, anon, authenticated;
revoke all on function public.mentoria_whatsapp_lote(text), public.mentoria_whatsapp_concluir(text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.mentoria_whatsapp_lote(text), public.mentoria_whatsapp_concluir(text, uuid, boolean, text) to service_role;
revoke all on function public.mentoria_agente_rodar(uuid) from public, anon;
grant execute on function public.mentoria_agente_rodar(uuid) to authenticated;
commit;
