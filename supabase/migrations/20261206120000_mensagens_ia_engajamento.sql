-- Mensagens da IA mais participativas: além das novidades (oportunidades, disputas, prazos, documentos), a rotina
-- manda durante o dia mensagens de engajamento para trazer o cliente de volta ao app, mesmo sem novidade:
--   1. o que falta configurar (empresa, Radar, documentos, Kanban, notificações);
--   2. quem não abre o app há dias ("Faz 5 dias… surgiram 12 oportunidades");
--   3. oportunidades do Radar esperando análise;
--   4. mensagens padrão escritas pelo master (Master → Mensagens da IA), em rodízio por cliente.
-- Até N por cliente por dia (padrão 2, 0 desliga), com pelo menos 3 h entre uma mensagem e outra.
-- Com "IA redige" e a chave da IA na Vercel, cada mensagem vira rascunho e a IA a reescreve para aquele cliente
-- (orientação geral do master + orientação do cliente) antes de sair; sem IA, sai o texto pronto em até 20 min.
-- A rotina passa a ser ligada por padrão, de segunda a sexta às 9h, 12h, 15h e 18h (se os horários ainda eram
-- os de fábrica). Quem desligou "Lembretes" nas preferências continua sem receber (entregar_org).
BEGIN;

-- =========================================================
-- 1. Configuração
-- =========================================================
alter table public.mensagens_ia_config
  add column if not exists engajamento_dia smallint not null default 2 check (engajamento_dia between 0 and 4),
  add column if not exists ia_redige boolean not null default true,
  add column if not exists instrucao text check (instrucao is null or length(instrucao) <= 1000);
update public.mensagens_ia_config set ativo = true,
  horarios = case when horarios = '{9,13,17}' then '{9,12,15,18}'::smallint[] else horarios end
  where id;

alter table public.mensagens_ia_clientes
  add column if not exists engajamento_dia smallint check (engajamento_dia is null or engajamento_dia between 0 and 4),
  add column if not exists instrucao text check (instrucao is null or length(instrucao) <= 1000);

-- Mensagens padrão do master: {empresa} vira o nome da empresa do cliente.
create table public.mensagens_ia_padrao (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (length(trim(titulo)) between 3 and 80),
  texto text not null check (length(trim(texto)) between 3 and 500),
  link text not null default '/app' check (link ~ '^/app(/[a-z0-9/_-]*)?$'),
  ativo boolean not null default true,
  ordem smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.mensagens_ia_padrao enable row level security;
create policy mensagens_ia_padrao_master on public.mensagens_ia_padrao for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant select, insert, update, delete on public.mensagens_ia_padrao to authenticated;
create trigger mensagens_ia_padrao_atualizado before update on public.mensagens_ia_padrao for each row execute function public.set_updated_at();

insert into public.mensagens_ia_padrao (ordem, titulo, texto, link) values
  (1, 'Editais abertos hoje para {empresa}', 'Tem licitação nova aberta no seu ramo. Abra o LicitaForce, filtre pela sua região e separe as que valem a pena antes da concorrência.', '/app/oportunidades'),
  (2, 'Quanto o órgão já pagou?', 'Antes de montar o preço, veja no Histórico de preços quanto os órgãos pagaram pelo mesmo item. Lance com segurança, sem deixar dinheiro na mesa.', '/app/historico-precos'),
  (3, 'Cotação pronta em minutos', 'O Cotador monta a cotação dos itens do edital a partir de compras parecidas. Experimente no próximo processo de {empresa}.', '/app/agentes/cotador'),
  (4, 'Deixe a Sentinela vigiar seus processos', 'A Sentinela acompanha seus processos e avisa na hora quando sai ata, recurso, convocação ou mudança no edital. Ligue nos processos em andamento.', '/app/agentes/sentinela'),
  (5, 'Conheça quem disputa com você', 'Na Análise de empresas você vê onde seus concorrentes ganham, por quanto e para quais órgãos vendem. Use isso a seu favor.', '/app/analise-empresas'),
  (6, 'Para onde vai o dinheiro público', 'A Análise de mercado mostra quais órgãos mais compram o que {empresa} vende. Descubra clientes novos para prospectar.', '/app/analise-mercado'),
  (7, 'Edital com exigência estranha?', 'Cláusula restritiva ou exigência exagerada? O Jurídico ajuda a montar a impugnação com base em peças reais. Confira antes do prazo.', '/app/juridico/impugnacao'),
  (8, 'Seus prazos num lugar só', 'Sessões, propostas, recursos e entregas: tudo no calendário de Prazos, com lembrete antes de cada um. Confira o que vem pela frente.', '/app/prazos'),
  (9, 'Peça para a IA ler o edital', 'Os agentes de IA leem o edital por você e apontam documentos exigidos, prazos e riscos. Economize horas no próximo processo.', '/app/agentes');

-- =========================================================
-- 2. Rascunhos para a IA reescrever (só o servidor lê, pelas funções abaixo)
-- =========================================================
create table public.mensagens_ia_rascunhos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  tipo text not null check (tipo in ('novidade', 'engajamento')),
  titulo text not null,
  texto text not null,
  link text not null default '/app',
  refs text[] not null default '{}',
  contexto jsonb not null default '{}',
  reserva boolean not null default false,
  created_at timestamptz not null default now()
);
create index mensagens_ia_rascunhos_org on public.mensagens_ia_rascunhos(org_id);
create index mensagens_ia_rascunhos_data on public.mensagens_ia_rascunhos(created_at);
alter table public.mensagens_ia_rascunhos enable row level security;
revoke all on public.mensagens_ia_rascunhos from anon, authenticated;

-- =========================================================
-- 3. Mensagem de engajamento de um cliente
-- =========================================================
-- p_usadas: {chave: 'YYYY-MM-DD HH:00'} da última vez que cada mensagem de engajamento saiu para o cliente.
create function licitaflow_lembretes.engajamento_ia(p_org uuid, a jsonb, p_agora timestamptz, p_usadas jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  empresa text := coalesce(nullif(a->>'empresa', ''), 'sua empresa');
  c jsonb := coalesce(a->'configuracao', '{}');
  agora_local timestamp := p_agora at time zone 'America/Sao_Paulo';
  ultimo timestamptz; dias integer; semana integer; pendentes integer; p record;
begin
  select greatest(max(ua.ultimo_acesso_em), max(u.last_sign_in_at)) into ultimo
    from public.memberships m join auth.users u on u.id = m.user_id
    left join public.usuario_aparelhos ua on ua.user_id = m.user_id
    where m.org_id = p_org;
  dias := case when ultimo is null then null else (p_agora::date - ultimo::date) end;
  select count(*) filter (where s.created_at > p_agora - interval '7 days'),
         count(*) filter (where s.status = 'nova' and (s.encerramento is null or s.encerramento > p_agora))
    into semana, pendentes
    from public.radar_sugestoes s where s.org_id = p_org and s.created_at > p_agora - interval '60 days';

  for p in
    select * from (
      select v.ordem, v.chave, v.titulo, v.texto, v.link, v.janela from (values
        (1, not coalesce((c->>'tem_empresa')::boolean, false), 'eng:cfg-empresa', 'Cadastre sua empresa e deixe a IA trabalhar',
          'Com o CNPJ cadastrado, o Radar procura editais do seu ramo todos os dias e a Sentinela acompanha seus processos. Leva 1 minuto.', '/app/empresas', 3),
        (2, coalesce((c->>'tem_empresa')::boolean, false) and not coalesce((c->>'tem_radar')::boolean, false), 'eng:cfg-radar', 'Seu Radar está esperando as palavras-chave',
          format('Diga o que %s vende e o Radar passa a trazer as licitações certas todos os dias, direto no seu celular.', empresa), '/app/agentes/radar', 3),
        (3, coalesce(dias, 0) >= 3, 'eng:volta', format('Faz %s dias que você não abre o LicitaForce', dias),
          case when semana > 0 then format('Nesse tempo surgiram %s %s no Radar para %s. Dê uma olhada antes que encerrem.', semana, case when semana = 1 then 'oportunidade' else 'oportunidades' end, empresa)
            else 'Tem edital novo aberto todos os dias. Abra o LicitaForce e veja o que há para você hoje.' end, '/app/agentes/radar', 3),
        (4, pendentes >= 3, 'eng:radar-fila', format('%s oportunidades esperando sua análise', pendentes),
          format('O Radar separou %s editais para %s que ainda não foram avaliados. Leve ao Kanban os que valem a pena e descarte o resto.', pendentes, empresa), '/app/agentes/radar', 2),
        (5, coalesce((c->>'documentos')::integer, 0) = 0, 'eng:cfg-documentos', 'Guarde suas certidões no LicitaForce',
          'Com as certidões em Documentos, o LicitaForce avisa antes de cada uma vencer e você nunca é inabilitado por papel vencido.', '/app/documentos', 3),
        (6, coalesce((c->>'processos_ativos')::integer, 0) = 0, 'eng:cfg-processos', 'Organize suas licitações no Kanban',
          'Adicione ao Kanban os editais em que vai participar: prazos, documentos e disputas ficam num lugar só, com lembretes automáticos.', '/app/processos', 3),
        (7, not coalesce((c->>'alguem_com_push')::boolean, true), 'eng:cfg-push', 'Ative as notificações no celular',
          'Assim você sabe na hora das disputas, prazos e oportunidades novas, mesmo com o app fechado. É só tocar no sino e em Ativar.', '/app/avisos', 3)
      ) v(ordem, aplica, chave, titulo, texto, link, janela)
      where v.aplica
      union all
      -- Padrão do master: a que saiu há mais tempo para este cliente primeiro (rodízio).
      select 100 + (row_number() over (order by (p_usadas->>('eng:pad:' || m.id)) nulls first, m.ordem, m.created_at))::integer,
        'eng:pad:' || m.id, m.titulo, m.texto, m.link, 2
      from public.mensagens_ia_padrao m where m.ativo
    ) x order by x.ordem
  loop
    -- Cada mensagem descansa alguns dias antes de voltar para o mesmo cliente.
    if p_usadas ? p.chave and (p_usadas->>p.chave)::timestamp > agora_local - make_interval(days => p.janela) then continue; end if;
    return jsonb_build_object('tipo', 'engajamento',
      'titulo', left(replace(p.titulo, '{empresa}', empresa), 120), 'texto', left(replace(p.texto, '{empresa}', empresa), 1000),
      'link', p.link, 'refs', jsonb_build_array(p.chave));
  end loop;
  return null;
end $$;

-- =========================================================
-- 4. Entrega (direta ou pela IA)
-- =========================================================
create function licitaflow_lembretes.entregar_ia(p_org uuid, m jsonb, p_reserva boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare k integer; refs text[] := array(select jsonb_array_elements_text(coalesce(m->'refs', '[]')));
begin
  -- Marca o envio do dia mesmo para quem não tem push (o sino sempre recebe).
  k := licitaflow_lembretes.entregar_org(p_org, m->>'titulo', m->>'texto', coalesce(m->>'link', '/app'), refs, 'auto', p_reserva);
  if k = 0 then
    -- Ninguém com push: guarda um registro para não repetir os mesmos itens no próximo horário.
    insert into public.notificacoes_envios(user_id, org_id, origem, chaves, refs, titulo, texto, link, canal, status, detalhe, enviado_em)
    select m2.user_id, p_org, 'ia', array['auto'], refs, left(m->>'titulo', 120), left(m->>'texto', 1000),
      coalesce(m->>'link', '/app'), 'push', 'sem_contato', 'só no sino: nenhum aparelho com push', null
    from public.memberships m2 where m2.org_id = p_org and m2.papel <> 'leitor' order by m2.created_at limit 1;
  end if;
end $$;

-- Publica um rascunho (com o texto da IA, se veio). Devolve false se já saiu.
create function licitaflow_lembretes.publicar_rascunho_ia(p_id uuid, p_titulo text default null, p_texto text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.mensagens_ia_rascunhos;
begin
  delete from public.mensagens_ia_rascunhos where id = p_id returning * into r;
  if not found then return false; end if;
  perform licitaflow_lembretes.entregar_ia(r.org_id, jsonb_build_object(
    'titulo', case when length(trim(coalesce(p_titulo, ''))) >= 3 then left(trim(p_titulo), 120) else r.titulo end,
    'texto', case when length(trim(coalesce(p_texto, ''))) >= 10 then left(trim(p_texto), 1000) else r.texto end,
    'link', r.link, 'refs', to_jsonb(r.refs)), r.reserva);
  return true;
end $$;

-- =========================================================
-- 5. Rotina (substitui a de 20261127210000): novidades + engajamento
-- =========================================================
create or replace function licitaflow_lembretes.preparar_ia(p_agora timestamptz default now(), p_forcar boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare cfg public.mensagens_ia_config; c licitaflow_lembretes.config; local timestamp := p_agora at time zone 'America/Sao_Paulo';
  h integer := extract(hour from local); dow integer := extract(dow from local); hoje date := local::date;
  inicio_dia timestamptz := (local::date)::timestamp at time zone 'America/Sao_Paulo'; hora timestamptz := date_trunc('hour', p_agora);
  slot text := to_char(date_trunc('hour', local), 'YYYY-MM-DD HH24:00');
  o record; refs_hoje text[]; ja_hoje boolean; a jsonb; m jsonb; total integer := 0;
  eng_hoje integer; ultimo_slot text; usadas jsonb; pela_ia boolean;
begin
  select * into cfg from public.mensagens_ia_config where id;
  if not found or not cfg.ativo or not (dow = any(cfg.dias)) then return 0; end if;
  select * into c from licitaflow_lembretes.config where id for update;
  if not p_forcar and c.ia_hora is not distinct from hora then return 0; end if;
  update licitaflow_lembretes.config set ia_hora = hora where id;
  -- A IA só reescreve quando o banco consegue chamar a Vercel; senão sai o texto pronto na hora.
  pela_ia := cfg.ia_redige and to_regnamespace('net') is not null;
  for o in
    select org.id, coalesce(x.engajamento_dia, cfg.engajamento_dia) as eng_max, x.instrucao
    from public.organizations org
    left join public.mensagens_ia_clientes x on x.org_id = org.id
    where not org.suspensa and org.plano <> 'cancelado' and not coalesce(x.fora, false)
      and h = any(coalesce(x.horarios, cfg.horarios))
    order by org.id
  loop
    -- Itens já mencionados nas últimas 24 h (oportunidades, disputas, prazos, documentos e dica do dia) não se repetem.
    select coalesce(array_agg(distinct r) filter (where r is not null), '{}'), coalesce(bool_or(e.criado >= inicio_dia), false)
      into refs_hoje, ja_hoje
    from (select e.created_at as criado, e.refs from public.notificacoes_envios e
          where e.org_id = o.id and e.origem = 'ia' and e.created_at > least(inicio_dia, p_agora - interval '1 day') and 'auto' = any(e.chaves)
          union all select r.created_at, r.refs from public.mensagens_ia_rascunhos r where r.org_id = o.id) e
    left join lateral unnest(e.refs) r on true;
    a := licitaflow_lembretes.analise_ia(o.id, p_agora, p_agora - interval '1 day', refs_hoje);
    -- Com engajamento ligado, a "dica do dia" antiga dá lugar às mensagens de engajamento.
    m := licitaflow_lembretes.texto_ia(a, cfg, ja_hoje or o.eng_max > 0, hoje);
    if m is not null then
      m := m || jsonb_build_object('tipo', 'novidade');
    elsif o.eng_max > 0 then
      -- Horário de cada mensagem (ref "em:") e mensagens de engajamento ("eng:") dos últimos 30 dias.
      with envios as (
        select e.refs from public.notificacoes_envios e
        where e.org_id = o.id and e.origem = 'ia' and 'auto' = any(e.chaves) and e.created_at > p_agora - interval '30 days'
        union all select r.refs from public.mensagens_ia_rascunhos r where r.org_id = o.id
      ), msgs as (
        select distinct (select min(substr(x, 4)) from unnest(e.refs) x where x like 'em:%') as quando,
          (select min(x) from unnest(e.refs) x where x like 'eng:%') as eng
        from envios e
      )
      select (select count(distinct quando) from msgs where eng is not null and quando like to_char(hoje, 'YYYY-MM-DD') || '%'),
             (select max(quando) from msgs where quando <= slot),
             (select coalesce(jsonb_object_agg(eng, quando), '{}') from (select eng, max(quando) as quando from msgs where eng is not null and quando is not null group by eng) z)
        into eng_hoje, ultimo_slot, usadas;
      -- Até eng_max por dia e pelo menos 3 h depois da última mensagem a este cliente.
      if eng_hoje < o.eng_max and (ultimo_slot is null or ultimo_slot::timestamp <= date_trunc('hour', local) - interval '3 hours') then
        m := licitaflow_lembretes.engajamento_ia(o.id, a, p_agora, usadas);
      end if;
    end if;
    if m is null then continue; end if;
    m := jsonb_set(m, '{refs}', coalesce(m->'refs', '[]') || to_jsonb('em:' || slot));
    if pela_ia then
      insert into public.mensagens_ia_rascunhos(org_id, tipo, titulo, texto, link, refs, contexto, reserva)
      values (o.id, m->>'tipo', left(m->>'titulo', 120), left(m->>'texto', 1000), coalesce(m->>'link', '/app'),
        array(select jsonb_array_elements_text(m->'refs')),
        jsonb_build_object('analise', a, 'orientacao_geral', cfg.instrucao, 'orientacao_cliente', o.instrucao), cfg.reserva);
    else
      perform licitaflow_lembretes.entregar_ia(o.id, m, cfg.reserva);
    end if;
    total := total + 1;
  end loop;
  return total;
end $$;

-- Chama a Vercel para a IA redigir os rascunhos (a chamada sai depois do commit).
create function licitaflow_lembretes.chamar_ia() returns void
language plpgsql security definer set search_path = '' as $$
declare c licitaflow_lembretes.config;
begin
  select * into c from licitaflow_lembretes.config where id;
  if to_regnamespace('net') is not null and exists (select 1 from public.mensagens_ia_rascunhos) then
    execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 60000)'
      using c.url, jsonb_build_object('Content-Type', 'application/json', 'x-coleta', c.token), '{"acao":"mensagens-ia"}'::jsonb;
  end if;
end $$;

-- Agendador: rotina da hora, rascunhos esquecidos e chamada à Vercel para a IA redigir.
create function licitaflow_lembretes.rodar_ia() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  perform licitaflow_lembretes.preparar_ia();
  -- Sem resposta da IA em 20 min (fora do ar ou sem chave): sai o texto pronto.
  for r in select id from public.mensagens_ia_rascunhos where created_at < now() - interval '20 minutes' order by created_at limit 200 loop
    perform licitaflow_lembretes.publicar_rascunho_ia(r.id);
  end loop;
  perform licitaflow_lembretes.chamar_ia();
end $$;

-- "Rodar agora" do master: a rotina e, se houver rascunhos, a IA na hora.
create or replace function public.admin_mensagens_ia_executar() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform public.exigir_admin();
  n := licitaflow_lembretes.preparar_ia(now(), true);
  perform licitaflow_lembretes.chamar_ia();
  return n;
end $$;

revoke execute on function licitaflow_lembretes.engajamento_ia(uuid, jsonb, timestamptz, jsonb), licitaflow_lembretes.entregar_ia(uuid, jsonb, boolean),
  licitaflow_lembretes.publicar_rascunho_ia(uuid, text, text), licitaflow_lembretes.preparar_ia(timestamptz, boolean), licitaflow_lembretes.rodar_ia(),
  licitaflow_lembretes.chamar_ia()
  from public, anon, authenticated;

-- =========================================================
-- 6. Vercel (token do agendador): rascunhos e publicação
-- =========================================================
create function public.mensagens_ia_rascunhos(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'tipo', r.tipo, 'titulo', r.titulo, 'texto', r.texto, 'link', r.link,
      'cliente', o.nome, 'contexto', r.contexto) order by r.created_at)
    from (select * from public.mensagens_ia_rascunhos order by created_at limit 40) r join public.organizations o on o.id = r.org_id), '[]'::jsonb);
end $$;
create function public.mensagens_ia_publicar(p_token text, p_id uuid, p_titulo text default null, p_texto text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  return licitaflow_lembretes.publicar_rascunho_ia(p_id, p_titulo, p_texto);
end $$;
revoke all on function public.mensagens_ia_rascunhos(text), public.mensagens_ia_publicar(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.mensagens_ia_rascunhos(text), public.mensagens_ia_publicar(text, uuid, text, text) to service_role;

-- =========================================================
-- 7. Painel master: prévia mostra também a mensagem de engajamento
-- =========================================================
create or replace function public.admin_mensagens_ia_previa(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cfg public.mensagens_ia_config; a jsonb;
begin
  perform public.exigir_admin();
  select * into cfg from public.mensagens_ia_config where id;
  a := licitaflow_lembretes.analise_ia(p_org, now(), now() - interval '1 day', '{}');
  return jsonb_build_object('analise', a,
    'mensagem', licitaflow_lembretes.texto_ia(a, cfg, cfg.engajamento_dia > 0, (now() at time zone 'America/Sao_Paulo')::date),
    'engajamento', licitaflow_lembretes.engajamento_ia(p_org, a, now(), '{}'::jsonb));
end $$;

-- =========================================================
-- 8. Agendador: a cada 10 min (a rotina roda uma vez por hora; nos outros minutos só publica rascunhos)
-- =========================================================
do $$
declare id bigint;
begin
  if to_regclass('cron.job') is not null then
    select jobid into id from cron.job where jobname = 'licitaflow-mensagens-ia';
    if id is not null then perform cron.unschedule(id); end if;
    perform cron.schedule('licitaflow-mensagens-ia', '7-59/10 * * * *',
      $c$set statement_timeout = '30s'; set lock_timeout = '5s'; select licitaflow_lembretes.rodar_ia() from (select pg_try_advisory_xact_lock(73481060) livre) t where t.livre$c$);
  end if;
end $$;

COMMIT;
