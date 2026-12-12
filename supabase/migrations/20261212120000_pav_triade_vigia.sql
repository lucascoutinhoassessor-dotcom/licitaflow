-- Tríade do Sentinela: computador, celular Android e LicitaForce.
--
-- Quem lê o chat, o quadro informativo e os itens no Compras.gov.br é um aparelho do cliente com o portal logado:
-- o Pregão ao Vivo no computador ou o app LicitaForce no Android. Os dois podem ler ao mesmo tempo sem aviso
-- repetido (pav_eventos é único por sessão + impressão); o computador tem a preferência e o celular assume quando
-- nenhum computador está lendo.
--
-- 1. pav_computadores.tipo: 'computador' (Pregão ao Vivo) ou 'android' (app do celular). O sinal de vida e o
--    estado (estado->portais_logados) continuam os mesmos; o celular grava na mesma tabela.
-- 2. public.pav_vigia(org): quem está vigiando agora (o eleito), por quê e a lista de aparelhos. O site mostra
--    no Sentinela e o app do celular decide por ela se lê ou descansa.
-- 3. licitaflow_pav.conferir_vigias() (pg_cron, a cada minuto): quando a situação muda e fica assim por 5
--    minutos, avisa o cliente no sino e por push em todos os aparelhos inscritos, inclusive o iPhone com o app
--    na Tela de Início: "ninguém está vigiando", "o celular assumiu", "o computador voltou". O aviso de "ninguém
--    vigiando" espera o horário das 7h às 21h (Brasília) para não acordar ninguém.
-- 4. licitaflow_sentinela.chat_push passa a levar também esses avisos (aviso em vez de evento).

begin;

alter table public.pav_computadores add column if not exists tipo text not null default 'computador';
alter table public.pav_computadores drop constraint if exists pav_computadores_tipo_check;
alter table public.pav_computadores add constraint pav_computadores_tipo_check check (tipo in ('computador', 'android'));

-- Fila de push: um aviso da tríade não tem evento nem processo.
alter table licitaflow_sentinela.chat_push alter column evento_id drop not null;
alter table licitaflow_sentinela.chat_push alter column processo_id drop not null;
alter table licitaflow_sentinela.chat_push add column if not exists aviso text check (aviso is null or length(aviso) between 1 and 120);
alter table licitaflow_sentinela.chat_push drop constraint if exists chat_push_origem_check;
alter table licitaflow_sentinela.chat_push add constraint chat_push_origem_check check (evento_id is not null or aviso is not null);
create unique index if not exists sentinela_chat_push_aviso on licitaflow_sentinela.chat_push (aviso, inscricao_id) where aviso is not null;

create table if not exists licitaflow_pav.vigia_estado (
  org_id     uuid primary key references public.organizations (id) on delete cascade,
  situacao   text not null check (situacao in ('computador', 'celular', 'nenhum')),
  motivo     text check (motivo in ('desligado', 'sem_login')),
  desde      timestamptz not null default now(),
  avisado    text check (avisado in ('computador', 'celular', 'nenhum')),
  avisado_motivo text,
  avisado_em timestamptz
);
alter table licitaflow_pav.vigia_estado enable row level security;

-- Resumo da tríade de uma organização (sem conferir quem pergunta: uso interno).
create or replace function licitaflow_pav.vigia_resumo(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  eleito jsonb; dispositivos jsonb; algum_vivo boolean; precisa boolean; situacao text; motivo text;
begin
  with d as (
    select c.id, c.nome, c.tipo, c.versao, c.sinal_em,
           c.sinal_em > now() - interval '3 minutes' as vivo,
           coalesce(c.estado -> 'portais_logados', '[]'::jsonb) ? 'comprasgov' as logado
    from public.pav_computadores c
    where c.org_id = p_org and c.sinal_em > now() - interval '30 days'
  )
  select
    (select jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'sinal_em', x.sinal_em)
       from d x where x.vivo and x.logado
       order by (x.tipo = 'computador') desc, x.sinal_em desc limit 1),
    coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'versao', x.versao,
                'sinal_em', x.sinal_em, 'vivo', x.vivo, 'logado', x.vivo and x.logado)
              order by x.vivo desc, (x.tipo = 'computador') desc, x.sinal_em desc) from d x), '[]'::jsonb),
    exists (select 1 from d x where x.vivo)
  into eleito, dispositivos, algum_vivo;

  if eleito is not null then
    situacao := case when eleito ->> 'tipo' = 'computador' then 'computador' else 'celular' end;
  else
    situacao := 'nenhum';
    motivo := case when algum_vivo then 'sem_login' else 'desligado' end;
  end if;

  -- Há o que vigiar: pregão do Compras.gov.br acompanhado (processo monitorado com a compra conhecida e sessão
  -- recente ou futura próxima, ou sessão do vigia/sala com atividade recente).
  precisa := exists (
      select 1 from public.processos p join licitaflow_sentinela.editais e on e.controle = p.pncp_controle
      where p.org_id = p_org and p.monitorar and p.arquivado_em is null
        and e.estado ->> 'link_origem' ~ '[?&]compra=\d{17}(&|$)'
        and (p.data_abertura is null or p.data_abertura between now() - interval '45 days' and now() + interval '2 days'))
    or exists (
      select 1 from public.pav_sessoes s
      where s.org_id = p_org and s.portal = 'comprasgov' and s.situacao in ('vigia', 'acompanhando')
        and greatest(s.created_at, coalesce(s.ultimo_evento_em, s.created_at)) > now() - interval '45 days');

  return jsonb_build_object('situacao', situacao, 'motivo', motivo, 'precisa', precisa,
    'eleito', eleito, 'dispositivos', dispositivos, 'conferido_em', now());
end $$;
revoke all on function licitaflow_pav.vigia_resumo(uuid) from public, anon, authenticated;

-- Para o site (Sentinela) e para o app do celular.
create or replace function public.pav_vigia(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_member(p_org) or public.is_platform_admin()) then raise exception 'Acesso negado'; end if;
  return licitaflow_pav.vigia_resumo(p_org);
end $$;
revoke all on function public.pav_vigia(uuid) from public, anon;
grant execute on function public.pav_vigia(uuid) to authenticated;

-- Avisa os membros (sino + push em cada aparelho inscrito) de uma mudança na tríade.
create or replace function licitaflow_pav.avisar_vigia(p_org uuid, p_titulo text, p_texto text, p_chave text)
returns void language plpgsql security definer set search_path = '' as $$
declare link text := '/app/agentes/sentinela';
begin
  insert into public.notificacoes (org_id, user_id, tipo, titulo, mensagem, link)
  select p_org, m.user_id, 'sentinela', p_titulo, p_texto, link
  from public.memberships m left join public.push_agentes_preferencias pref on pref.user_id = m.user_id
  where m.org_id = p_org and coalesce(pref.sentinela, true);

  insert into licitaflow_sentinela.chat_push (aviso, inscricao_id, org_id, payload)
  select p_chave, i.id, p_org,
         jsonb_build_object('titulo', p_titulo, 'texto', left(p_texto, 180), 'url', link, 'tag', 'sentinela-vigia-' || p_org::text)
  from public.memberships m join public.push_inscricoes i on i.user_id = m.user_id
  left join public.push_agentes_preferencias pref on pref.user_id = m.user_id
  where m.org_id = p_org and coalesce(pref.sentinela, true)
  on conflict do nothing;
end $$;
revoke all on function licitaflow_pav.avisar_vigia(uuid, text, text, text) from public, anon, authenticated;

create or replace function licitaflow_pav.conferir_vigias(p_hora integer default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  o record; r jsonb; atual licitaflow_pav.vigia_estado; sit text; mot text; nome text; avisos integer := 0;
  hora integer := coalesce(p_hora, extract(hour from now() at time zone 'America/Sao_Paulo')::integer);
  titulo text; texto text;
begin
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
    sit := r ->> 'situacao'; mot := r ->> 'motivo'; nome := r -> 'eleito' ->> 'nome';

    select * into atual from licitaflow_pav.vigia_estado where org_id = o.id;
    if not found then
      -- Primeira vez: o que já está vigiando fica como ponto de partida, sem aviso; "ninguém" avisa depois.
      insert into licitaflow_pav.vigia_estado (org_id, situacao, motivo, avisado, avisado_motivo)
      values (o.id, sit, mot, case when sit = 'nenhum' then null else sit end, null);
      continue;
    end if;
    if atual.situacao <> sit or atual.motivo is distinct from mot then
      update licitaflow_pav.vigia_estado set situacao = sit, motivo = mot, desde = now() where org_id = o.id;
      continue;
    end if;
    if atual.avisado is not distinct from sit and atual.avisado_motivo is not distinct from mot then continue; end if;
    if now() - atual.desde < interval '5 minutes' then continue; end if;

    if sit = 'computador' and atual.avisado is null then
      update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot where org_id = o.id;
      continue;
    end if;
    if sit = 'nenhum' and (hora < 7 or hora >= 21) then continue; end if;

    if sit = 'nenhum' and mot = 'sem_login' then
      titulo := 'Vigia fora do Compras.gov.br';
      texto := 'Seu computador ou celular está ligado, mas sem login no Compras.gov.br. Entre no portal pelo Pregão ao Vivo ou pelo app LicitaForce para o Sentinela voltar a ler o chat dos seus pregões.';
    elsif sit = 'nenhum' then
      titulo := 'Sentinela sem vigia no Compras.gov.br';
      texto := 'Nenhum computador ou celular está lendo o chat dos seus pregões agora. Abra o Pregão ao Vivo no computador ou o app LicitaForce no celular Android.';
    elsif sit = 'celular' then
      titulo := 'O celular assumiu o vigia';
      texto := 'O computador não está lendo o Compras.gov.br. O celular ' || coalesce(nome, '') || ' continua acompanhando o chat dos seus pregões.';
    else
      titulo := 'Vigia de volta no computador';
      texto := 'O computador ' || coalesce(nome, '') || ' voltou a ler o Compras.gov.br. O Sentinela segue avisando aqui.';
    end if;
    perform licitaflow_pav.avisar_vigia(o.id, titulo, texto, 'vigia:' || sit || ':' || gen_random_uuid()::text);
    update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot, avisado_em = now() where org_id = o.id;
    avisos := avisos + 1;
  end loop;
  return avisos;
end $$;
revoke all on function licitaflow_pav.conferir_vigias(integer) from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-pav-vigias';
    perform cron.schedule('licitaflow-pav-vigias', '* * * * *', 'select licitaflow_pav.conferir_vigias()');
  end if;
end $$;

commit;
