-- Metas da equipe e rotina pessoal (IA de engajamento, parte 3). Estende o que já existe:
--
-- 1. plano_metas ganha trimestre e ano, responsável (o gestor atribui a um colaborador), fonte (automática, manual
--    ou mista), regra de contagem (só o que o responsável fez ou tudo da equipe) e unidade (quantidade ou reais).
--    Valor conquistado (adjudicado) e valor estimado são indicadores separados e nunca se misturam.
-- 2. plano_registros: registro manual identificado como manual. A mesma atividade não conta duas vezes: cada atividade
--    tem uma chave (ex.: processo:<id>) e o registro manual ligado a um processo que o app já contou é ignorado.
-- 3. Rotina pessoal: cada pessoa recebe, no fuso dela, planejamento (8h), acompanhamento (12h) e revisão (17h),
--    planejamento da semana na segunda, resumo na sexta e fechamento no último dia do mês. Só números do banco, só o
--    que falta fazer (nada de lembrar o que já foi feito) e nada sai quando não há o que dizer. Nasce DESLIGADA:
--    o master liga em Master → IA de engajamento; cada pessoa pode desligar ou mudar os horários em Configurações.
-- 4. Quem desliga a rotina pessoal também deixa de receber as mensagens dos turnos da IA de engajamento.
BEGIN;

-- =========================================================
-- 1. Metas: períodos, responsável, fonte, regra e unidade
-- =========================================================
alter table public.plano_metas drop constraint if exists plano_metas_periodo_check;
alter table public.plano_metas drop constraint if exists plano_metas_indicador_check;
alter table public.plano_metas drop constraint if exists plano_metas_alvo_check;
alter table public.plano_metas
  add column if not exists responsavel_id uuid references auth.users(id) on delete set null,
  add column if not exists fonte text not null default 'automatica',
  add column if not exists regra text not null default 'equipe',
  add column if not exists unidade text generated always as (case when indicador in ('valor_ganho', 'valor_disputado') then 'reais' else 'quantidade' end) stored,
  add column if not exists atualizado_por uuid references auth.users(id) on delete set null;
alter table public.plano_metas add constraint plano_metas_periodo_check check (periodo in ('dia', 'semana', 'mes', 'trimestre', 'ano'));
alter table public.plano_metas add constraint plano_metas_indicador_check check (indicador in ('oportunidades', 'processos', 'avancos', 'propostas', 'vitorias', 'documentos', 'prazos', 'valor_ganho', 'valor_disputado', 'livre'));
alter table public.plano_metas add constraint plano_metas_alvo_check check (alvo between 1 and 2000000000 and (indicador in ('valor_ganho', 'valor_disputado') or alvo <= 10000));
alter table public.plano_metas add constraint plano_metas_fonte_check check (fonte in ('automatica', 'manual', 'mista') and (indicador <> 'livre' or fonte = 'manual'));
alter table public.plano_metas add constraint plano_metas_regra_check check (regra in ('equipe', 'responsavel'));
create index if not exists plano_metas_responsavel on public.plano_metas(responsavel_id) where ativo;

-- Registro manual (identificado como manual em todas as telas). processo_id liga o registro a um processo para que
-- ele não seja contado duas vezes (nem com outro registro, nem com o que o app já contou sozinho).
create table public.plano_registros (
  id uuid primary key default gen_random_uuid(),
  meta_id uuid not null references public.plano_metas(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  quantidade numeric(16, 2) not null check (quantidade > 0 and quantidade <= 2000000000),
  dia date not null,
  descricao text not null check (length(trim(descricao)) between 3 and 200),
  processo_id uuid references public.processos(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index plano_registros_processo on public.plano_registros(meta_id, processo_id) where processo_id is not null;
create index plano_registros_meta on public.plano_registros(meta_id, dia);
create index plano_registros_org on public.plano_registros(org_id, created_at desc);
alter table public.plano_registros enable row level security;
create policy plano_registros_ver on public.plano_registros for select to authenticated
  using (public.is_member(org_id) or (select public.is_platform_admin()));
grant select on public.plano_registros to authenticated;

-- Períodos: trimestre e ano (fuso de Brasília, como os demais).
create or replace function licitaflow_plano.inicio(p_periodo text, p_agora timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc(case p_periodo when 'dia' then 'day' when 'semana' then 'week' when 'trimestre' then 'quarter' when 'ano' then 'year' else 'month' end,
    p_agora at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'
$$;

create or replace function licitaflow_plano.fim(p_periodo text, p_agora timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select ((date_trunc(case p_periodo when 'dia' then 'day' when 'semana' then 'week' when 'trimestre' then 'quarter' when 'ano' then 'year' else 'month' end,
    p_agora at time zone 'America/Sao_Paulo'))
    + case p_periodo when 'dia' then interval '1 day' when 'semana' then interval '7 days' when 'trimestre' then interval '3 months'
      when 'ano' then interval '1 year' else interval '1 month' end) at time zone 'America/Sao_Paulo'
$$;

-- Pontos de uma meta própria batida, pelo período. Espelho em src/lib/planoHoje.ts.
create function licitaflow_plano.pontos_meta(p_periodo text) returns integer
language sql immutable set search_path = '' as $$
  select case p_periodo when 'dia' then 15 when 'semana' then 30 when 'mes' then 30 when 'trimestre' then 60 when 'ano' then 120 else 0 end
$$;

-- =========================================================
-- 2. Atividades: cada coisa feita no app, uma vez, com quem fez e quanto vale
-- =========================================================
-- Chave única por atividade (sugestao:, processo:, documento:, prazo:). Quem fez: quem decidiu a oportunidade, quem
-- criou o processo ou o documento, o responsável do prazo; nas etapas do Kanban, o responsável do processo ou, sem
-- ele, quem moveu o cartão. Valor: valor_ganho = adjudicado (ou o proposto, se o adjudicado não foi preenchido);
-- valor_disputado = estimado dos editais em que a proposta foi enviada. O estimado nunca entra no valor ganho.
create function licitaflow_plano.atividades(p_org uuid, p_indicador text, p_desde timestamptz, p_ate timestamptz)
returns table(chave text, valor numeric, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select 'sugestao:' || s.id, 1::numeric, s.decidido_por from public.radar_sugestoes s
    where p_indicador = 'oportunidades' and s.org_id = p_org and s.status in ('adicionada', 'descartada')
      and s.decidido_em >= p_desde and s.decidido_em < p_ate
  union all
  select 'processo:' || p.id, 1::numeric, p.created_by from public.processos p
    where p_indicador = 'processos' and p.org_id = p_org and p.created_at >= p_desde and p.created_at < p_ate
  union all
  select x.chave, x.valor, x.user_id from (
    select distinct on (p.id) 'processo:' || p.id as chave,
      case p_indicador when 'valor_ganho' then coalesce(p.valor_adjudicado, p.valor_proposto, 0)
        when 'valor_disputado' then coalesce(p.valor_estimado, 0) else 1 end::numeric as valor,
      coalesce(p.responsavel_id, e.autor_id) as user_id
    from public.processos p join public.processo_eventos e on e.processo_id = p.id
    where p_indicador in ('avancos', 'propostas', 'vitorias', 'valor_ganho', 'valor_disputado') and p.org_id = p_org
      and e.tipo = 'etapa' and e.created_at >= p_desde and e.created_at < p_ate
      and case when p_indicador = 'avancos' then e.dados->>'para' <> 'desistencia'
        when p_indicador in ('propostas', 'valor_disputado') then e.dados->>'de' in ('captacao', 'analise', 'proposta')
          and e.dados->>'para' in ('disputa', 'habilitacao', 'recurso', 'homologado', 'concluido')
        else e.dados->>'para' in ('homologado', 'concluido') end
    order by p.id, e.created_at) x
  union all
  select 'documento:' || d.id, 1::numeric, d.created_by from public.documentos d
    where p_indicador = 'documentos' and d.org_id = p_org
      and ((d.created_at >= p_desde and d.created_at < p_ate) or (d.updated_at >= p_desde and d.updated_at < p_ate))
  union all
  select 'prazo:' || z.id, 1::numeric, z.responsavel_id from public.prazos z
    where p_indicador = 'prazos' and z.org_id = p_org and z.concluido and z.concluido_em >= p_desde and z.concluido_em < p_ate
$$;

-- O mesmo cálculo de antes (contagem das atividades), agora a partir delas. Valores em reais saem arredondados.
create or replace function licitaflow_plano.progresso(p_org uuid, p_indicador text, p_desde timestamptz, p_ate timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(round(sum(a.valor)), 0)::integer from licitaflow_plano.atividades(p_org, p_indicador, p_desde, p_ate) a
$$;

-- Andamento de uma meta própria: automático (pela regra), manual (fora o que repete o automático) e total.
create function licitaflow_plano.medir(g public.plano_metas, p_agora timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare ini timestamptz := licitaflow_plano.inicio(g.periodo, p_agora); ate timestamptz := licitaflow_plano.fim(g.periodo, p_agora);
  pessoa uuid := case when g.regra = 'responsavel' then g.responsavel_id end; auto numeric; manual numeric; repetidos integer;
begin
  with a as (
    select x.chave, x.valor from licitaflow_plano.atividades(g.org_id, g.indicador, ini, ate) x
    where g.fonte <> 'manual' and (pessoa is null or x.user_id = pessoa)
  ), r as (
    select r.quantidade, r.processo_id is not null and exists (select 1 from a where a.chave = 'processo:' || r.processo_id) as repetido
    from public.plano_registros r
    where r.meta_id = g.id and g.fonte <> 'automatica'
      and r.dia >= (ini at time zone 'America/Sao_Paulo')::date and r.dia < (ate at time zone 'America/Sao_Paulo')::date
  )
  select coalesce((select sum(a.valor) from a), 0), coalesce((select sum(r.quantidade) from r where not r.repetido), 0),
    (select count(*) from r where r.repetido)::integer
  into auto, manual, repetidos;
  return jsonb_build_object('auto', auto, 'manual', manual, 'repetidos', repetidos, 'total', auto + manual);
end $$;

-- =========================================================
-- 3. Situação do dia com as metas da equipe
-- =========================================================
create or replace function licitaflow_plano.situacao(p_org uuid, p_agora timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare hoje date := (p_agora at time zone 'America/Sao_Paulo')::date; ini timestamptz := licitaflow_plano.inicio('dia', p_agora);
  ate timestamptz := licitaflow_plano.fim('dia', p_agora); d public.plano_dias; metas jsonb; minhas jsonb; mentoria jsonb;
  feitas integer; total integer; pontos_dia integer;
begin
  select * into d from public.plano_dias x where x.org_id = p_org and x.dia = hoje;
  select coalesce(jsonb_agg(m || jsonb_build_object('feito', f.v, 'feita', f.v >= (m->>'alvo')::integer) order by i), '[]') into metas
    from jsonb_array_elements(coalesce(d.metas, '[]')) with ordinality e(m, i)
    cross join lateral (select case when m ? 'feita_em' then (m->>'alvo')::integer else licitaflow_plano.feito(p_org, m, ini, ate) end v) f;
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'titulo', g.titulo, 'indicador', g.indicador, 'alvo', g.alvo, 'periodo', g.periodo,
      'feito', least(t.v, g.alvo), 'realizado', t.v, 'auto', (md.f->>'auto')::numeric, 'manual', (md.f->>'manual')::numeric,
      'repetidos', (md.f->>'repetidos')::integer, 'batida', t.v >= g.alvo, 'pontos', licitaflow_plano.pontos_meta(g.periodo),
      'responsavel_id', g.responsavel_id, 'responsavel', nullif(trim(coalesce(pr.nome, pr.email, '')), ''), 'unidade', g.unidade, 'fonte', g.fonte,
      'regra', case when g.responsavel_id is null then 'equipe' else g.regra end, 'criada_por', g.created_by,
      'ref', 'meta:' || g.id || ':' || (licitaflow_plano.inicio(g.periodo, p_agora) at time zone 'America/Sao_Paulo')::date) order by g.created_at), '[]') into minhas
    from public.plano_metas g
    cross join lateral (select licitaflow_plano.medir(g, p_agora) f) md
    cross join lateral (select (md.f->>'total')::numeric v) t
    left join public.profiles pr on pr.id = g.responsavel_id
    where g.org_id = p_org and g.ativo;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'titulo', m.titulo, 'indicador', m.indicador, 'alvo', m.alvo, 'periodo', m.periodo,
      'feito', least(f.v, m.alvo), 'batida', f.v >= m.alvo, 'pontos', 30,
      'ref', 'mentoria:' || m.id || ':' || (licitaflow_mentoria.inicio_periodo(m.periodo, p_agora) at time zone 'America/Sao_Paulo')::date) order by m.created_at), '[]') into mentoria
    from public.mentoria_metas m join public.mentoria_membros mb on mb.grupo_id = m.grupo_id and mb.org_id = p_org
    join public.mentoria_grupos g on g.id = m.grupo_id and g.ativo
    cross join lateral (select licitaflow_mentoria.progresso(p_org, m.grupo_id, m.indicador, greatest(licitaflow_mentoria.inicio_periodo(m.periodo, p_agora), mb.entrou_em)) v) f
    where m.ativo;
  feitas := (select count(*) from jsonb_array_elements(metas) x where (x->>'feita')::boolean)
    + (select count(*) from jsonb_array_elements(minhas) x where x->>'periodo' = 'dia' and (x->>'batida')::boolean);
  total := jsonb_array_length(metas) + (select count(*) from jsonb_array_elements(minhas) x where x->>'periodo' = 'dia');
  pontos_dia := 10 * (select count(*) from jsonb_array_elements(metas) x where (x->>'feita')::boolean)::integer
    + case when total > 0 and feitas = total then 20 else 0 end;
  return jsonb_build_object('dia', hoje, 'montado', d.org_id is not null, 'metas', metas, 'minhas', minhas, 'mentoria', mentoria,
    'feitas', feitas, 'total', total, 'pontos_dia', pontos_dia);
end $$;

-- =========================================================
-- 4. Funções do app: metas da equipe e registros manuais
-- =========================================================
create or replace function public.plano_hoje(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; pts integer; hoje date := (now() at time zone 'America/Sao_Paulo')::date; gestor boolean;
begin
  if auth.uid() is null or not public.is_member(p_org) then raise exception 'Organização não autorizada'; end if;
  if not coalesce((select c.plano_ativo from public.engajamento_config c where c.id), true) then return jsonb_build_object('ativo', false); end if;
  perform licitaflow_plano.montar(p_org);
  s := licitaflow_plano.avaliar(p_org);
  pts := licitaflow_plano.pontos(p_org);
  gestor := public.has_role(p_org, array['owner', 'admin']);
  return s || jsonb_build_object('ativo', true, 'pontos', pts, 'nivel', licitaflow_plano.nivel(pts),
    'sequencia', licitaflow_plano.sequencia(p_org, hoje), 'pode_editar', public.can_write(p_org), 'pode_atribuir', gestor, 'eu', auth.uid(),
    'membros', coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'nome', coalesce(nullif(trim(pr.nome), ''), pr.email, 'Sem nome'), 'papel', m.papel)
      order by (m.user_id = auth.uid()) desc, pr.nome) from public.memberships m left join public.profiles pr on pr.id = m.user_id
      where m.org_id = p_org and m.papel <> 'leitor'), '[]'),
    'registros', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'meta_id', r.meta_id, 'quantidade', r.quantidade, 'dia', r.dia,
        'descricao', r.descricao, 'processo_id', r.processo_id, 'quem', coalesce(nullif(trim(pr.nome), ''), pr.email), 'manual', true,
        'pode_excluir', gestor or r.created_by = auth.uid()) order by r.created_at desc)
      from (select * from public.plano_registros x where x.org_id = p_org and exists (select 1 from public.plano_metas g where g.id = x.meta_id and g.ativo)
        order by x.created_at desc limit 50) r left join public.profiles pr on pr.id = r.user_id), '[]'),
    'historico', coalesce((select jsonb_agg(jsonb_build_object('dia', d.dia, 'feitas', d.feitas, 'total', d.total, 'pontos', d.pontos) order by d.dia)
      from public.plano_dias d where d.org_id = p_org and d.dia > hoje - 14), '[]'),
    'conquistas', coalesce((select jsonb_agg(jsonb_build_object('titulo', c.titulo, 'pontos', c.pontos, 'dia', c.dia) order by c.created_at desc)
      from (select * from public.plano_conquistas c where c.org_id = p_org order by c.created_at desc limit 10) c), '[]'));
end $$;

-- Quem pode mexer numa meta: o gestor (proprietário ou administrador) sempre; os demais só nas da empresa toda e nas
-- que eles mesmos criaram para si. Meta atribuída pelo gestor só o gestor muda.
create function licitaflow_plano.pode_mudar(g public.plano_metas) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and public.can_write(g.org_id) and (public.has_role(g.org_id, array['owner', 'admin'])
    or g.responsavel_id is null or (g.responsavel_id = auth.uid() and g.created_by = auth.uid()))
$$;

drop function if exists public.plano_meta_salvar(uuid, text, text, integer, text, uuid);
create function public.plano_meta_salvar(p_org uuid, p_titulo text, p_indicador text, p_alvo integer, p_periodo text, p_id uuid default null,
  p_responsavel uuid default null, p_fonte text default 'automatica', p_regra text default 'responsavel') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid; atual public.plano_metas; gestor boolean;
  v_fonte text := case when p_indicador = 'livre' then 'manual' else coalesce(p_fonte, 'automatica') end;
  v_regra text := case when p_responsavel is null then 'equipe' else coalesce(p_regra, 'responsavel') end;
begin
  if auth.uid() is null or not public.can_write(p_org) then raise exception 'Sem permissão para mudar as metas desta empresa'; end if;
  gestor := public.has_role(p_org, array['owner', 'admin']);
  if p_responsavel is not null then
    if p_responsavel <> auth.uid() and not gestor then raise exception 'Só o proprietário ou um administrador atribui metas a outras pessoas'; end if;
    if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_responsavel and m.papel <> 'leitor') then
      raise exception 'O responsável precisa fazer parte da equipe desta empresa (e não pode ser leitor)';
    end if;
  end if;
  if p_id is null then
    if (select count(*) from public.plano_metas g where g.org_id = p_org and g.ativo) >= 40 then raise exception 'Limite de 40 metas ativas na empresa'; end if;
    if (select count(*) from public.plano_metas g where g.org_id = p_org and g.ativo and g.responsavel_id is not distinct from p_responsavel) >= 10 then
      raise exception 'Limite de 10 metas ativas por responsável';
    end if;
    insert into public.plano_metas(org_id, titulo, indicador, alvo, periodo, responsavel_id, fonte, regra)
    values (p_org, trim(p_titulo), p_indicador, p_alvo, p_periodo, p_responsavel, v_fonte, v_regra) returning id into v;
  else
    select * into atual from public.plano_metas g where g.id = p_id and g.org_id = p_org and g.ativo;
    if not found then raise exception 'Meta não encontrada'; end if;
    if not licitaflow_plano.pode_mudar(atual) then raise exception 'Esta meta foi definida pelo gestor; só ele pode mudá-la'; end if;
    update public.plano_metas set titulo = trim(p_titulo), indicador = p_indicador, alvo = p_alvo, periodo = p_periodo,
      responsavel_id = p_responsavel, fonte = v_fonte, regra = v_regra, atualizado_por = auth.uid()
      where id = p_id returning id into v;
  end if;
  return v;
end $$;

create or replace function public.plano_meta_encerrar(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare g public.plano_metas;
begin
  select * into g from public.plano_metas where id = p_id and ativo;
  if not found or not licitaflow_plano.pode_mudar(g) then raise exception 'Meta não encontrada ou sem permissão para encerrá-la'; end if;
  update public.plano_metas set ativo = false, atualizado_por = auth.uid() where id = p_id;
  return true;
end $$;

-- Registro manual: só em metas com fonte manual ou mista, dentro do período atual e sem data no futuro.
-- Pode registrar: o responsável, o gestor ou, nas metas da empresa toda, quem pode editar.
create function public.plano_registro_salvar(p_meta uuid, p_quantidade numeric, p_descricao text, p_dia date default null,
  p_processo uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g public.plano_metas; v uuid; hoje date := (now() at time zone 'America/Sao_Paulo')::date; d date := coalesce(p_dia, hoje); gestor boolean;
begin
  select * into g from public.plano_metas where id = p_meta and ativo;
  if not found or auth.uid() is null or not public.can_write(g.org_id) then raise exception 'Meta não encontrada'; end if;
  gestor := public.has_role(g.org_id, array['owner', 'admin']);
  if not (gestor or g.responsavel_id is null or g.responsavel_id = auth.uid()) then raise exception 'Só o responsável ou o gestor registra nesta meta'; end if;
  if g.fonte = 'automatica' then raise exception 'Esta meta é contada sozinha pelo app; mude a fonte para manual ou mista para registrar à mão'; end if;
  if d > hoje or d < (licitaflow_plano.inicio(g.periodo, now()) at time zone 'America/Sao_Paulo')::date then
    raise exception 'A data precisa estar dentro do período atual da meta, até hoje';
  end if;
  if g.unidade = 'quantidade' and p_quantidade <> trunc(p_quantidade) then raise exception 'Informe um número inteiro'; end if;
  if p_processo is not null then
    if not exists (select 1 from public.processos p where p.id = p_processo and p.org_id = g.org_id) then raise exception 'Processo não encontrado'; end if;
    if exists (select 1 from licitaflow_plano.atividades(g.org_id, g.indicador, licitaflow_plano.inicio(g.periodo, now()), licitaflow_plano.fim(g.periodo, now())) a
        where a.chave = 'processo:' || p_processo and g.fonte = 'mista'
          and (g.regra = 'equipe' or g.responsavel_id is null or a.user_id = g.responsavel_id)) then
      raise exception 'Este processo já foi contado automaticamente nesta meta';
    end if;
  end if;
  begin
    insert into public.plano_registros(meta_id, org_id, user_id, quantidade, dia, descricao, processo_id)
    values (g.id, g.org_id, coalesce(g.responsavel_id, auth.uid()), p_quantidade, d, trim(p_descricao), p_processo) returning id into v;
  exception when unique_violation then
    raise exception 'Este processo já foi registrado nesta meta';
  end;
  return v;
end $$;

create function public.plano_registro_excluir(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.plano_registros;
begin
  select * into r from public.plano_registros where id = p_id;
  if not found or auth.uid() is null or not public.can_write(r.org_id)
    or not (r.created_by = auth.uid() or public.has_role(r.org_id, array['owner', 'admin'])) then
    raise exception 'Registro não encontrado ou sem permissão para excluí-lo';
  end if;
  delete from public.plano_registros where id = p_id;
  return true;
end $$;

-- =========================================================
-- 5. Rotina pessoal: preferências e mensagens
-- =========================================================
alter table public.engajamento_config add column if not exists rotina_pessoal boolean not null default false;

-- Sem linha = padrão (ligada, Brasília, 8h, 12h e 17h, semana, sexta e mês). Horário null = momento desligado.
create table public.engajamento_usuarios (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ativo boolean not null default true,
  fuso text not null default 'America/Sao_Paulo' check (fuso ~ '^[A-Za-z_]+(/[A-Za-z_\-]+){0,2}$'),
  planejamento time default '08:00' check (planejamento is null or planejamento between '05:00' and '11:00'),
  acompanhamento time default '12:00' check (acompanhamento is null or acompanhamento between '10:00' and '15:00'),
  revisao time default '17:00' check (revisao is null or revisao between '15:00' and '21:00'),
  semana boolean not null default true,
  sexta boolean not null default true,
  mes boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.engajamento_usuarios enable row level security;
create policy engajamento_usuarios_ver on public.engajamento_usuarios for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_platform_admin()));
grant select on public.engajamento_usuarios to authenticated;
create trigger engajamento_usuarios_atualizado before update on public.engajamento_usuarios for each row execute function public.set_updated_at();

-- Uma linha por pessoa, empresa, dia (no fuso dela) e bloco do dia. 'sem_pendencia' = rodou e não havia o que dizer.
create table public.engajamento_rotina (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  dia date not null,
  bloco text not null check (bloco in ('manha', 'meio', 'fim')),
  momento text not null check (momento in ('planejamento', 'acompanhamento', 'revisao', 'semana', 'sexta', 'mes')),
  status text not null check (status in ('enviada', 'sem_pendencia')),
  titulo text,
  texto text,
  link text,
  dados jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (user_id, org_id, dia, bloco)
);
create index engajamento_rotina_dia on public.engajamento_rotina(dia desc);
alter table public.engajamento_rotina enable row level security;
create policy engajamento_rotina_ver on public.engajamento_rotina for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_platform_admin()));
grant select on public.engajamento_rotina to authenticated;

create function licitaflow_plano.formatar(p_valor numeric, p_unidade text) returns text
language sql immutable set search_path = '' as $$
  select case when p_unidade = 'reais' then 'R$ ' || translate(to_char(round(coalesce(p_valor, 0), 2), 'FM999,999,999,990.00'), ',.', '.,')
    when coalesce(p_valor, 0) = trunc(coalesce(p_valor, 0)) then trunc(coalesce(p_valor, 0))::bigint::text
    else replace(round(p_valor, 2)::text, '.', ',') end
$$;

-- Até p_max itens separados por "; " e "e mais N".
create function licitaflow_plano.lista(p_itens text[], p_max integer default 3) returns text
language sql immutable set search_path = '' as $$
  select array_to_string(p_itens[1:p_max], '; ') || case when cardinality(p_itens) > p_max then ' e mais ' || (cardinality(p_itens) - p_max) else '' end
$$;

-- Texto de um momento da rotina para uma pessoa. Só o que falta fazer e só números do banco; null = nada a dizer.
create function licitaflow_engajamento.rotina_texto(p_user uuid, p_org uuid, p_momento text, p_agora timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := licitaflow_plano.situacao(p_org, p_agora); u jsonb := licitaflow_engajamento.sinais_uso(p_org, p_agora);
  pend text[]; feitas integer; total integer; prazos integer := coalesce((u->>'prazos_hoje')::integer, 0);
  disputas integer := coalesce((u->>'disputas_hoje')::integer, 0); linhas text[]; partes text[] := '{}'; titulo text; link text := '/app/metas';
  ini_sem timestamptz := licitaflow_plano.inicio('semana', p_agora); ini_mes timestamptz := licitaflow_plano.inicio('mes', p_agora);
  n_op integer; n_proc integer; n_av integer; n_vit integer; ganho numeric;
  meses text[] := array['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
begin
  -- Plano de hoje da pessoa: metas automáticas da empresa + metas do dia dela ou da empresa toda.
  with dia as (
    select m->>'titulo' t, (m->>'feita')::boolean f, i from jsonb_array_elements(s->'metas') with ordinality e(m, i)
    union all
    select m->>'titulo', (m->>'batida')::boolean, 100 + i from jsonb_array_elements(s->'minhas') with ordinality e(m, i)
      where m->>'periodo' = 'dia' and (m->>'responsavel_id' is null or m->>'responsavel_id' = p_user::text)
  )
  select coalesce(array_agg(t order by i) filter (where not f), '{}'), count(*) filter (where f), count(*) into pend, feitas, total from dia;

  if p_momento = 'planejamento' or p_momento = 'semana' then
    if p_momento = 'semana' then
      select coalesce(array_agg(format('%s (alvo %s)', m->>'titulo', licitaflow_plano.formatar((m->>'alvo')::numeric, m->>'unidade'))
          || case when (m->>'realizado')::numeric > 0 then format(', já com %s', licitaflow_plano.formatar((m->>'realizado')::numeric, m->>'unidade')) else '' end), '{}')
        into linhas from jsonb_array_elements(s->'minhas') m
        where m->>'periodo' = 'semana' and not (m->>'batida')::boolean and (m->>'responsavel_id' is null or m->>'responsavel_id' = p_user::text);
      if cardinality(linhas) > 0 then partes := partes || ('Metas da semana: ' || licitaflow_plano.lista(linhas) || '.'); end if;
    end if;
    if cardinality(pend) > 0 then
      partes := partes || format('%s para hoje: %s.', case when cardinality(pend) = 1 then '1 meta' else cardinality(pend) || ' metas' end, licitaflow_plano.lista(pend));
    end if;
    if prazos > 0 then partes := partes || case when prazos = 1 then '1 prazo vence hoje.' else prazos || ' prazos vencem hoje.' end; end if;
    if disputas > 0 then partes := partes || case when disputas = 1 then '1 disputa hoje.' else disputas || ' disputas hoje.' end; end if;
    if cardinality(partes) = 0 then return null; end if;
    titulo := case when p_momento = 'semana' then 'Planejamento da semana' else 'Seu plano para hoje' end;

  elsif p_momento = 'acompanhamento' then
    if cardinality(pend) = 0 then return null; end if;
    titulo := 'Como está o seu dia';
    partes := array[format('%s de %s metas de hoje cumpridas. Falta: %s.', feitas, total, licitaflow_plano.lista(pend))];

  elsif p_momento = 'revisao' then
    if cardinality(pend) > 0 then partes := partes || ('Para fechar o dia, falta: ' || licitaflow_plano.lista(pend) || '.'); end if;
    select coalesce(array_agg(format('%s: %s de %s', m->>'titulo', licitaflow_plano.formatar((m->>'realizado')::numeric, m->>'unidade'),
        licitaflow_plano.formatar((m->>'alvo')::numeric, m->>'unidade'))), '{}')
      into linhas from jsonb_array_elements(s->'minhas') m
      where m->>'periodo' = 'semana' and not (m->>'batida')::boolean and (m->>'responsavel_id' is null or m->>'responsavel_id' = p_user::text);
    if cardinality(linhas) > 0 then partes := partes || ('Na semana: ' || licitaflow_plano.lista(linhas) || '.'); end if;
    if cardinality(partes) = 0 then return null; end if;
    titulo := 'Revisão do dia';

  elsif p_momento = 'sexta' then
    select coalesce(array_agg(format('%s: %s de %s%s', m->>'titulo', licitaflow_plano.formatar((m->>'realizado')::numeric, m->>'unidade'),
        licitaflow_plano.formatar((m->>'alvo')::numeric, m->>'unidade'), case when (m->>'batida')::boolean then ' (batida)' else '' end)), '{}')
      into linhas from jsonb_array_elements(s->'minhas') m
      where m->>'periodo' = 'semana' and (m->>'responsavel_id' is null or m->>'responsavel_id' = p_user::text);
    n_op := licitaflow_plano.progresso(p_org, 'oportunidades', ini_sem, p_agora);
    n_proc := licitaflow_plano.progresso(p_org, 'processos', ini_sem, p_agora);
    n_av := licitaflow_plano.progresso(p_org, 'avancos', ini_sem, p_agora);
    if cardinality(linhas) > 0 then partes := partes || ('Metas da semana: ' || licitaflow_plano.lista(linhas, 4) || '.'); end if;
    if n_op + n_proc + n_av > 0 then
      partes := partes || format('Na semana a empresa decidiu %s oportunidade(s) do Radar, colocou %s edital(is) nos processos e avançou %s processo(s) no Kanban.', n_op, n_proc, n_av);
    end if;
    if cardinality(partes) = 0 then return null; end if;
    titulo := 'Resumo da semana';

  elsif p_momento = 'mes' then
    select coalesce(array_agg(format('%s: %s de %s%s', m->>'titulo', licitaflow_plano.formatar((m->>'realizado')::numeric, m->>'unidade'),
        licitaflow_plano.formatar((m->>'alvo')::numeric, m->>'unidade'), case when (m->>'batida')::boolean then ' (batida)' else '' end)
        order by case m->>'periodo' when 'mes' then 1 when 'trimestre' then 2 else 3 end), '{}')
      into linhas from jsonb_array_elements(s->'minhas') m
      where m->>'periodo' in ('mes', 'trimestre', 'ano') and (m->>'responsavel_id' is null or m->>'responsavel_id' = p_user::text);
    n_vit := licitaflow_plano.progresso(p_org, 'vitorias', ini_mes, p_agora);
    select coalesce(sum(a.valor), 0) into ganho from licitaflow_plano.atividades(p_org, 'valor_ganho', ini_mes, p_agora) a;
    if cardinality(linhas) > 0 then partes := partes || ('Metas: ' || licitaflow_plano.lista(linhas, 4) || '.'); end if;
    if n_vit > 0 then
      partes := partes || format('No mês: %s vitória(s), %s em valor adjudicado.', n_vit, licitaflow_plano.formatar(ganho, 'reais'));
    end if;
    if cardinality(partes) = 0 then return null; end if;
    titulo := 'Fechamento de ' || meses[extract(month from p_agora at time zone 'America/Sao_Paulo')::integer];
  else
    return null;
  end if;
  return jsonb_build_object('titulo', left(titulo, 120), 'texto', left(array_to_string(partes, ' '), 1000), 'link', link,
    'dados', jsonb_build_object('pendentes', cardinality(pend), 'feitas', feitas, 'total', total, 'prazos_hoje', prazos, 'disputas_hoje', disputas));
end $$;

-- Momentos que chegaram agora (até 2 h depois do horário), por pessoa e empresa, no fuso de cada uma.
-- Segunda: o planejamento vira o da semana; sexta: a revisão vira o resumo; último dia do mês: fechamento (qualquer dia).
create function licitaflow_engajamento.rotina_pendentes(p_agora timestamptz, p_user uuid default null)
returns table(user_id uuid, org_id uuid, dia date, bloco text, momento text)
language sql stable security definer set search_path = '' as $$
  with cfg as (select c.dias from public.engajamento_config c where c.id),
  pessoas as (
    select m.user_id, m.org_id, p.user_id is not null as tem, coalesce(p.fuso, 'America/Sao_Paulo') fuso,
      case when p.user_id is null then time '08:00' else p.planejamento end h_plan,
      case when p.user_id is null then time '12:00' else p.acompanhamento end h_acomp,
      case when p.user_id is null then time '17:00' else p.revisao end h_rev,
      coalesce(p.semana, true) semana, coalesce(p.sexta, true) sexta, coalesce(p.mes, true) mes
    from public.memberships m
    join public.organizations o on o.id = m.org_id
    join auth.users u on u.id = m.user_id
    left join public.engajamento_usuarios p on p.user_id = m.user_id
    left join public.engajamento_clientes c on c.org_id = m.org_id
    where m.papel <> 'leitor' and not o.suspensa and o.plano <> 'cancelado' and not coalesce(c.pausado, false) and coalesce(p.ativo, true)
      and (p_user is null or m.user_id = p_user)
      and greatest(u.last_sign_in_at, (select max(ua.ultimo_acesso_em) from public.usuario_aparelhos ua where ua.user_id = m.user_id)) > p_agora - interval '30 days'
  ), loc as (
    select pessoas.*, (p_agora at time zone pessoas.fuso) lt from pessoas
  ), cand as (
    select l.user_id, l.org_id, l.lt::date dia, x.bloco, x.momento, x.hora, x.todo_dia, extract(dow from l.lt)::integer dow, l.lt::time agora
    from loc l cross join lateral (values
      ('manha', case when extract(isodow from l.lt) = 1 and l.semana then 'semana' else 'planejamento' end,
        case when extract(isodow from l.lt) = 1 and l.semana then coalesce(l.h_plan, time '08:00') else l.h_plan end, false),
      ('meio', 'acompanhamento', l.h_acomp, false),
      ('fim', case when (l.lt::date + 1) = date_trunc('month', l.lt::date + 1)::date and l.mes then 'mes'
          when extract(isodow from l.lt) = 5 and l.sexta then 'sexta' else 'revisao' end,
        case when ((l.lt::date + 1) = date_trunc('month', l.lt::date + 1)::date and l.mes) or (extract(isodow from l.lt) = 5 and l.sexta)
          then coalesce(l.h_rev, time '17:00') else l.h_rev end,
        (l.lt::date + 1) = date_trunc('month', l.lt::date + 1)::date and l.mes)
    ) x(bloco, momento, hora, todo_dia)
  )
  select c.user_id, c.org_id, c.dia, c.bloco, c.momento from cand c, cfg
  where c.hora is not null and c.agora >= c.hora and c.agora < c.hora + interval '2 hours'
    and (c.todo_dia or c.dow = any(cfg.dias))
    and not exists (select 1 from public.engajamento_rotina r where r.user_id = c.user_id and r.org_id = c.org_id and r.dia = c.dia and r.bloco = c.bloco)
$$;

-- Roda os momentos que chegaram: grava, manda ao sino e à fila de push (reserva só se o master ligou).
create function licitaflow_engajamento.rotina_pessoal(p_agora timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare cfg public.engajamento_config; canal text; c record; v jsonb; rid uuid; total integer := 0;
begin
  select * into cfg from public.engajamento_config where id;
  if not coalesce(cfg.rotina_pessoal, false) or not coalesce(cfg.plano_ativo, true) then return 0; end if;
  select canal_reserva into canal from public.notificacoes_config where id;
  for c in select * from licitaflow_engajamento.rotina_pendentes(p_agora) order by 1, 2 limit 300 loop
    -- Monta o plano do dia (se ainda não montou) para a pessoa ver as metas certas.
    perform licitaflow_plano.montar(c.org_id, p_agora);
    v := licitaflow_engajamento.rotina_texto(c.user_id, c.org_id, c.momento, p_agora);
    insert into public.engajamento_rotina(user_id, org_id, dia, bloco, momento, status, titulo, texto, link, dados, created_at)
    values (c.user_id, c.org_id, c.dia, c.bloco, c.momento, case when v is null then 'sem_pendencia' else 'enviada' end,
      v->>'titulo', v->>'texto', v->>'link', coalesce(v->'dados', '{}'), p_agora)
    on conflict do nothing returning id into rid;
    if rid is null or v is null then continue; end if;
    insert into public.notificacoes(org_id, user_id, tipo, titulo, mensagem, link, created_at)
    values (c.org_id, c.user_id, 'engajamento', v->>'titulo', v->>'texto', v->>'link', p_agora);
    insert into public.notificacoes_envios(user_id, org_id, origem, chaves, refs, titulo, texto, link, canal)
    select c.user_id, c.org_id, 'ia', array['engajamento'], array['rot:' || rid], v->>'titulo', v->>'texto', v->>'link',
      case when x.tem_push then 'push' else coalesce(canal, 'email') end
    from (select exists (select 1 from public.push_inscricoes s where s.user_id = c.user_id) tem_push) x
    where x.tem_push or coalesce(cfg.reserva, false);
    total := total + 1;
  end loop;
  delete from public.engajamento_rotina where dia < (p_agora at time zone 'America/Sao_Paulo')::date - 90;
  return total;
end $$;

-- Os turnos da IA de engajamento deixam de chegar a quem desligou as mensagens (resto igual).
create or replace function licitaflow_engajamento.enviar(p_id uuid) returns boolean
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
    left join public.engajamento_usuarios eu on eu.user_id = mb.user_id
    where mb.org_id = m.org_id and mb.papel <> 'leitor' and coalesce(pr.lembretes, true) and coalesce(eu.ativo, true)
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

-- O agendador de 5 em 5 min também roda a rotina pessoal (que tem a própria chave no master).
create or replace function licitaflow_engajamento.disparar(p_agora timestamptz default now()) returns integer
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
  for r in select id from public.engajamento_mensagens where status = 'rascunho' and created_at < p_agora - interval '20 minutes' order by created_at limit 200 loop
    perform licitaflow_engajamento.avancar(r.id);
  end loop;
  perform licitaflow_engajamento.chamar_ia();
  total := total + licitaflow_engajamento.rotina_pessoal(p_agora);
  return total;
end $$;

-- Preferências da pessoa, se a plataforma ligou a rotina, as últimas mensagens e (com p_org) a prévia de cada momento.
create function public.engajamento_minha_rotina(p_org uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.engajamento_usuarios; cfg public.engajamento_config; previa jsonb := '[]'; mm text;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta'; end if;
  select * into p from public.engajamento_usuarios where user_id = auth.uid();
  select * into cfg from public.engajamento_config where id;
  if p_org is not null and public.is_member(p_org) and coalesce(cfg.plano_ativo, true) then
    foreach mm in array array['planejamento', 'acompanhamento', 'revisao', 'semana', 'sexta', 'mes'] loop
      previa := previa || jsonb_build_object('momento', mm, 'mensagem', licitaflow_engajamento.rotina_texto(auth.uid(), p_org, mm, now()));
    end loop;
  end if;
  return jsonb_build_object(
    'liberada', coalesce(cfg.rotina_pessoal, false) and coalesce(cfg.plano_ativo, true),
    'dias', to_jsonb(cfg.dias),
    'ativo', coalesce(p.ativo, true), 'fuso', coalesce(p.fuso, 'America/Sao_Paulo'),
    'planejamento', case when p.user_id is null then '08:00' else to_char(p.planejamento, 'HH24:MI') end,
    'acompanhamento', case when p.user_id is null then '12:00' else to_char(p.acompanhamento, 'HH24:MI') end,
    'revisao', case when p.user_id is null then '17:00' else to_char(p.revisao, 'HH24:MI') end,
    'semana', coalesce(p.semana, true), 'sexta', coalesce(p.sexta, true), 'mes', coalesce(p.mes, true),
    'previa', previa,
    'ultimas', coalesce((select jsonb_agg(jsonb_build_object('dia', r.dia, 'momento', r.momento, 'titulo', r.titulo, 'texto', r.texto) order by r.created_at desc)
      from (select * from public.engajamento_rotina r where r.user_id = auth.uid() and r.status = 'enviada' order by r.created_at desc limit 10) r), '[]'));
end $$;

create function public.engajamento_minha_rotina_salvar(p_ativo boolean, p_fuso text, p_planejamento time, p_acompanhamento time, p_revisao time,
  p_semana boolean, p_sexta boolean, p_mes boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_fuso) then raise exception 'Fuso horário desconhecido'; end if;
  insert into public.engajamento_usuarios(user_id, ativo, fuso, planejamento, acompanhamento, revisao, semana, sexta, mes)
  values (auth.uid(), coalesce(p_ativo, true), p_fuso, p_planejamento, p_acompanhamento, p_revisao, coalesce(p_semana, true), coalesce(p_sexta, true), coalesce(p_mes, true))
  on conflict (user_id) do update set ativo = excluded.ativo, fuso = excluded.fuso, planejamento = excluded.planejamento,
    acompanhamento = excluded.acompanhamento, revisao = excluded.revisao, semana = excluded.semana, sexta = excluded.sexta, mes = excluded.mes;
  return true;
end $$;

-- Master: quantas pessoas desligaram e o que a rotina pessoal mandou nos últimos 7 dias.
create function public.admin_engajamento_rotina_resumo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform public.exigir_admin();
  return jsonb_build_object(
    'desligadas', (select count(*) from public.engajamento_usuarios where not ativo),
    'personalizadas', (select count(*) from public.engajamento_usuarios where ativo),
    'enviadas_7d', (select count(*) from public.engajamento_rotina where status = 'enviada' and dia > hoje - 7),
    'sem_pendencia_7d', (select count(*) from public.engajamento_rotina where status = 'sem_pendencia' and dia > hoje - 7),
    'por_momento', coalesce((select jsonb_object_agg(x.momento, x.n) from (select momento, count(*) n from public.engajamento_rotina
      where status = 'enviada' and dia > hoje - 7 group by momento) x), '{}'));
end $$;

revoke all on function licitaflow_plano.pontos_meta(text), licitaflow_plano.atividades(uuid, text, timestamptz, timestamptz),
  licitaflow_plano.medir(public.plano_metas, timestamptz), licitaflow_plano.pode_mudar(public.plano_metas), licitaflow_plano.formatar(numeric, text),
  licitaflow_plano.lista(text[], integer), licitaflow_engajamento.rotina_texto(uuid, uuid, text, timestamptz),
  licitaflow_engajamento.rotina_pendentes(timestamptz, uuid), licitaflow_engajamento.rotina_pessoal(timestamptz)
  from public, anon, authenticated;
revoke all on function public.plano_meta_salvar(uuid, text, text, integer, text, uuid, uuid, text, text),
  public.plano_registro_salvar(uuid, numeric, text, date, uuid), public.plano_registro_excluir(uuid),
  public.engajamento_minha_rotina(uuid), public.engajamento_minha_rotina_salvar(boolean, text, time, time, time, boolean, boolean, boolean),
  public.admin_engajamento_rotina_resumo() from public, anon;
grant execute on function public.plano_meta_salvar(uuid, text, text, integer, text, uuid, uuid, text, text),
  public.plano_registro_salvar(uuid, numeric, text, date, uuid), public.plano_registro_excluir(uuid),
  public.engajamento_minha_rotina(uuid), public.engajamento_minha_rotina_salvar(boolean, text, time, time, time, boolean, boolean, boolean),
  public.admin_engajamento_rotina_resumo() to authenticated;

COMMIT;
