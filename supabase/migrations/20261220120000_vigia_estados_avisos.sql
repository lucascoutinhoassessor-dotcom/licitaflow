-- Vigia do Sentinela: estado da conexão detalhado e aviso de desconexão repetido enquanto durar.
--
-- Antes (20261212120000): o resumo só dizia computador/celular/nenhum e o aviso de "ninguém vigiando" saía UMA vez
-- por mudança, depois de 5 minutos. Em 18/12/2026 a organização ficou horas "sem login" com um aviso só, às 11h46.
--
-- 1. vigia_resumo ganha `estado` (máquina de estados do lado do servidor, que não depende do aparelho conseguir
--    avisar) e `motivo_detalhe`:
--      CONNECTED        aparelho com sinal e leitura confirmada no portal;
--      DEGRADED         aparelho com sinal e login, mas as leituras do portal estão falhando;
--      AUTH_REQUIRED    aparelho com sinal, sem login válido no Compras.gov.br (o portal pede login/validação);
--      DEVICE_OFFLINE   nenhum aparelho mandou sinal ao LicitaForce nos últimos 3 minutos;
--      DISCONNECTED     nenhum aparelho conectado nos últimos 30 dias.
--    O resumo continua com situacao/motivo (o site e o app do celular já usam).
-- 2. Aviso recorrente: confirmada a desconexão (padrão 3 min estável), o primeiro aviso sai; depois repete a cada
--    `intervalo_min` (padrão 3) enquanto o problema persistir, até `max_rapidos` vezes, e então a cada
--    `intervalo_lento_min` (padrão 30), sempre no horário permitido (7h às 21h, Brasília). Quando volta, sai
--    "Conexão restabelecida". Liga/desliga geral no master (licitaflow_pav.vigia_avisos_config) e por usuário
--    (push_agentes_preferencias.sentinela_repetir). A repetição não empilha o sino: atualiza o mesmo aviso não lido.
--    O push usa a mesma etiqueta (substitui o anterior na barra, com som de novo).

begin;

alter table licitaflow_pav.vigia_estado add column if not exists estado text;
alter table licitaflow_pav.vigia_estado add column if not exists repeticoes integer not null default 0;
alter table licitaflow_pav.vigia_estado add column if not exists caiu_em timestamptz;

alter table public.push_agentes_preferencias add column if not exists sentinela_repetir boolean not null default true;

create table if not exists licitaflow_pav.vigia_avisos_config (
  id boolean primary key default true check (id),
  repetir boolean not null default true,
  intervalo_min integer not null default 3 check (intervalo_min between 1 and 60),
  confirmar_min integer not null default 3 check (confirmar_min between 1 and 30),
  max_rapidos integer not null default 10 check (max_rapidos between 0 and 200),
  intervalo_lento_min integer not null default 30 check (intervalo_lento_min between 5 and 240),
  hora_inicio integer not null default 7 check (hora_inicio between 0 and 23),
  hora_fim integer not null default 21 check (hora_fim between 1 and 24),
  updated_at timestamptz not null default now()
);
alter table licitaflow_pav.vigia_avisos_config enable row level security;
insert into licitaflow_pav.vigia_avisos_config (id) values (true) on conflict do nothing;

create or replace function licitaflow_pav.vigia_resumo(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  eleito jsonb; dispositivos jsonb; algum_vivo boolean; algum_lendo_mal boolean; precisa boolean;
  situacao text; motivo text; estado text; detalhe text; ultimo_sinal timestamptz;
begin
  with d as (
    select c.id, c.nome, c.tipo, c.versao, c.sinal_em,
           c.sinal_em > now() - interval '3 minutes' as vivo,
           coalesce(c.estado -> 'portais_logados', '[]'::jsonb) ? 'comprasgov' as logado,
           c.estado ->> 'leitura_portal' as leitura,
           c.estado ->> 'ultima_leitura_confirmada_em' as lida_em
    from public.pav_computadores c
    where c.org_id = p_org and c.sinal_em > now() - interval '30 days'
  )
  select
    (select jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'sinal_em', x.sinal_em)
       from d x where x.vivo and x.logado
       order by (x.tipo = 'computador') desc, x.sinal_em desc limit 1),
    coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'versao', x.versao,
                'sinal_em', x.sinal_em, 'vivo', x.vivo, 'logado', x.vivo and x.logado,
                'leitura', case when not x.vivo then null else x.leitura end, 'leitura_confirmada_em', x.lida_em)
              order by x.vivo desc, (x.tipo = 'computador') desc, x.sinal_em desc) from d x), '[]'::jsonb),
    exists (select 1 from d x where x.vivo),
    exists (select 1 from d x where x.vivo and x.leitura = 'sem_leitura'),
    (select max(x.sinal_em) from d x)
  into eleito, dispositivos, algum_vivo, algum_lendo_mal, ultimo_sinal;

  if eleito is not null then
    situacao := case when eleito ->> 'tipo' = 'computador' then 'computador' else 'celular' end;
    estado := 'CONNECTED';
  else
    situacao := 'nenhum';
    motivo := case when algum_vivo then 'sem_login' else 'desligado' end;
    if algum_lendo_mal then
      estado := 'DEGRADED';
      detalhe := 'O aparelho está conectado ao Compras.gov.br, mas o portal não devolveu leituras válidas nos últimos 10 minutos.';
    elsif algum_vivo then
      estado := 'AUTH_REQUIRED';
      detalhe := 'O aparelho está ligado, mas sem login válido no Compras.gov.br. O portal pede para entrar de novo.';
    elsif ultimo_sinal is not null then
      estado := 'DEVICE_OFFLINE';
      detalhe := 'Nenhum computador ou celular mandou sinal ao LicitaForce nos últimos 3 minutos.';
    else
      estado := 'DISCONNECTED';
      detalhe := 'Nenhum computador ou celular conectado ao Sentinela.';
    end if;
  end if;

  precisa := exists (
      select 1 from public.processos p join licitaflow_sentinela.editais e on e.controle = p.pncp_controle
      where p.org_id = p_org and p.monitorar and p.arquivado_em is null
        and e.estado ->> 'link_origem' ~ '[?&]compra=\d{17}(&|$)'
        and (p.data_abertura is null or p.data_abertura between now() - interval '45 days' and now() + interval '2 days'))
    or exists (
      select 1 from public.pav_sessoes s
      where s.org_id = p_org and s.portal = 'comprasgov' and s.situacao in ('vigia', 'acompanhando')
        and greatest(s.created_at, coalesce(s.ultimo_evento_em, s.created_at)) > now() - interval '45 days');

  return jsonb_build_object('situacao', situacao, 'motivo', motivo, 'estado', estado, 'motivo_detalhe', detalhe,
    'precisa', precisa, 'eleito', eleito, 'dispositivos', dispositivos, 'ultimo_sinal_em', ultimo_sinal,
    'desde', (select v.caiu_em from licitaflow_pav.vigia_estado v where v.org_id = p_org and v.situacao = 'nenhum'),
    'conferido_em', now());
end $$;
revoke all on function licitaflow_pav.vigia_resumo(uuid) from public, anon, authenticated;

-- Avisa os membros (sino + push). Repetição: atualiza o aviso de desconexão ainda não lido em vez de empilhar.
create or replace function licitaflow_pav.avisar_vigia(p_org uuid, p_titulo text, p_texto text, p_chave text,
  p_repeticao boolean default false, p_desde timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_link text := '/app/agentes/sentinela';
begin
  if p_repeticao then
    with alvo as (
      select distinct on (n.user_id) n.id
      from public.notificacoes n left join public.push_agentes_preferencias pref on pref.user_id = n.user_id
      where n.org_id = p_org and n.tipo = 'sentinela' and n.link = v_link and n.lida_em is null
        and coalesce(pref.sentinela, true) and coalesce(pref.sentinela_repetir, true)
        and n.created_at >= coalesce(p_desde, now() - interval '1 day')
      order by n.user_id, n.created_at desc)
    update public.notificacoes n set titulo = p_titulo, mensagem = p_texto, created_at = now()
    from alvo where n.id = alvo.id;
  end if;

  insert into public.notificacoes (org_id, user_id, tipo, titulo, mensagem, link)
  select p_org, m.user_id, 'sentinela', p_titulo, p_texto, v_link
  from public.memberships m left join public.push_agentes_preferencias pref on pref.user_id = m.user_id
  where m.org_id = p_org and coalesce(pref.sentinela, true)
    and (not p_repeticao or coalesce(pref.sentinela_repetir, true))
    and not (p_repeticao and exists (
      select 1 from public.notificacoes n where n.org_id = p_org and n.user_id = m.user_id and n.tipo = 'sentinela'
        and n.link = v_link and n.lida_em is null and n.created_at >= now() - interval '5 seconds'));

  insert into licitaflow_sentinela.chat_push (aviso, inscricao_id, org_id, payload)
  select p_chave, i.id, p_org,
         jsonb_build_object('titulo', p_titulo, 'texto', left(p_texto, 180), 'url', v_link, 'tag', 'sentinela-vigia-' || p_org::text)
  from public.memberships m join public.push_inscricoes i on i.user_id = m.user_id
  left join public.push_agentes_preferencias pref on pref.user_id = m.user_id
  where m.org_id = p_org and coalesce(pref.sentinela, true)
    and (not p_repeticao or coalesce(pref.sentinela_repetir, true))
  on conflict do nothing;
end $$;
revoke all on function licitaflow_pav.avisar_vigia(uuid, text, text, text, boolean, timestamptz) from public, anon, authenticated;
drop function if exists licitaflow_pav.avisar_vigia(uuid, text, text, text);

-- Texto do aviso de desconexão conforme o estado.
create or replace function licitaflow_pav.texto_desconexao(p_estado text, p_minutos integer)
returns text[] language sql immutable set search_path = '' as $$
  select case p_estado
    when 'AUTH_REQUIRED' then array['Compras.gov.br pedindo validação',
      'O Compras.gov.br está solicitando uma validação. Toque para restabelecer a conexão: entre no portal pelo app Sentinela ou pelo Pregão ao Vivo.']
    when 'DEGRADED' then array['Sentinela com falha de leitura',
      'O aparelho está conectado, mas o Compras.gov.br não devolve leituras válidas. Toque para ver o estado e validar a conexão.']
    else array['Sentinela desconectado',
      'Não foi possível comunicar com o vigia. Seu monitoramento está temporariamente interrompido. Verifique a internet e as permissões do aparelho.']
  end
  || array[case when p_minutos >= 6 then ' Interrompido há ' || p_minutos || ' min.' else '' end];
$$;

create or replace function licitaflow_pav.conferir_vigias(p_hora integer default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  o record; r jsonb; atual licitaflow_pav.vigia_estado; cfg licitaflow_pav.vigia_avisos_config;
  sit text; mot text; est text; nome text; avisos integer := 0; minutos integer; t text[]; espera interval;
  hora integer := coalesce(p_hora, extract(hour from now() at time zone 'America/Sao_Paulo')::integer);
  titulo text; texto text; no_horario boolean;
begin
  select * into cfg from licitaflow_pav.vigia_avisos_config where id;
  if not found then cfg := row(true, true, 3, 3, 10, 30, 7, 21, now())::licitaflow_pav.vigia_avisos_config; end if;
  no_horario := hora >= cfg.hora_inicio and hora < cfg.hora_fim;

  for o in
    select g.id from public.organizations g
    where not g.suspensa and not public.teste_encerrado(g.id)
      and exists (select 1 from public.pav_computadores c where c.org_id = g.id and c.sinal_em > now() - interval '30 days')
  loop
    r := licitaflow_pav.vigia_resumo(o.id);
    if not (r ->> 'precisa')::boolean then
      delete from licitaflow_pav.vigia_estado where org_id = o.id;
      continue;
    end if;
    sit := r ->> 'situacao'; mot := r ->> 'motivo'; est := r ->> 'estado'; nome := r -> 'eleito' ->> 'nome';

    select * into atual from licitaflow_pav.vigia_estado where org_id = o.id;
    if not found then
      insert into licitaflow_pav.vigia_estado (org_id, situacao, motivo, estado, avisado, avisado_motivo, caiu_em)
      values (o.id, sit, mot, est, case when sit = 'nenhum' then null else sit end, null, case when sit = 'nenhum' then now() end);
      continue;
    end if;

    -- Mudou: recomeça a contagem (a desconexão só é confirmada depois de estável).
    if atual.situacao <> sit or atual.motivo is distinct from mot then
      update licitaflow_pav.vigia_estado set situacao = sit, motivo = mot, estado = est, desde = now(),
        caiu_em = case when sit = 'nenhum' then coalesce(caiu_em, now()) else caiu_em end
      where org_id = o.id;
      continue;
    end if;
    if atual.estado is distinct from est then update licitaflow_pav.vigia_estado set estado = est where org_id = o.id; end if;
    if now() - atual.desde < make_interval(mins => cfg.confirmar_min) then continue; end if;

    if sit = 'nenhum' then
      if not no_horario then continue; end if;
      minutos := greatest(0, floor(extract(epoch from now() - coalesce(atual.caiu_em, atual.desde)) / 60))::integer;
      t := licitaflow_pav.texto_desconexao(est, minutos);
      if atual.avisado is distinct from 'nenhum' or atual.avisado_motivo is distinct from mot then
        -- Primeiro aviso desta desconexão (ou o motivo mudou).
        perform licitaflow_pav.avisar_vigia(o.id, t[1], t[2], 'vigia:nenhum:' || gen_random_uuid()::text);
        update licitaflow_pav.vigia_estado set avisado = 'nenhum', avisado_motivo = mot, avisado_em = now(), repeticoes = 0
        where org_id = o.id;
        avisos := avisos + 1;
      elsif cfg.repetir then
        espera := make_interval(mins => case when atual.repeticoes < cfg.max_rapidos then cfg.intervalo_min else cfg.intervalo_lento_min end);
        -- 20 s de folga: o pg_cron roda a cada minuto e o aviso não escorrega para o minuto seguinte.
        if atual.avisado_em is null or now() - atual.avisado_em >= espera - interval '20 seconds' then
          perform licitaflow_pav.avisar_vigia(o.id, t[1], t[2] || t[3], 'vigia:repete:' || gen_random_uuid()::text, true, atual.caiu_em);
          update licitaflow_pav.vigia_estado set avisado_em = now(), repeticoes = repeticoes + 1 where org_id = o.id;
          avisos := avisos + 1;
        end if;
      end if;
      continue;
    end if;

    -- Vigiando de novo.
    if atual.avisado is not distinct from sit then
      update licitaflow_pav.vigia_estado set caiu_em = null where org_id = o.id and caiu_em is not null;
      continue;
    end if;
    if atual.avisado is null then
      update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot, caiu_em = null, repeticoes = 0 where org_id = o.id;
      continue;
    end if;
    if atual.avisado = 'nenhum' then
      titulo := 'Conexão restabelecida';
      texto := 'O Sentinela voltou a monitorar seus pregões no Compras.gov.br pelo ' ||
        case when sit = 'computador' then 'computador ' else 'celular ' end || coalesce(nome, '') || '.';
    elsif sit = 'celular' then
      titulo := 'O celular assumiu o vigia';
      texto := 'O computador não está lendo o Compras.gov.br. O celular ' || coalesce(nome, '') || ' continua acompanhando o chat dos seus pregões.';
    else
      titulo := 'Vigia de volta no computador';
      texto := 'O computador ' || coalesce(nome, '') || ' voltou a ler o Compras.gov.br. O Sentinela segue avisando aqui.';
    end if;
    perform licitaflow_pav.avisar_vigia(o.id, titulo, texto, 'vigia:' || sit || ':' || gen_random_uuid()::text);
    update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot, avisado_em = now(), repeticoes = 0, caiu_em = null
    where org_id = o.id;
    avisos := avisos + 1;
  end loop;
  return avisos;
end $$;
revoke all on function licitaflow_pav.conferir_vigias(integer) from public, anon, authenticated;

-- Master: ler e mudar a configuração dos avisos do vigia.
create or replace function public.admin_vigia_avisos(p_config jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c licitaflow_pav.vigia_avisos_config;
begin
  if not public.is_platform_admin() then raise exception 'Acesso negado'; end if;
  if p_config is not null then
    update licitaflow_pav.vigia_avisos_config set
      repetir = coalesce((p_config ->> 'repetir')::boolean, repetir),
      intervalo_min = coalesce((p_config ->> 'intervalo_min')::integer, intervalo_min),
      confirmar_min = coalesce((p_config ->> 'confirmar_min')::integer, confirmar_min),
      max_rapidos = coalesce((p_config ->> 'max_rapidos')::integer, max_rapidos),
      intervalo_lento_min = coalesce((p_config ->> 'intervalo_lento_min')::integer, intervalo_lento_min),
      hora_inicio = coalesce((p_config ->> 'hora_inicio')::integer, hora_inicio),
      hora_fim = coalesce((p_config ->> 'hora_fim')::integer, hora_fim),
      updated_at = now()
    where id;
  end if;
  select * into c from licitaflow_pav.vigia_avisos_config where id;
  return to_jsonb(c) - 'id';
end $$;
revoke all on function public.admin_vigia_avisos(jsonb) from public, anon;
grant execute on function public.admin_vigia_avisos(jsonb) to authenticated;

commit;
