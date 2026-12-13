-- Plano de hoje (IA de engajamento, parte 2): metas do dia montadas pelo LicitaForce, metas da Mentoria e metas
-- que o próprio cliente define, com pontos, níveis e sequência de dias. Tudo medido no banco pelo que a empresa
-- fez no app (Radar, Kanban, Documentos, Prazos). As mensagens da IA de engajamento passam a citar o plano.
--
-- Pontos: meta do dia cumprida = 10; plano do dia completo = +20; meta própria batida = 15 (do dia) ou 30
-- (da semana / do mês); meta da Mentoria batida = 30. Pontos nunca são retirados.
-- Sequência: dias seguidos com pelo menos uma meta cumprida; sábado e domingo sem meta não quebram a sequência.
-- Espelho dos níveis e indicadores em src/lib/planoHoje.ts (o teste confere).

create schema if not exists licitaflow_plano;
revoke all on schema licitaflow_plano from public, anon, authenticated;

alter table public.engajamento_config add column if not exists plano_ativo boolean not null default true;

-- =========================================================
-- 1. Tabelas
-- =========================================================
-- Metas do dia, congeladas de manhã (o alvo não muda enquanto a empresa trabalha). Uma linha por empresa e dia.
create table public.plano_dias (
  org_id uuid not null references public.organizations(id) on delete cascade,
  dia date not null,
  metas jsonb not null default '[]',
  feitas smallint not null default 0,
  total smallint not null default 0,
  pontos integer not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (org_id, dia)
);
create index plano_dias_dia on public.plano_dias(dia);
alter table public.plano_dias enable row level security;
create policy plano_dias_ver on public.plano_dias for select to authenticated
  using (public.is_member(org_id) or (select public.is_platform_admin()));
grant select on public.plano_dias to authenticated;

-- Metas que o próprio cliente define.
create table public.plano_metas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  titulo text not null check (length(trim(titulo)) between 3 and 80),
  indicador text not null check (indicador in ('oportunidades', 'processos', 'avancos', 'propostas', 'vitorias', 'documentos', 'prazos')),
  alvo integer not null check (alvo between 1 and 1000),
  periodo text not null check (periodo in ('dia', 'semana', 'mes')),
  ativo boolean not null default true,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index plano_metas_org on public.plano_metas(org_id) where ativo;
alter table public.plano_metas enable row level security;
create policy plano_metas_ver on public.plano_metas for select to authenticated
  using (public.is_member(org_id) or (select public.is_platform_admin()));
grant select on public.plano_metas to authenticated;

-- Metas próprias e da Mentoria batidas (uma vez por período), com os pontos ganhos.
create table public.plano_conquistas (
  org_id uuid not null references public.organizations(id) on delete cascade,
  ref text not null,
  titulo text not null,
  pontos integer not null,
  dia date not null,
  created_at timestamptz not null default now(),
  primary key (org_id, ref)
);
alter table public.plano_conquistas enable row level security;
create policy plano_conquistas_ver on public.plano_conquistas for select to authenticated
  using (public.is_member(org_id) or (select public.is_platform_admin()));
grant select on public.plano_conquistas to authenticated;

create table licitaflow_plano.rodadas (
  dia date not null,
  tipo text not null,
  feito_em timestamptz not null default now(),
  primary key (dia, tipo)
);
alter table licitaflow_plano.rodadas enable row level security;

-- =========================================================
-- 2. Medidas, níveis e sequência
-- =========================================================
-- Quanto a empresa fez num indicador entre p_desde e p_ate.
create function licitaflow_plano.progresso(p_org uuid, p_indicador text, p_desde timestamptz, p_ate timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select (case p_indicador
    when 'oportunidades' then (select count(*) from public.radar_sugestoes s where s.org_id = p_org and s.status in ('adicionada', 'descartada')
      and s.decidido_em >= p_desde and s.decidido_em < p_ate)
    when 'processos' then (select count(*) from public.processos p where p.org_id = p_org and p.created_at >= p_desde and p.created_at < p_ate)
    when 'avancos' then (select count(distinct e.processo_id) from public.processos p join public.processo_eventos e on e.processo_id = p.id
      where p.org_id = p_org and e.tipo = 'etapa' and e.created_at >= p_desde and e.created_at < p_ate and e.dados->>'para' <> 'desistencia')
    when 'propostas' then (select count(distinct e.processo_id) from public.processos p join public.processo_eventos e on e.processo_id = p.id
      where p.org_id = p_org and e.tipo = 'etapa' and e.created_at >= p_desde and e.created_at < p_ate
        and e.dados->>'de' in ('captacao', 'analise', 'proposta') and e.dados->>'para' in ('disputa', 'habilitacao', 'recurso', 'homologado', 'concluido'))
    when 'vitorias' then (select count(distinct e.processo_id) from public.processos p join public.processo_eventos e on e.processo_id = p.id
      where p.org_id = p_org and e.tipo = 'etapa' and e.created_at >= p_desde and e.created_at < p_ate and e.dados->>'para' in ('homologado', 'concluido'))
    when 'documentos' then (select count(*) from public.documentos d where d.org_id = p_org
      and ((d.created_at >= p_desde and d.created_at < p_ate) or (d.updated_at >= p_desde and d.updated_at < p_ate)))
    when 'prazos' then (select count(*) from public.prazos z where z.org_id = p_org and z.concluido and z.concluido_em >= p_desde and z.concluido_em < p_ate)
    else 0 end)::integer
$$;

-- Início de um período no fuso de Brasília ('dia', 'semana' começa na segunda, 'mes').
create function licitaflow_plano.inicio(p_periodo text, p_agora timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc(case p_periodo when 'dia' then 'day' when 'semana' then 'week' else 'month' end, p_agora at time zone 'America/Sao_Paulo'))
    at time zone 'America/Sao_Paulo'
$$;

create function licitaflow_plano.fim(p_periodo text, p_agora timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select ((date_trunc(case p_periodo when 'dia' then 'day' when 'semana' then 'week' else 'month' end, p_agora at time zone 'America/Sao_Paulo'))
    + case p_periodo when 'dia' then interval '1 day' when 'semana' then interval '7 days' else interval '1 month' end) at time zone 'America/Sao_Paulo'
$$;

create function licitaflow_plano.niveis() returns table(nivel integer, nome text, minimo integer)
language sql immutable set search_path = '' as $$
  values (1, 'Iniciante', 0), (2, 'Em ritmo', 100), (3, 'Competidor', 300), (4, 'Estrategista', 700),
    (5, 'Especialista', 1500), (6, 'Referência', 3000), (7, 'Mestre das licitações', 6000)
$$;

create function licitaflow_plano.nivel(p_pontos integer) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('nivel', n.nivel, 'nome', n.nome, 'minimo', n.minimo,
    'proximo', (select x.minimo from licitaflow_plano.niveis() x where x.nivel = n.nivel + 1),
    'proximo_nome', (select x.nome from licitaflow_plano.niveis() x where x.nivel = n.nivel + 1))
  from licitaflow_plano.niveis() n where n.minimo <= greatest(coalesce(p_pontos, 0), 0) order by n.nivel desc limit 1
$$;

create function licitaflow_plano.pontos(p_org uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select (coalesce((select sum(d.pontos) from public.plano_dias d where d.org_id = p_org), 0)
    + coalesce((select sum(c.pontos) from public.plano_conquistas c where c.org_id = p_org), 0))::integer
$$;

-- Dias seguidos com pelo menos uma meta cumprida. Hoje ainda sem meta não quebra (conta até ontem).
create function licitaflow_plano.sequencia(p_org uuid, p_hoje date) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare d date := p_hoje; n integer := 0; f integer; i integer := 0;
begin
  loop
    i := i + 1;
    exit when i > 400;
    select x.feitas into f from public.plano_dias x where x.org_id = p_org and x.dia = d;
    if coalesce(f, 0) > 0 then n := n + 1;
    elsif d = p_hoje or extract(dow from d) in (0, 6) then null;
    else exit;
    end if;
    d := d - 1;
  end loop;
  return n;
end $$;

-- =========================================================
-- 3. Montar o plano do dia e medir o andamento
-- =========================================================
-- Metas automáticas do dia (até 3), pelo que a empresa tem para fazer hoje.
create function licitaflow_plano.metas_automaticas(p_org uuid, p_agora timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := licitaflow_engajamento.sinais_uso(p_org, p_agora); hoje date := (p_agora at time zone 'America/Sao_Paulo')::date;
  m jsonb := '[]'; n integer; tem_empresa boolean := coalesce((s->>'tem_empresa')::boolean, false);
begin
  if not tem_empresa then
    m := m || jsonb_build_object('id', 'empresa', 'titulo', 'Cadastrar a sua empresa', 'indicador', 'empresa', 'alvo', 1, 'link', '/app/empresas');
  elsif not coalesce((s->>'tem_radar')::boolean, false) then
    m := m || jsonb_build_object('id', 'radar', 'titulo', 'Dizer ao Radar o que a empresa vende', 'indicador', 'radar', 'alvo', 1, 'link', '/app/agentes/radar');
  end if;
  select count(*) into n from public.prazos z where z.org_id = p_org and (z.data_hora at time zone 'America/Sao_Paulo')::date = hoje
    and (not z.concluido or z.concluido_em >= licitaflow_plano.inicio('dia', p_agora));
  if n > 0 then
    m := m || jsonb_build_object('id', 'prazos_hoje', 'titulo', case when n = 1 then 'Cumprir o prazo de hoje' else 'Cumprir os ' || n || ' prazos de hoje' end,
      'indicador', 'prazos_hoje', 'alvo', n, 'link', '/app/prazos');
  end if;
  n := least(coalesce((s->>'oportunidades_pendentes')::integer, 0), 5);
  if n > 0 then
    m := m || jsonb_build_object('id', 'oportunidades', 'titulo', case when n = 1 then 'Decidir a oportunidade do Radar' else 'Decidir ' || n || ' oportunidades do Radar' end,
      'indicador', 'oportunidades', 'alvo', n, 'link', '/app/agentes/radar');
  end if;
  if coalesce((s->>'documentos_vencendo')::integer, 0) + coalesce((s->>'documentos_vencidos')::integer, 0) > 0 then
    m := m || jsonb_build_object('id', 'documentos', 'titulo', 'Renovar um documento que está vencendo', 'indicador', 'documentos', 'alvo', 1, 'link', '/app/documentos');
  end if;
  if jsonb_array_length(m) < 3 and coalesce((s->>'processos_ativos')::integer, 0) > 0 then
    m := m || jsonb_build_object('id', 'avancos', 'titulo', 'Avançar um processo no Kanban', 'indicador', 'avancos', 'alvo', 1, 'link', '/app/processos');
  end if;
  if jsonb_array_length(m) < 2 and tem_empresa then
    m := m || jsonb_build_object('id', 'processos', 'titulo', 'Colocar um edital novo nos processos', 'indicador', 'processos', 'alvo', 1, 'link', '/app/oportunidades');
  end if;
  return (select coalesce(jsonb_agg(x.v order by x.i), '[]') from jsonb_array_elements(m) with ordinality x(v, i) where x.i <= 3);
end $$;

create function licitaflow_plano.montar(p_org uuid, p_agora timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.plano_dias(org_id, dia, metas, total)
  select p_org, (p_agora at time zone 'America/Sao_Paulo')::date, a.m, jsonb_array_length(a.m)
  from (select licitaflow_plano.metas_automaticas(p_org, p_agora) m) a
  on conflict do nothing;
end $$;

-- Andamento de uma meta do dia.
create function licitaflow_plano.feito(p_org uuid, m jsonb, p_desde timestamptz, p_ate timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select least((m->>'alvo')::integer, case m->>'indicador'
    when 'empresa' then (select count(*) from (select 1 from public.empresas e where e.org_id = p_org limit 1) x)::integer
    when 'radar' then (case when exists (select 1 from public.empresas e where e.org_id = p_org and e.ativa and cardinality(e.palavras_chave) > 0)
      or exists (select 1 from public.radar_filtros f where f.org_id = p_org and f.ativo and cardinality(f.palavras_chave) > 0) then 1 else 0 end)
    when 'prazos_hoje' then (select count(*) from public.prazos z where z.org_id = p_org and z.concluido
      and z.data_hora >= p_desde and z.data_hora < p_ate and z.concluido_em >= p_desde)::integer
    else licitaflow_plano.progresso(p_org, m->>'indicador', p_desde, p_ate) end)
$$;

-- Situação do dia (sem gravar): metas do dia, metas próprias e da Mentoria, com o andamento de cada uma.
create function licitaflow_plano.situacao(p_org uuid, p_agora timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare hoje date := (p_agora at time zone 'America/Sao_Paulo')::date; ini timestamptz := licitaflow_plano.inicio('dia', p_agora);
  ate timestamptz := licitaflow_plano.fim('dia', p_agora); d public.plano_dias; metas jsonb; minhas jsonb; mentoria jsonb;
  feitas integer; total integer; pontos_dia integer;
begin
  select * into d from public.plano_dias x where x.org_id = p_org and x.dia = hoje;
  select coalesce(jsonb_agg(m || jsonb_build_object('feito', f.v, 'feita', f.v >= (m->>'alvo')::integer) order by i), '[]') into metas
    from jsonb_array_elements(coalesce(d.metas, '[]')) with ordinality e(m, i)
    -- Meta já cumprida fica cumprida (mesmo que depois o documento seja apagado, por exemplo).
    cross join lateral (select case when m ? 'feita_em' then (m->>'alvo')::integer else licitaflow_plano.feito(p_org, m, ini, ate) end v) f;
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'titulo', g.titulo, 'indicador', g.indicador, 'alvo', g.alvo, 'periodo', g.periodo,
      'feito', least(f.v, g.alvo), 'batida', f.v >= g.alvo, 'pontos', case g.periodo when 'dia' then 15 else 30 end,
      'ref', 'meta:' || g.id || ':' || (licitaflow_plano.inicio(g.periodo, p_agora) at time zone 'America/Sao_Paulo')::date) order by g.created_at), '[]') into minhas
    from public.plano_metas g
    cross join lateral (select licitaflow_plano.progresso(p_org, g.indicador, licitaflow_plano.inicio(g.periodo, p_agora), licitaflow_plano.fim(g.periodo, p_agora)) v) f
    where g.org_id = p_org and g.ativo;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'titulo', m.titulo, 'indicador', m.indicador, 'alvo', m.alvo, 'periodo', m.periodo,
      'feito', least(f.v, m.alvo), 'batida', f.v >= m.alvo, 'pontos', 30,
      'ref', 'mentoria:' || m.id || ':' || (licitaflow_mentoria.inicio_periodo(m.periodo, p_agora) at time zone 'America/Sao_Paulo')::date) order by m.created_at), '[]') into mentoria
    from public.mentoria_metas m join public.mentoria_membros mb on mb.grupo_id = m.grupo_id and mb.org_id = p_org
    join public.mentoria_grupos g on g.id = m.grupo_id and g.ativo
    cross join lateral (select licitaflow_mentoria.progresso(p_org, m.grupo_id, m.indicador, greatest(licitaflow_mentoria.inicio_periodo(m.periodo, p_agora), mb.entrou_em)) v) f
    where m.ativo;
  -- O plano de hoje = metas automáticas + metas próprias do dia.
  feitas := (select count(*) from jsonb_array_elements(metas) x where (x->>'feita')::boolean)
    + (select count(*) from jsonb_array_elements(minhas) x where x->>'periodo' = 'dia' and (x->>'batida')::boolean);
  total := jsonb_array_length(metas) + (select count(*) from jsonb_array_elements(minhas) x where x->>'periodo' = 'dia');
  pontos_dia := 10 * (select count(*) from jsonb_array_elements(metas) x where (x->>'feita')::boolean)::integer
    + case when total > 0 and feitas = total then 20 else 0 end;
  return jsonb_build_object('dia', hoje, 'montado', d.org_id is not null, 'metas', metas, 'minhas', minhas, 'mentoria', mentoria,
    'feitas', feitas, 'total', total, 'pontos_dia', pontos_dia);
end $$;

-- Mede e grava: pontos do dia (nunca diminuem), quantas metas foram cumpridas e as conquistas novas.
create function licitaflow_plano.avaliar(p_org uuid, p_agora timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; hoje date := (p_agora at time zone 'America/Sao_Paulo')::date; x jsonb;
begin
  s := licitaflow_plano.situacao(p_org, p_agora);
  if (s->>'montado')::boolean then
    update public.plano_dias set metas = (select coalesce(jsonb_agg(case when (v->>'feita')::boolean
          then (v - 'feito' - 'feita') || jsonb_build_object('feita_em', coalesce(v->>'feita_em', p_agora::text)) else v - 'feito' - 'feita' end order by i), '[]')
        from jsonb_array_elements(s->'metas') with ordinality e(v, i)),
      feitas = greatest(feitas, (s->>'feitas')::integer), total = (s->>'total')::integer,
      pontos = greatest(pontos, (s->>'pontos_dia')::integer), atualizado_em = p_agora
    where org_id = p_org and dia = hoje;
  end if;
  for x in select v from jsonb_array_elements(s->'minhas') v where (v->>'batida')::boolean
    union all select v from jsonb_array_elements(s->'mentoria') v where (v->>'batida')::boolean loop
    insert into public.plano_conquistas(org_id, ref, titulo, pontos, dia, created_at)
    values (p_org, x->>'ref', left(x->>'titulo', 120), (x->>'pontos')::integer, hoje, p_agora) on conflict do nothing;
  end loop;
  return s;
end $$;

-- Sinais do plano para as mensagens da IA de engajamento.
create function licitaflow_plano.sinais(p_org uuid, p_agora timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb; pts integer; hoje date := (p_agora at time zone 'America/Sao_Paulo')::date;
begin
  if not coalesce((select c.plano_ativo from public.engajamento_config c where c.id), true) then
    return jsonb_build_object('plano_total', 0, 'plano_feitas', 0, 'plano_faltam', 0, 'sequencia', 0, 'pontos', 0, 'pontos_hoje', 0, 'nivel', '');
  end if;
  s := licitaflow_plano.situacao(p_org, p_agora);
  pts := licitaflow_plano.pontos(p_org);
  return jsonb_build_object('plano_total', (s->>'total')::integer, 'plano_feitas', (s->>'feitas')::integer,
    'plano_faltam', (s->>'total')::integer - (s->>'feitas')::integer, 'sequencia', licitaflow_plano.sequencia(p_org, hoje),
    'pontos', pts, 'pontos_hoje', (s->>'pontos_dia')::integer, 'nivel', licitaflow_plano.nivel(pts)->>'nome');
end $$;

-- =========================================================
-- 4. As mensagens da IA de engajamento citam o plano
-- =========================================================
-- Os sinais de uso passam a incluir os do plano (as funções que chamam sinais() continuam iguais).
alter function licitaflow_engajamento.sinais(uuid, timestamptz) rename to sinais_uso;
create function licitaflow_engajamento.sinais(p_org uuid, p_agora timestamptz default now()) returns jsonb
language sql stable security definer set search_path = '' as $$
  select licitaflow_engajamento.sinais_uso(p_org, p_agora) || licitaflow_plano.sinais(p_org, p_agora)
$$;

create or replace function licitaflow_engajamento.gatilhos() returns table(gatilho text, prioridade integer)
language sql immutable set search_path = '' as $$
  values ('sem_empresa', 100), ('sem_radar', 95), ('ausente', 92), ('disputa_hoje', 90), ('prazo_hoje', 88),
    ('disputa_amanha', 85), ('sequencia_risco', 84), ('plano_completo', 83), ('feito_hoje', 82), ('feito_ontem', 80),
    ('oportunidades_novas', 78), ('radar_fila', 75), ('documentos_vencendo', 72), ('plano_pendente', 68), ('sem_documentos', 65),
    ('sem_processos', 60), ('sem_push', 55), ('sempre', 10)
$$;

create or replace function licitaflow_engajamento.gatilho_ativo(p_gatilho text, s jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case p_gatilho
    when 'sem_empresa' then not coalesce((s->>'tem_empresa')::boolean, false)
    when 'sem_radar' then coalesce((s->>'tem_empresa')::boolean, false) and not coalesce((s->>'tem_radar')::boolean, false)
    when 'ausente' then coalesce((s->>'dias_sem_abrir')::integer, 0) >= 3
    when 'disputa_hoje' then coalesce((s->>'disputas_hoje')::integer, 0) > 0
    when 'prazo_hoje' then coalesce((s->>'prazos_hoje')::integer, 0) > 0
    when 'disputa_amanha' then coalesce((s->>'disputas_amanha')::integer, 0) > 0
    when 'sequencia_risco' then coalesce((s->>'sequencia')::integer, 0) >= 2 and coalesce((s->>'plano_total')::integer, 0) > 0
      and coalesce((s->>'plano_feitas')::integer, 0) = 0
    when 'plano_completo' then coalesce((s->>'plano_total')::integer, 0) > 0
      and coalesce((s->>'plano_feitas')::integer, 0) >= coalesce((s->>'plano_total')::integer, 0)
    when 'feito_hoje' then coalesce((s->>'feitos_hoje')::integer, 0) > 0
    when 'feito_ontem' then coalesce((s->>'feitos_ontem')::integer, 0) > 0
    when 'oportunidades_novas' then coalesce((s->>'oportunidades_novas')::integer, 0) > 0
    when 'radar_fila' then coalesce((s->>'oportunidades_pendentes')::integer, 0) >= 5
    when 'documentos_vencendo' then coalesce((s->>'documentos_vencendo')::integer, 0) + coalesce((s->>'documentos_vencidos')::integer, 0) > 0
    when 'plano_pendente' then coalesce((s->>'plano_total')::integer, 0) > coalesce((s->>'plano_feitas')::integer, 0)
    when 'sem_documentos' then coalesce((s->>'tem_empresa')::boolean, false) and coalesce((s->>'documentos')::integer, 0) = 0
    when 'sem_processos' then coalesce((s->>'tem_empresa')::boolean, false) and coalesce((s->>'processos_ativos')::integer, 0) = 0
    when 'sem_push' then coalesce((s->>'aparelhos_push')::integer, 0) = 0
    when 'sempre' then true
    else false end
$$;

alter table public.engajamento_modelos drop constraint if exists engajamento_modelos_gatilho_check;
alter table public.engajamento_modelos add constraint engajamento_modelos_gatilho_check check (gatilho in ('sem_empresa', 'sem_radar', 'ausente',
  'disputa_hoje', 'prazo_hoje', 'disputa_amanha', 'sequencia_risco', 'plano_completo', 'feito_hoje', 'feito_ontem', 'oportunidades_novas',
  'radar_fila', 'documentos_vencendo', 'plano_pendente', 'sem_documentos', 'sem_processos', 'sem_push', 'sempre'));

insert into public.engajamento_modelos (id, turno, gatilho, titulo, texto, link) values
  ('almoco-plano', 'almoco', 'plano_pendente', 'Seu plano de hoje está pela metade?',
    '{nome}, você cumpriu {plano_feitas} de {plano_total} metas de hoje. Faltam {plano_faltam}: dá para fechar antes do fim da tarde.', '/app/metas'),
  ('tarde-plano', 'tarde', 'plano_pendente', 'Ainda dá tempo de fechar o plano',
    'Faltam {plano_faltam} meta(s) no seu plano de hoje. Cada uma vale 10 pontos, e o plano completo vale mais 20.', '/app/metas'),
  ('fim-sequencia', 'fim', 'sequencia_risco', 'Não perca a sua sequência',
    '{nome}, são {sequencia} dias seguidos cumprindo metas no LicitaForce. Falta só uma meta hoje para manter a sequência.', '/app/metas'),
  ('fim-plano-completo', 'fim', 'plano_completo', 'Plano de hoje cumprido!',
    'Todas as metas de hoje feitas, {nome}: +{pontos_hoje} pontos. Você está no nível {nivel}, com {pontos} pontos no total.', '/app/metas')
on conflict (id) do nothing;

-- =========================================================
-- 5. Rotina: monta os planos de manhã e fecha o dia à noite
-- =========================================================
create function licitaflow_plano.disparar(p_agora timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare agora_local timestamp := p_agora at time zone 'America/Sao_Paulo'; hoje date := agora_local::date; o record; total integer := 0;
begin
  if not coalesce((select c.plano_ativo from public.engajamento_config c where c.id), true) then return 0; end if;
  -- 6h30: plano do dia de quem usou o app nos últimos 30 dias (sábado e domingo só para quem já tem meta do dia).
  if agora_local::time >= '06:30' then
    insert into licitaflow_plano.rodadas(dia, tipo, feito_em) values (hoje, 'montar', p_agora) on conflict do nothing;
    if found then
      for o in select org.id from public.organizations org
        where not org.suspensa and org.plano <> 'cancelado'
          and exists (select 1 from public.memberships m join auth.users u on u.id = m.user_id
            left join public.usuario_aparelhos ua on ua.user_id = m.user_id
            where m.org_id = org.id and greatest(u.last_sign_in_at, ua.ultimo_acesso_em) > p_agora - interval '30 days')
          and (extract(dow from hoje) between 1 and 5 or exists (select 1 from public.plano_metas g where g.org_id = org.id and g.ativo and g.periodo = 'dia'))
      loop
        perform licitaflow_plano.montar(o.id, p_agora);
        total := total + 1;
      end loop;
    end if;
  end if;
  -- 23h45: fecha o dia de todo mundo que tem plano (pontos de quem cumpriu sem voltar ao app).
  if agora_local::time >= '23:45' then
    insert into licitaflow_plano.rodadas(dia, tipo, feito_em) values (hoje, 'fechar', p_agora) on conflict do nothing;
    if found then
      for o in select d.org_id from public.plano_dias d where d.dia = hoje loop
        perform licitaflow_plano.avaliar(o.org_id, p_agora);
      end loop;
    end if;
  end if;
  delete from licitaflow_plano.rodadas where dia < hoje - 30;
  return total;
end $$;

revoke all on function licitaflow_plano.progresso(uuid, text, timestamptz, timestamptz), licitaflow_plano.inicio(text, timestamptz),
  licitaflow_plano.fim(text, timestamptz), licitaflow_plano.niveis(), licitaflow_plano.nivel(integer), licitaflow_plano.pontos(uuid),
  licitaflow_plano.sequencia(uuid, date), licitaflow_plano.metas_automaticas(uuid, timestamptz), licitaflow_plano.montar(uuid, timestamptz),
  licitaflow_plano.feito(uuid, jsonb, timestamptz, timestamptz), licitaflow_plano.situacao(uuid, timestamptz), licitaflow_plano.avaliar(uuid, timestamptz),
  licitaflow_plano.sinais(uuid, timestamptz), licitaflow_plano.disparar(timestamptz), licitaflow_engajamento.sinais(uuid, timestamptz)
  from public, anon, authenticated;

-- =========================================================
-- 6. Funções do app (cliente) e do master
-- =========================================================
-- Plano de hoje da empresa: monta se ainda não montou, mede, grava os pontos e devolve tudo para a tela.
create function public.plano_hoje(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; pts integer; hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if auth.uid() is null or not public.is_member(p_org) then raise exception 'Organização não autorizada'; end if;
  if not coalesce((select c.plano_ativo from public.engajamento_config c where c.id), true) then return jsonb_build_object('ativo', false); end if;
  perform licitaflow_plano.montar(p_org);
  s := licitaflow_plano.avaliar(p_org);
  pts := licitaflow_plano.pontos(p_org);
  return s || jsonb_build_object('ativo', true, 'pontos', pts, 'nivel', licitaflow_plano.nivel(pts),
    'sequencia', licitaflow_plano.sequencia(p_org, hoje), 'pode_editar', public.can_write(p_org),
    'historico', coalesce((select jsonb_agg(jsonb_build_object('dia', d.dia, 'feitas', d.feitas, 'total', d.total, 'pontos', d.pontos) order by d.dia)
      from public.plano_dias d where d.org_id = p_org and d.dia > hoje - 14), '[]'),
    'conquistas', coalesce((select jsonb_agg(jsonb_build_object('titulo', c.titulo, 'pontos', c.pontos, 'dia', c.dia) order by c.created_at desc)
      from (select * from public.plano_conquistas c where c.org_id = p_org order by c.created_at desc limit 10) c), '[]'));
end $$;

create function public.plano_meta_salvar(p_org uuid, p_titulo text, p_indicador text, p_alvo integer, p_periodo text, p_id uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null or not public.can_write(p_org) then raise exception 'Sem permissão para mudar as metas desta empresa'; end if;
  if p_id is null then
    if (select count(*) from public.plano_metas g where g.org_id = p_org and g.ativo) >= 10 then raise exception 'Limite de 10 metas ativas'; end if;
    insert into public.plano_metas(org_id, titulo, indicador, alvo, periodo) values (p_org, trim(p_titulo), p_indicador, p_alvo, p_periodo) returning id into v;
  else
    update public.plano_metas set titulo = trim(p_titulo), indicador = p_indicador, alvo = p_alvo, periodo = p_periodo
      where id = p_id and org_id = p_org and ativo returning id into v;
    if v is null then raise exception 'Meta não encontrada'; end if;
  end if;
  return v;
end $$;

create function public.plano_meta_encerrar(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  select org_id into o from public.plano_metas where id = p_id and ativo;
  if o is null or auth.uid() is null or not public.can_write(o) then raise exception 'Meta não encontrada'; end if;
  update public.plano_metas set ativo = false where id = p_id;
  return true;
end $$;

-- Master: nível, pontos, sequência e o plano de hoje de cada cliente.
create function public.admin_plano_resumo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform public.exigir_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('org_id', x.org_id, 'pontos', x.pts, 'nivel', licitaflow_plano.nivel(x.pts)->>'nome',
      'sequencia', licitaflow_plano.sequencia(x.org_id, hoje), 'hoje_feitas', d.feitas, 'hoje_total', d.total,
      'metas_proprias', (select count(*) from public.plano_metas g where g.org_id = x.org_id and g.ativo)))
    from (select o.org_id, licitaflow_plano.pontos(o.org_id) pts from (select distinct org_id from public.plano_dias where dia > hoje - 60) o) x
    left join public.plano_dias d on d.org_id = x.org_id and d.dia = hoje), '[]');
end $$;

revoke all on function public.plano_hoje(uuid), public.plano_meta_salvar(uuid, text, text, integer, text, uuid), public.plano_meta_encerrar(uuid),
  public.admin_plano_resumo() from public, anon;
grant execute on function public.plano_hoje(uuid), public.plano_meta_salvar(uuid, text, text, integer, text, uuid), public.plano_meta_encerrar(uuid),
  public.admin_plano_resumo() to authenticated;

-- A cada 15 minutos (a rotina só faz algo às 6h30 e às 23h45), com trava própria.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-plano';
    perform cron.schedule('licitaflow-plano', '*/15 * * * *',
      $c$set statement_timeout = '60s'; set lock_timeout = '5s'; select licitaflow_plano.disparar() from (select pg_try_advisory_xact_lock(73481063) livre) t where t.livre$c$);
  end if;
end $$;
