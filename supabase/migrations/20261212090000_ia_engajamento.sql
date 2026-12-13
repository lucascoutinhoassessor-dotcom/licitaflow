-- IA de engajamento (Master → IA de engajamento).
-- Ao longo do dia (manhã, meio do dia, tarde e fim do dia) cada cliente recebe no sino e por push uma mensagem
-- escolhida conforme o uso dele: o que falta configurar, o que tem para hoje (disputas, prazos, oportunidades),
-- o que fez ontem e hoje, quem sumiu do app e dicas de recursos em rodízio. Os modelos ficam com o master;
-- a IA (opcional) reescreve cada mensagem para o cliente, sem inventar fatos, e o master pode revisar antes de sair.
-- Nasce DESLIGADA: nada é enviado até o master ligar a rotina ou apertar "Rodar agora".
-- A rotina antiga (Mensagens da IA: novidades do Radar, disputas, prazos e documentos) continua como está.
BEGIN;

create schema if not exists licitaflow_engajamento;

-- =========================================================
-- 1. Configuração, modelos e regras por cliente (só o master)
-- =========================================================
create table public.engajamento_config (
  id boolean primary key default true check (id),
  ativo boolean not null default false,
  ia_redige boolean not null default true,
  revisao boolean not null default false,
  tom text not null default 'animado' check (tom in ('animado', 'profissional', 'direto')),
  max_dia smallint not null default 2 check (max_dia between 1 and 4),
  dias smallint[] not null default '{1,2,3,4,5}' check (cardinality(dias) between 1 and 7 and 0 <= all(dias) and 6 >= all(dias)),
  -- Horário de cada turno no fuso de Brasília; null = turno desligado.
  manha time default '09:10' check (manha is null or manha between '07:00' and '21:00'),
  almoco time default '12:25' check (almoco is null or almoco between '07:00' and '21:00'),
  tarde time default '15:40' check (tarde is null or tarde between '07:00' and '21:00'),
  fim time default '18:05' check (fim is null or fim between '07:00' and '21:00'),
  descanso_dias smallint not null default 4 check (descanso_dias between 1 and 30),
  reserva boolean not null default false,
  orientacao text check (orientacao is null or length(orientacao) <= 1000),
  updated_at timestamptz not null default now()
);
insert into public.engajamento_config default values;
alter table public.engajamento_config enable row level security;
create policy engajamento_config_master on public.engajamento_config for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant select, update on public.engajamento_config to authenticated;
create trigger engajamento_config_atualizado before update on public.engajamento_config for each row execute function public.set_updated_at();

-- Situações do cliente que fazem um modelo valer (prioridade maior = mais urgente). Espelho em src/lib/engajamento.ts.
create function licitaflow_engajamento.gatilhos() returns table(gatilho text, prioridade integer)
language sql immutable set search_path = '' as $$
  values ('sem_empresa', 100), ('sem_radar', 95), ('ausente', 92), ('disputa_hoje', 90), ('prazo_hoje', 88),
    ('disputa_amanha', 85), ('feito_hoje', 82), ('feito_ontem', 80), ('oportunidades_novas', 78), ('radar_fila', 75),
    ('documentos_vencendo', 72), ('sem_documentos', 65), ('sem_processos', 60), ('sem_push', 55), ('sempre', 10)
$$;

create table public.engajamento_modelos (
  id text primary key default 'm-' || substr(md5(gen_random_uuid()::text), 1, 10) check (id ~ '^[a-z0-9-]{2,40}$'),
  turno text not null default 'qualquer' check (turno in ('manha', 'almoco', 'tarde', 'fim', 'qualquer')),
  gatilho text not null default 'sempre' check (gatilho in ('sem_empresa', 'sem_radar', 'ausente', 'disputa_hoje', 'prazo_hoje',
    'disputa_amanha', 'feito_hoje', 'feito_ontem', 'oportunidades_novas', 'radar_fila', 'documentos_vencendo', 'sem_documentos',
    'sem_processos', 'sem_push', 'sempre')),
  titulo text not null check (length(trim(titulo)) between 3 and 80),
  texto text not null check (length(trim(texto)) between 3 and 400),
  link text not null default '/app' check (link ~ '^/app(/[a-z0-9/_-]*)?$'),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.engajamento_modelos enable row level security;
create policy engajamento_modelos_master on public.engajamento_modelos for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant select, insert, update, delete on public.engajamento_modelos to authenticated;
create trigger engajamento_modelos_atualizado before update on public.engajamento_modelos for each row execute function public.set_updated_at();

insert into public.engajamento_modelos (id, turno, gatilho, titulo, texto, link) values
  -- Primeiros passos
  ('setup-empresa', 'qualquer', 'sem_empresa', 'Cadastre sua empresa e deixe a IA trabalhar',
    '{nome}, com o CNPJ cadastrado o Radar procura editais do seu ramo todos os dias e a Sentinela acompanha seus processos. Leva 1 minuto.', '/app/empresas'),
  ('setup-radar', 'qualquer', 'sem_radar', 'Seu Radar está esperando as palavras-chave',
    'Diga o que {empresa} vende e o Radar passa a trazer as licitações certas todos os dias, direto no seu celular.', '/app/agentes/radar'),
  ('setup-documentos', 'almoco', 'sem_documentos', 'Guarde suas certidões no LicitaForce',
    'Com as certidões em Documentos, o LicitaForce avisa antes de cada uma vencer e você nunca é inabilitado por um papel vencido.', '/app/documentos'),
  ('setup-processos', 'tarde', 'sem_processos', 'Organize suas licitações no Kanban',
    '{nome}, leve ao Kanban os editais em que vai participar: prazos, documentos e disputas ficam num lugar só, com lembretes automáticos.', '/app/processos'),
  ('setup-push', 'almoco', 'sem_push', 'Receba os avisos no celular',
    'Ative as notificações neste aparelho e saiba na hora das disputas, prazos e oportunidades novas, mesmo com o app fechado.', '/app/avisos'),
  -- Manhã
  ('manha-disputa', 'manha', 'disputa_hoje', 'Bom dia! Hoje tem disputa',
    'Bom dia, {nome}! Você tem {disputas_hoje} disputa(s) hoje. Revise a proposta e os documentos antes da sessão.', '/app/processos'),
  ('manha-prazo', 'manha', 'prazo_hoje', 'Prazos de hoje',
    '{nome}, hoje vence(m) {prazos_hoje} prazo(s) dos seus processos. Confira o calendário e não deixe passar.', '/app/prazos'),
  ('manha-novas', 'manha', 'oportunidades_novas', 'Editais novos para {empresa}',
    'Bom dia, {nome}! O Radar encontrou {oportunidades_novas} oportunidade(s) nova(s) nas últimas 24 horas. Separe as melhores antes da concorrência.', '/app/agentes/radar'),
  ('manha-ontem', 'manha', 'feito_ontem', 'Bom ritmo ontem!',
    'Bom dia, {nome}! Ontem você avançou em {feitos_ontem} oportunidade(s) e processo(s) no LicitaForce. Vamos manter o ritmo hoje?', '/app'),
  ('manha-geral', 'manha', 'sempre', 'Bom dia! Vamos licitar hoje?',
    'Bom dia, {nome}! Comece pelo Radar: 5 minutos bastam para separar as licitações do dia que valem a pena para {empresa}.', '/app/agentes/radar'),
  -- Meio do dia
  ('almoco-fila', 'almoco', 'radar_fila', 'Oportunidades esperando sua análise',
    'Há {oportunidades_pendentes} editais no Radar para {empresa} ainda sem avaliação. Leve ao Kanban os bons e descarte o resto.', '/app/agentes/radar'),
  ('almoco-documentos', 'almoco', 'documentos_vencendo', 'Certidões pedindo atenção',
    '{nome}, {documentos_vencendo} documento(s) vence(m) nos próximos 15 dias e {documentos_vencidos} já venceu(ram). Renove para não ser inabilitado.', '/app/documentos'),
  ('almoco-precos', 'almoco', 'sempre', 'Quanto o órgão já pagou?',
    'Antes de montar o preço, veja no Histórico de preços quanto os órgãos pagaram pelo mesmo item. Lance com segurança, sem deixar dinheiro na mesa.', '/app/historico-precos'),
  ('almoco-cotador', 'almoco', 'sempre', 'Cotação pronta em minutos',
    'O Cotador monta a cotação dos itens do edital a partir de compras parecidas. Experimente no próximo processo de {empresa}.', '/app/agentes/cotador'),
  -- Tarde
  ('tarde-amanha', 'tarde', 'disputa_amanha', 'Amanhã tem disputa',
    '{nome}, você tem {disputas_amanha} disputa(s) amanhã. Use a tarde para conferir proposta, planilha e documentos.', '/app/processos'),
  ('tarde-sentinela', 'tarde', 'sempre', 'Deixe a Sentinela vigiar seus processos',
    'A Sentinela acompanha seus processos e avisa na hora quando sai ata, recurso, convocação ou mudança no edital.', '/app/agentes/sentinela'),
  ('tarde-concorrentes', 'tarde', 'sempre', 'Conheça quem disputa com você',
    'Na Análise de empresas você vê onde seus concorrentes ganham, por quanto e para quais órgãos vendem. Use isso a seu favor.', '/app/analise-empresas'),
  ('tarde-mercado', 'tarde', 'sempre', 'Para onde vai o dinheiro público',
    'A Análise de mercado mostra quais órgãos mais compram o que {empresa} vende. Descubra clientes novos para prospectar.', '/app/analise-mercado'),
  ('tarde-juridico', 'tarde', 'sempre', 'Edital com exigência estranha?',
    'Cláusula restritiva ou exigência exagerada? O Jurídico ajuda a montar a impugnação com base em peças reais. Confira antes do prazo.', '/app/juridico/impugnacao'),
  -- Fim do dia
  ('fim-resultado', 'fim', 'feito_hoje', 'Seu dia no LicitaForce',
    'Hoje você avançou em {feitos_hoje} oportunidade(s) e processo(s). Bom trabalho, {nome}! Amanhã o Radar traz mais.', '/app'),
  ('fim-amanha', 'fim', 'sempre', 'Prepare o dia de amanhã',
    '{nome}, antes de encerrar, confira os prazos e as disputas de amanhã. Começar o dia sabendo o que vem pela frente faz diferença.', '/app/prazos'),
  -- Reativação
  ('volta-ausente', 'qualquer', 'ausente', 'Sentimos sua falta',
    '{nome}, faz {dias_sem_abrir} dias que você não abre o LicitaForce. Tem edital novo todos os dias: veja o que o Radar separou para {empresa}.', '/app/agentes/radar');

create table public.engajamento_clientes (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  pausado boolean not null default false,
  max_dia smallint check (max_dia is null or max_dia between 0 and 4),
  orientacao text check (orientacao is null or length(orientacao) <= 600),
  updated_at timestamptz not null default now()
);
alter table public.engajamento_clientes enable row level security;
create policy engajamento_clientes_master on public.engajamento_clientes for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant select, insert, update, delete on public.engajamento_clientes to authenticated;
create trigger engajamento_clientes_atualizado before update on public.engajamento_clientes for each row execute function public.set_updated_at();

-- =========================================================
-- 2. Mensagens do dia (uma por cliente e turno) e turnos já rodados
-- =========================================================
create table public.engajamento_mensagens (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  dia date not null,
  turno text not null check (turno in ('manha', 'almoco', 'tarde', 'fim')),
  modelo_id text,
  gatilho text not null,
  titulo text not null,
  texto text not null,
  link text not null default '/app',
  sinais jsonb not null default '{}',
  -- rascunho: esperando a IA; revisao: esperando o master; enviada; descartada (pelo master ou expirou).
  status text not null default 'rascunho' check (status in ('rascunho', 'revisao', 'enviada', 'descartada')),
  redigida_por_ia boolean not null default false,
  detalhe text,
  created_at timestamptz not null default now(),
  enviada_em timestamptz,
  unique (org_id, dia, turno)
);
create index engajamento_mensagens_pendentes on public.engajamento_mensagens(created_at) where status in ('rascunho', 'revisao');
create index engajamento_mensagens_dia on public.engajamento_mensagens(dia desc);
create index engajamento_mensagens_modelo on public.engajamento_mensagens(org_id, modelo_id, dia desc);
alter table public.engajamento_mensagens enable row level security;
create policy engajamento_mensagens_master on public.engajamento_mensagens for select to authenticated using ((select public.is_platform_admin()));
grant select on public.engajamento_mensagens to authenticated;

create table licitaflow_engajamento.feitos (
  dia date not null,
  turno text not null,
  feito_em timestamptz not null default now(),
  primary key (dia, turno)
);
alter table licitaflow_engajamento.feitos enable row level security;

-- =========================================================
-- 3. Sinais de uso de um cliente, gatilhos e modelo do turno
-- =========================================================
create function licitaflow_engajamento.sinais(p_org uuid, p_agora timestamptz default now())
returns jsonb language sql stable security definer set search_path = '' as $$
  with b as (
    select (p_agora at time zone 'America/Sao_Paulo')::date as hoje
  ), acesso as (
    select greatest(max(ua.ultimo_acesso_em), max(u.last_sign_in_at)) as ultimo
    from public.memberships m join auth.users u on u.id = m.user_id
    left join public.usuario_aparelhos ua on ua.user_id = m.user_id
    where m.org_id = p_org
  ), sug as (
    select s.status, s.created_at, s.encerramento, (s.decidido_em at time zone 'America/Sao_Paulo')::date as decidido
    from public.radar_sugestoes s where s.org_id = p_org and (s.created_at > p_agora - interval '30 days' or s.decidido_em > p_agora - interval '3 days')
  ), proc as (
    select p.etapa, (p.created_at at time zone 'America/Sao_Paulo')::date as criado, (p.data_abertura at time zone 'America/Sao_Paulo')::date as abertura, p.data_abertura
    from public.processos p where p.org_id = p_org
  ), docs as (
    select d.validade from public.documentos d, b where d.org_id = p_org
      and d.categoria in ('certidao', 'habilitacao_juridica', 'qualificacao_tecnica', 'qualificacao_economica', 'declaracao')
      and d.validade between b.hoje - 30 and b.hoje + 15
  )
  select jsonb_build_object(
    'nome', coalesce((select split_part(trim(pr.nome), ' ', 1) from public.memberships m join public.profiles pr on pr.id = m.user_id
      where m.org_id = p_org and m.papel <> 'leitor' and coalesce(trim(pr.nome), '') <> '' order by (m.papel = 'owner') desc, m.created_at limit 1), ''),
    'empresa', coalesce((select coalesce(nullif(e.nome_fantasia, ''), e.razao_social) from public.empresas e where e.org_id = p_org and e.ativa order by e.created_at limit 1),
      (select o.nome from public.organizations o where o.id = p_org), ''),
    'dias_sem_abrir', (select b.hoje - (a.ultimo at time zone 'America/Sao_Paulo')::date from acesso a, b where a.ultimo is not null),
    'tem_empresa', exists (select 1 from public.empresas e where e.org_id = p_org),
    'tem_radar', exists (select 1 from public.empresas e where e.org_id = p_org and e.ativa and cardinality(e.palavras_chave) > 0)
      or exists (select 1 from public.radar_filtros f where f.org_id = p_org and f.ativo and cardinality(f.palavras_chave) > 0),
    'documentos', (select count(*) from public.documentos d where d.org_id = p_org),
    'documentos_vencendo', (select count(*) from docs, b where docs.validade >= b.hoje),
    'documentos_vencidos', (select count(*) from docs, b where docs.validade < b.hoje),
    'processos_ativos', (select count(*) from proc where proc.etapa not in ('homologado', 'concluido', 'perdido', 'desistencia')),
    'oportunidades_novas', (select count(*) from sug where sug.status = 'nova' and sug.created_at > p_agora - interval '1 day' and (sug.encerramento is null or sug.encerramento > p_agora)),
    'oportunidades_pendentes', (select count(*) from sug where sug.status = 'nova' and sug.created_at > p_agora - interval '30 days' and (sug.encerramento is null or sug.encerramento > p_agora)),
    'oportunidades_semana', (select count(*) from sug where sug.created_at > p_agora - interval '7 days'),
    'disputas_hoje', (select count(*) from proc, b where proc.abertura = b.hoje and proc.data_abertura >= p_agora - interval '1 hour'
      and proc.etapa in ('captacao', 'analise', 'proposta', 'disputa', 'habilitacao')),
    'disputas_amanha', (select count(*) from proc, b where proc.abertura = b.hoje + 1 and proc.etapa in ('captacao', 'analise', 'proposta', 'disputa', 'habilitacao')),
    'prazos_hoje', (select count(*) from public.prazos z, b where z.org_id = p_org and not z.concluido and z.data_hora > p_agora
      and (z.data_hora at time zone 'America/Sao_Paulo')::date = b.hoje),
    'aparelhos_push', (select count(*) from public.memberships m join public.push_inscricoes s on s.user_id = m.user_id where m.org_id = p_org),
    -- Avanços no app: oportunidades decididas no Radar (salvas ou descartadas) e processos criados.
    'feitos_hoje', (select count(*) from sug, b where sug.decidido = b.hoje) + (select count(*) from proc, b where proc.criado = b.hoje),
    'feitos_ontem', (select count(*) from sug, b where sug.decidido = b.hoje - 1) + (select count(*) from proc, b where proc.criado = b.hoje - 1)
  )
$$;

create function licitaflow_engajamento.gatilho_ativo(p_gatilho text, s jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case p_gatilho
    when 'sem_empresa' then not coalesce((s->>'tem_empresa')::boolean, false)
    when 'sem_radar' then coalesce((s->>'tem_empresa')::boolean, false) and not coalesce((s->>'tem_radar')::boolean, false)
    when 'ausente' then coalesce((s->>'dias_sem_abrir')::integer, 0) >= 3
    when 'disputa_hoje' then coalesce((s->>'disputas_hoje')::integer, 0) > 0
    when 'prazo_hoje' then coalesce((s->>'prazos_hoje')::integer, 0) > 0
    when 'disputa_amanha' then coalesce((s->>'disputas_amanha')::integer, 0) > 0
    when 'feito_hoje' then coalesce((s->>'feitos_hoje')::integer, 0) > 0
    when 'feito_ontem' then coalesce((s->>'feitos_ontem')::integer, 0) > 0
    when 'oportunidades_novas' then coalesce((s->>'oportunidades_novas')::integer, 0) > 0
    when 'radar_fila' then coalesce((s->>'oportunidades_pendentes')::integer, 0) >= 5
    when 'documentos_vencendo' then coalesce((s->>'documentos_vencendo')::integer, 0) + coalesce((s->>'documentos_vencidos')::integer, 0) > 0
    when 'sem_documentos' then coalesce((s->>'tem_empresa')::boolean, false) and coalesce((s->>'documentos')::integer, 0) = 0
    when 'sem_processos' then coalesce((s->>'tem_empresa')::boolean, false) and coalesce((s->>'processos_ativos')::integer, 0) = 0
    when 'sem_push' then coalesce((s->>'aparelhos_push')::integer, 0) = 0
    when 'sempre' then true
    else false end
$$;

-- Preenche as variáveis. Sem o nome da pessoa, o vocativo sai da frase ("Bom dia, {nome}!" → "Bom dia!").
create function licitaflow_engajamento.preencher(p_texto text, s jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare t text := p_texto; k text; v text;
begin
  if coalesce(s->>'nome', '') = '' then
    t := regexp_replace(t, ',\s*\{nome\}', '', 'g');
    t := regexp_replace(t, '\{nome\}\s*,\s*', '', 'g');
    t := regexp_replace(t, '\{nome\}\s*', '', 'g');
  end if;
  for k, v in select key, value from jsonb_each_text(s) loop
    t := replace(t, '{' || k || '}', coalesce(v, ''));
  end loop;
  t := trim(regexp_replace(t, '[ \t]{2,}', ' ', 'g'));
  return upper(left(t, 1)) || substr(t, 2);
end $$;

-- Número estável de 0 a 1 a partir de um texto (sorteio que não muda no mesmo dia).
create function licitaflow_engajamento.sorteio(p_texto text) returns numeric
language sql immutable set search_path = '' as $$
  select (('x' || substr(md5(p_texto), 1, 8))::bit(32)::bigint % 10000) / 10000.0
$$;

-- Modelo mais urgente que vale para o cliente neste turno: sem repetir modelo dentro do descanso nem a mesma
-- situação duas vezes no dia (menos "sempre"). p_excluir_*: escolhas já feitas na prévia do dia.
create function licitaflow_engajamento.escolher(p_org uuid, s jsonb, p_turno text, p_dia date, p_descanso integer,
  p_excluir_modelos text[] default '{}', p_excluir_gatilhos text[] default '{}')
returns table(id text, gatilho text, prioridade integer, titulo text, texto text, link text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.gatilho, g.prioridade, m.titulo, m.texto, m.link
  from public.engajamento_modelos m join licitaflow_engajamento.gatilhos() g on g.gatilho = m.gatilho
  where m.ativo and m.turno in (p_turno, 'qualquer')
    and licitaflow_engajamento.gatilho_ativo(m.gatilho, s)
    and not (m.id = any(p_excluir_modelos))
    and (m.gatilho = 'sempre' or not (m.gatilho = any(p_excluir_gatilhos)))
    and not exists (select 1 from public.engajamento_mensagens x where x.org_id = p_org and x.modelo_id = m.id
      and x.status <> 'descartada' and x.dia > p_dia - p_descanso)
    and (m.gatilho = 'sempre' or not exists (select 1 from public.engajamento_mensagens x where x.org_id = p_org and x.dia = p_dia
      and x.gatilho = m.gatilho and x.status <> 'descartada'))
  order by g.prioridade desc, licitaflow_engajamento.sorteio(p_org::text || p_dia::text || m.id)
  limit 1
$$;

-- Turnos ligados, na ordem do dia.
create function licitaflow_engajamento.turnos(c public.engajamento_config) returns table(turno text, hora time, ordem integer)
language sql immutable set search_path = '' as $$
  select x.turno, x.hora, x.ordem from (values ('manha', c.manha, 1), ('almoco', c.almoco, 2), ('tarde', c.tarde, 3), ('fim', c.fim, 4)) x(turno, hora, ordem)
  where x.hora is not null order by x.ordem
$$;

-- =========================================================
-- 4. Envio, rodada do turno e agendador
-- =========================================================
-- Sino de cada pessoa da empresa + fila de push (o canal de reserva só se o master ligar).
create function licitaflow_engajamento.enviar(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare m public.engajamento_mensagens; cfg public.engajamento_config; canal text;
begin
  select * into m from public.engajamento_mensagens where id = p_id and status in ('rascunho', 'revisao') for update;
  if not found then return false; end if;
  if m.dia < (now() at time zone 'America/Sao_Paulo')::date then
    update public.engajamento_mensagens set status = 'descartada', detalhe = 'expirou sem envio' where id = p_id;
    return false;
  end if;
  select * into cfg from public.engajamento_config where id;
  select canal_reserva into canal from public.notificacoes_config where id;
  with membros as (
    select mb.user_id, exists (select 1 from public.push_inscricoes s where s.user_id = mb.user_id) as tem_push
    from public.memberships mb
    left join public.push_agentes_preferencias pr on pr.user_id = mb.user_id
    where mb.org_id = m.org_id and mb.papel <> 'leitor' and coalesce(pr.lembretes, true)
  ), sino as (
    insert into public.notificacoes(org_id, user_id, tipo, titulo, mensagem, link)
    select m.org_id, mb.user_id, 'engajamento', left(m.titulo, 120), left(m.texto, 1000), m.link from membros mb
    returning user_id
  )
  insert into public.notificacoes_envios(user_id, org_id, origem, chaves, refs, titulo, texto, link, canal)
  select mb.user_id, m.org_id, 'ia', array['engajamento'], array['eng:' || m.id], left(m.titulo, 120), left(m.texto, 1000), m.link,
    case when mb.tem_push then 'push' else coalesce(canal, 'email') end
  from membros mb where mb.tem_push or coalesce(cfg.reserva, false);
  update public.engajamento_mensagens set status = 'enviada', enviada_em = now() where id = p_id;
  return true;
end $$;

-- Depois da IA (ou sem ela): vai para a revisão do master ou sai já.
create function licitaflow_engajamento.avancar(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare rev boolean;
begin
  select revisao into rev from public.engajamento_config where id;
  if coalesce(rev, false) then
    update public.engajamento_mensagens set status = 'revisao' where id = p_id and status = 'rascunho';
    return found;
  end if;
  return licitaflow_engajamento.enviar(p_id);
end $$;

-- Rodada de um turno: para cada cliente, o modelo mais urgente, dentro do limite do dia.
-- Mensagens urgentes (prioridade 70+) saem sempre que couberem; as demais se espalham pelos turnos do dia
-- (um sorteio estável decide, de modo que o limite seja usado até o fim do dia). p_forcar: botão do master.
create function licitaflow_engajamento.planejar(p_turno text, p_agora timestamptz default now(), p_orgs uuid[] default null, p_forcar boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare cfg public.engajamento_config; hoje date := (p_agora at time zone 'America/Sao_Paulo')::date; restantes integer; o record;
  feitas integer; limite integer; s jsonb; e record; v uuid; total integer := 0;
begin
  select * into cfg from public.engajamento_config where id;
  select count(*) into restantes from licitaflow_engajamento.turnos(cfg) t
    where t.ordem >= coalesce((select t2.ordem from licitaflow_engajamento.turnos(cfg) t2 where t2.turno = p_turno), 0);
  restantes := greatest(restantes, 1);
  for o in
    select org.id, x.max_dia from public.organizations org
    left join public.engajamento_clientes x on x.org_id = org.id
    where not org.suspensa and org.plano <> 'cancelado' and not coalesce(x.pausado, false)
      and (p_orgs is null or org.id = any(p_orgs))
    order by org.id
  loop
    if exists (select 1 from public.engajamento_mensagens m where m.org_id = o.id and m.dia = hoje and m.turno = p_turno) then continue; end if;
    select count(*) into feitas from public.engajamento_mensagens m where m.org_id = o.id and m.dia = hoje and m.status <> 'descartada';
    limite := coalesce(o.max_dia, cfg.max_dia);
    if feitas >= limite then continue; end if;
    s := licitaflow_engajamento.sinais(o.id, p_agora);
    select * into e from licitaflow_engajamento.escolher(o.id, s, p_turno, hoje, cfg.descanso_dias);
    if not found then continue; end if;
    if not p_forcar and e.prioridade < 70 and restantes > limite - feitas
      and licitaflow_engajamento.sorteio(o.id::text || hoje::text || p_turno) >= (limite - feitas)::numeric / restantes then
      continue;
    end if;
    insert into public.engajamento_mensagens(org_id, dia, turno, modelo_id, gatilho, titulo, texto, link, sinais, status, created_at)
    values (o.id, hoje, p_turno, e.id, e.gatilho, left(licitaflow_engajamento.preencher(e.titulo, s), 120),
      left(licitaflow_engajamento.preencher(e.texto, s), 1000), e.link, s, 'rascunho', p_agora)
    returning id into v;
    -- Com a IA, fica como rascunho para a Vercel reescrever (ou segue sozinha em 20 min).
    if not cfg.ia_redige then perform licitaflow_engajamento.avancar(v); end if;
    total := total + 1;
  end loop;
  return total;
end $$;

-- Pede à Vercel que a IA reescreva os rascunhos (mesmo token do agendador de lembretes).
create function licitaflow_engajamento.chamar_ia() returns void
language plpgsql security definer set search_path = '' as $$
declare l licitaflow_lembretes.config;
begin
  if not exists (select 1 from public.engajamento_mensagens where status = 'rascunho') then return; end if;
  select * into l from licitaflow_lembretes.config where id;
  if to_regnamespace('net') is not null and l.token is not null then
    perform net.http_post(url := l.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-coleta', l.token),
      body := '{"acao":"engajamento"}'::jsonb, timeout_milliseconds := 60000);
  end if;
end $$;

-- A cada 5 minutos: roda o turno que chegou (até 2 h depois do horário), solta rascunhos parados e expira os de ontem.
create function licitaflow_engajamento.disparar(p_agora timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare cfg public.engajamento_config; agora_local timestamp := p_agora at time zone 'America/Sao_Paulo'; hoje date := agora_local::date;
  t record; r record; total integer := 0;
begin
  select * into cfg from public.engajamento_config where id;
  update public.engajamento_mensagens set status = 'descartada', detalhe = 'expirou sem envio'
    where status in ('rascunho', 'revisao') and dia < hoje;
  if cfg.ativo and extract(dow from agora_local)::integer = any(cfg.dias) then
    for t in select * from licitaflow_engajamento.turnos(cfg) x where x.hora <= agora_local::time and agora_local::time < x.hora + interval '2 hours' loop
      insert into licitaflow_engajamento.feitos(dia, turno, feito_em) values (hoje, t.turno, p_agora) on conflict do nothing;
      if found then total := total + licitaflow_engajamento.planejar(t.turno, p_agora); end if;
    end loop;
  end if;
  -- A IA não respondeu em 20 minutos: segue o texto pronto.
  for r in select id from public.engajamento_mensagens where status = 'rascunho' and created_at < p_agora - interval '20 minutes' order by created_at limit 200 loop
    perform licitaflow_engajamento.avancar(r.id);
  end loop;
  perform licitaflow_engajamento.chamar_ia();
  return total;
end $$;

revoke all on function licitaflow_engajamento.gatilhos(), licitaflow_engajamento.sinais(uuid, timestamptz),
  licitaflow_engajamento.gatilho_ativo(text, jsonb), licitaflow_engajamento.preencher(text, jsonb), licitaflow_engajamento.sorteio(text),
  licitaflow_engajamento.escolher(uuid, jsonb, text, date, integer, text[], text[]), licitaflow_engajamento.turnos(public.engajamento_config),
  licitaflow_engajamento.enviar(uuid), licitaflow_engajamento.avancar(uuid), licitaflow_engajamento.planejar(text, timestamptz, uuid[], boolean),
  licitaflow_engajamento.chamar_ia(), licitaflow_engajamento.disparar(timestamptz) from public, anon, authenticated;

-- =========================================================
-- 5. Vercel (token do agendador): rascunhos para a IA e publicação
-- =========================================================
create function public.engajamento_rascunhos(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'cliente', o.nome, 'turno', m.turno, 'gatilho', m.gatilho,
      'titulo', m.titulo, 'texto', m.texto, 'link', m.link, 'sinais', m.sinais, 'tom', c.tom,
      'orientacao_geral', c.orientacao, 'orientacao_cliente', x.orientacao) order by m.created_at)
    from (select * from public.engajamento_mensagens where status = 'rascunho' and created_at > now() - interval '20 minutes' order by created_at limit 30) m
    join public.organizations o on o.id = m.org_id
    cross join public.engajamento_config c
    left join public.engajamento_clientes x on x.org_id = m.org_id), '[]');
end $$;

create function public.engajamento_publicar(p_token text, p_id uuid, p_titulo text default null, p_texto text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  if length(trim(coalesce(p_titulo, ''))) >= 3 and length(trim(coalesce(p_texto, ''))) >= 10 then
    update public.engajamento_mensagens set titulo = left(trim(p_titulo), 120), texto = left(trim(p_texto), 1000), redigida_por_ia = true
      where id = p_id and status = 'rascunho';
  end if;
  return licitaflow_engajamento.avancar(p_id);
end $$;
revoke all on function public.engajamento_rascunhos(text), public.engajamento_publicar(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.engajamento_rascunhos(text), public.engajamento_publicar(text, uuid, text, text) to service_role;

-- =========================================================
-- 6. Painel master
-- =========================================================
-- O que a rotina mandaria hoje para um cliente, turno a turno (nada é gravado).
create function public.admin_engajamento_previa(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare cfg public.engajamento_config; s jsonb; hoje date := (now() at time zone 'America/Sao_Paulo')::date; t record; e record;
  usados text[] := '{}'; gat text[] := '{}'; lista jsonb := '[]';
begin
  perform public.exigir_admin();
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Cliente não encontrado.'; end if;
  select * into cfg from public.engajamento_config where id;
  s := licitaflow_engajamento.sinais(p_org, now());
  for t in select * from licitaflow_engajamento.turnos(cfg) loop
    select * into e from licitaflow_engajamento.escolher(p_org, s, t.turno, hoje, cfg.descanso_dias, usados, gat);
    if found then
      usados := usados || e.id; gat := gat || e.gatilho;
      lista := lista || jsonb_build_object('turno', t.turno, 'hora', to_char(t.hora, 'HH24:MI'), 'modelo', e.id, 'gatilho', e.gatilho, 'prioridade', e.prioridade,
        'titulo', licitaflow_engajamento.preencher(e.titulo, s), 'texto', licitaflow_engajamento.preencher(e.texto, s), 'link', e.link);
    else
      lista := lista || jsonb_build_object('turno', t.turno, 'hora', to_char(t.hora, 'HH24:MI'));
    end if;
  end loop;
  return jsonb_build_object('sinais', s, 'turnos', lista,
    'gatilhos', coalesce((select jsonb_agg(g.gatilho order by g.prioridade desc) from licitaflow_engajamento.gatilhos() g
      where licitaflow_engajamento.gatilho_ativo(g.gatilho, s)), '[]'),
    'limite', coalesce((select x.max_dia from public.engajamento_clientes x where x.org_id = p_org), cfg.max_dia),
    'pausado', coalesce((select x.pausado from public.engajamento_clientes x where x.org_id = p_org), false));
end $$;

-- Botão "Rodar agora": roda um turno já (padrão: o último que passou hoje) para todos ou para os escolhidos,
-- mesmo com a rotina desligada ou fora dos dias. Respeita pausas, limite do dia e descanso dos modelos.
create function public.admin_engajamento_rodar(p_turno text default null, p_orgs uuid[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare cfg public.engajamento_config; v_turno text := p_turno; n integer;
begin
  perform public.exigir_admin();
  if v_turno is not null and v_turno not in ('manha', 'almoco', 'tarde', 'fim') then raise exception 'Turno inválido.'; end if;
  if p_orgs is not null and cardinality(p_orgs) > 200 then raise exception 'Escolha até 200 clientes.'; end if;
  select * into cfg from public.engajamento_config where id;
  if v_turno is null then
    select t.turno into v_turno from licitaflow_engajamento.turnos(cfg) t
      where t.hora <= (now() at time zone 'America/Sao_Paulo')::time order by t.ordem desc limit 1;
    v_turno := coalesce(v_turno, (select t.turno from licitaflow_engajamento.turnos(cfg) t order by t.ordem limit 1), 'manha');
  end if;
  n := licitaflow_engajamento.planejar(v_turno, now(), p_orgs, true);
  perform licitaflow_engajamento.chamar_ia();
  return n;
end $$;

-- Revisão do master: aprovar (com o texto ajustado, se quiser) ou descartar.
create function public.admin_engajamento_revisar(p_id uuid, p_acao text, p_titulo text default null, p_texto text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  if p_acao = 'descartar' then
    update public.engajamento_mensagens set status = 'descartada', detalhe = 'descartada pelo master' where id = p_id and status in ('rascunho', 'revisao');
    return found;
  end if;
  if p_acao <> 'aprovar' then raise exception 'Ação inválida.'; end if;
  if p_titulo is not null or p_texto is not null then
    if length(trim(coalesce(p_titulo, ''))) < 3 or length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Mensagem sem título ou texto.'; end if;
    update public.engajamento_mensagens set titulo = left(trim(p_titulo), 120), texto = left(trim(p_texto), 1000)
      where id = p_id and status in ('rascunho', 'revisao');
  end if;
  return licitaflow_engajamento.enviar(p_id);
end $$;

-- Resumo para a aba: mensagens de hoje, fila de revisão, números dos últimos dias e de cada cliente.
create function public.admin_engajamento_painel(p_dias integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; desde date;
begin
  perform public.exigir_admin();
  desde := hoje - greatest(1, least(coalesce(p_dias, 7), 60)) + 1;
  return (with msgs as (
    select m.*, o.nome as cliente,
      m.status = 'enviada' and exists (select 1 from public.notificacoes n where n.org_id = m.org_id and n.tipo = 'engajamento' and n.created_at = m.enviada_em
        and (n.lida_em is not null or exists (select 1 from public.notificacao_leituras l where l.notificacao_id = n.id))) as lida
    from public.engajamento_mensagens m join public.organizations o on o.id = m.org_id
    where m.dia >= desde
  )
  select jsonb_build_object(
    'hoje', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'org_id', x.org_id, 'cliente', x.cliente, 'turno', x.turno, 'gatilho', x.gatilho,
        'modelo', x.modelo_id, 'titulo', x.titulo, 'texto', x.texto, 'link', x.link, 'status', x.status, 'ia', x.redigida_por_ia, 'lida', x.lida,
        'detalhe', x.detalhe, 'criada_em', x.created_at, 'enviada_em', x.enviada_em) order by x.created_at desc)
      from (select * from msgs where msgs.dia = hoje or msgs.status = 'revisao' order by created_at desc limit 300) x), '[]'),
    'dias', coalesce((select jsonb_agg(jsonb_build_object('dia', d.dia, 'enviadas', d.enviadas, 'lidas', d.lidas, 'clientes', d.clientes) order by d.dia)
      from (select msgs.dia, count(*) filter (where status = 'enviada') as enviadas, count(*) filter (where lida) as lidas,
        count(distinct org_id) filter (where status = 'enviada') as clientes from msgs group by msgs.dia) d), '[]'),
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('org_id', c.org_id, 'enviadas', c.enviadas, 'lidas', c.lidas, 'ultima', c.ultima))
      from (select org_id, count(*) filter (where status = 'enviada') as enviadas, count(*) filter (where lida) as lidas, max(enviada_em) as ultima
        from msgs group by org_id) c), '[]'),
    'turnos_hoje', coalesce((select jsonb_agg(jsonb_build_object('turno', f.turno, 'feito_em', f.feito_em)) from licitaflow_engajamento.feitos f where f.dia = hoje), '[]'))
  );
end $$;

revoke all on function public.admin_engajamento_previa(uuid), public.admin_engajamento_rodar(text, uuid[]),
  public.admin_engajamento_revisar(uuid, text, text, text), public.admin_engajamento_painel(integer) from public, anon;
grant execute on function public.admin_engajamento_previa(uuid), public.admin_engajamento_rodar(text, uuid[]),
  public.admin_engajamento_revisar(uuid, text, text, text), public.admin_engajamento_painel(integer) to authenticated;

-- =========================================================
-- 7. Agendador: a cada 5 minutos, com teto de 30 s e trava própria
-- =========================================================
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-engajamento';
    perform cron.schedule('licitaflow-engajamento', '*/5 * * * *',
      $c$set statement_timeout = '30s'; set lock_timeout = '5s'; select licitaflow_engajamento.disparar() from (select pg_try_advisory_xact_lock(73481062) livre) t where t.livre$c$);
  end if;
end $$;

COMMIT;
