begin;
-- Grupos de mentoria. O mentor (hoje o master; depois os consultores cadastrados em mentoria_mentores) reúne
-- organizações clientes num grupo e manda avisos: oportunidades, dicas, metas e mensagens. Cada aviso entra no
-- sino de cada organização do grupo (public.notificacoes) e o mentor acompanha o desempenho de cada mentorado.

create table public.mentoria_mentores (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.mentoria_mentores enable row level security;
revoke all on public.mentoria_mentores from public, anon, authenticated;
grant select on public.mentoria_mentores to authenticated;
create policy mentoria_mentores_ver on public.mentoria_mentores for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_platform_admin()));

create function public.is_mentor() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_platform_admin(), false)
    or exists (select 1 from public.mentoria_mentores m where m.user_id = (select auth.uid()) and m.ativo)
$$;

create table public.mentoria_grupos (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome text not null check (length(trim(nome)) between 2 and 80),
  descricao text not null default '' check (length(descricao) <= 1000),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mentoria_grupos_mentor on public.mentoria_grupos(mentor_id);
create trigger mentoria_grupos_atualizado before update on public.mentoria_grupos for each row execute function public.set_updated_at();

create table public.mentoria_membros (
  grupo_id uuid not null references public.mentoria_grupos(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  entrou_em timestamptz not null default now(),
  primary key (grupo_id, org_id)
);
create index mentoria_membros_org on public.mentoria_membros(org_id);

create table public.mentoria_avisos (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.mentoria_grupos(id) on delete cascade,
  autor_id uuid default auth.uid() references auth.users(id) on delete set null,
  tipo text not null check (tipo in ('oportunidade', 'dica', 'meta', 'mensagem')),
  titulo text not null check (length(trim(titulo)) between 3 and 160),
  texto text not null default '' check (length(texto) <= 4000),
  link text not null default '' check (length(link) <= 2000 and (link = '' or ((link ~ '^https://[^/[:space:]]+' or link ~ '^/[^/]') and link !~ '[[:space:][:cntrl:]\\]'))),
  pncp_controle text check (pncp_controle is null or pncp_controle ~ '^\d{14}-\d-\d{6}/\d{4}$'),
  dados jsonb not null default '{}' check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 4000),
  push_enviado_em timestamptz,
  created_at timestamptz not null default now()
);
create index mentoria_avisos_grupo on public.mentoria_avisos(grupo_id, created_at desc);
create index mentoria_avisos_pncp on public.mentoria_avisos(pncp_controle) where pncp_controle is not null;

-- Uma entrega por organização: liga o aviso à notificação do sino (para saber se alguém da empresa leu).
create table public.mentoria_entregas (
  aviso_id uuid not null references public.mentoria_avisos(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  notificacao_id uuid references public.notificacoes(id) on delete set null,
  primary key (aviso_id, org_id)
);
create index mentoria_entregas_org on public.mentoria_entregas(org_id);

-- Quem administra o grupo: o master (todos) ou o mentor dono do grupo.
create function public.mentoria_pode_gerir(p_grupo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_platform_admin(), false) or exists (
    select 1 from public.mentoria_grupos g where g.id = p_grupo and g.mentor_id = (select auth.uid()) and public.is_mentor())
$$;
create function public.mentoria_participa(p_grupo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.mentoria_membros m where m.grupo_id = p_grupo and public.is_member(m.org_id))
$$;

alter table public.mentoria_grupos enable row level security;
alter table public.mentoria_membros enable row level security;
alter table public.mentoria_avisos enable row level security;
alter table public.mentoria_entregas enable row level security;
revoke all on public.mentoria_grupos, public.mentoria_membros, public.mentoria_avisos, public.mentoria_entregas from public, anon, authenticated;
grant select on public.mentoria_grupos, public.mentoria_membros, public.mentoria_avisos, public.mentoria_entregas to authenticated;
-- Escrita só pelas funções abaixo, que conferem o mentor.
create policy mentoria_grupos_ver on public.mentoria_grupos for select to authenticated
  using (public.mentoria_pode_gerir(id) or (ativo and public.mentoria_participa(id)));
create policy mentoria_membros_ver on public.mentoria_membros for select to authenticated
  using (public.mentoria_pode_gerir(grupo_id) or public.is_member(org_id));
create policy mentoria_avisos_ver on public.mentoria_avisos for select to authenticated
  using (public.mentoria_pode_gerir(grupo_id) or public.mentoria_participa(grupo_id));
create policy mentoria_entregas_ver on public.mentoria_entregas for select to authenticated
  using (public.is_member(org_id) or exists (select 1 from public.mentoria_avisos a where a.id = aviso_id and public.mentoria_pode_gerir(a.grupo_id)));

create function public.mentoria_salvar_grupo(p_id uuid, p_nome text, p_descricao text, p_ativo boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if not public.is_mentor() then raise exception 'Acesso restrito ao mentor'; end if;
  if p_id is null then
    insert into public.mentoria_grupos(mentor_id, nome, descricao, ativo) values (auth.uid(), trim(p_nome), coalesce(trim(p_descricao), ''), coalesce(p_ativo, true)) returning id into v;
  else
    if not public.mentoria_pode_gerir(p_id) then raise exception 'Grupo não encontrado'; end if;
    update public.mentoria_grupos set nome = trim(p_nome), descricao = coalesce(trim(p_descricao), ''), ativo = coalesce(p_ativo, true) where id = p_id returning id into v;
  end if;
  return v;
end $$;

create function public.mentoria_excluir_grupo(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mentoria_pode_gerir(p_id) then raise exception 'Grupo não encontrado'; end if;
  delete from public.mentoria_grupos where id = p_id;
end $$;

-- Por enquanto só o master escolhe quais organizações entram (ele vê todas). Quando os consultores forem
-- mentores, a regra de quais clientes cada um pode incluir entra aqui.
create function public.mentoria_definir_membro(p_grupo uuid, p_org uuid, p_incluir boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  if not coalesce(public.is_platform_admin(), false) then raise exception 'Só o master inclui ou retira mentorados por enquanto'; end if;
  if p_incluir then
    insert into public.mentoria_membros(grupo_id, org_id) values (p_grupo, p_org) on conflict do nothing;
  else
    delete from public.mentoria_membros where grupo_id = p_grupo and org_id = p_org;
  end if;
end $$;

-- Grava o aviso e coloca uma notificação no sino de cada organização ativa do grupo.
create function public.mentoria_enviar(p_grupo uuid, p_tipo text, p_titulo text, p_texto text, p_link text default '', p_pncp text default null, p_dados jsonb default '{}')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid; n integer; destino text;
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  if not exists (select 1 from public.mentoria_grupos where id = p_grupo and ativo) then raise exception 'Grupo pausado: reative para enviar avisos'; end if;
  insert into public.mentoria_avisos(grupo_id, autor_id, tipo, titulo, texto, link, pncp_controle, dados)
    values (p_grupo, auth.uid(), p_tipo, trim(p_titulo), coalesce(trim(p_texto), ''), coalesce(trim(p_link), ''), nullif(trim(p_pncp), ''), coalesce(p_dados, '{}'))
    returning id into v;
  destino := '/app/mentoria#' || v;
  with alvos as (
    select m.org_id from public.mentoria_membros m join public.organizations o on o.id = m.org_id
    where m.grupo_id = p_grupo and not o.suspensa
  ), notas as (
    insert into public.notificacoes(org_id, user_id, tipo, titulo, mensagem, link)
    select a.org_id, null, 'mentoria', trim(p_titulo), left(coalesce(trim(p_texto), ''), 1000), destino from alvos a
    returning id, org_id
  )
  insert into public.mentoria_entregas(aviso_id, org_id, notificacao_id) select v, n2.org_id, n2.id from notas n2;
  get diagnostics n = row_count;
  return jsonb_build_object('aviso', v, 'organizacoes', n);
end $$;

-- Métricas de cada organização do grupo, contadas a partir da entrada dela no grupo.
create schema if not exists licitaflow_mentoria;
grant usage on schema licitaflow_mentoria to authenticated;
create function licitaflow_mentoria.metricas(p_grupo uuid)
returns table(org_id uuid, nome text, entrou_em timestamptz, avisos bigint, lidos bigint, oportunidades bigint, aproveitadas bigint,
  processos bigint, em_andamento bigint, ganhos bigint, perdidos bigint, valor_ganho numeric, ultimo_acesso timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.org_id, o.nome, m.entrou_em,
    (select count(*) from public.mentoria_entregas e join public.mentoria_avisos a on a.id = e.aviso_id where a.grupo_id = p_grupo and e.org_id = m.org_id),
    (select count(*) from public.mentoria_entregas e join public.mentoria_avisos a on a.id = e.aviso_id
      join public.notificacoes n on n.id = e.notificacao_id
      where a.grupo_id = p_grupo and e.org_id = m.org_id
        and (n.lida_em is not null or exists (select 1 from public.notificacao_leituras l where l.notificacao_id = n.id))),
    (select count(*) from public.mentoria_entregas e join public.mentoria_avisos a on a.id = e.aviso_id where a.grupo_id = p_grupo and e.org_id = m.org_id and a.pncp_controle is not null),
    (select count(distinct a.pncp_controle) from public.mentoria_entregas e join public.mentoria_avisos a on a.id = e.aviso_id
      join public.processos p on p.org_id = m.org_id and p.pncp_controle = a.pncp_controle
      where a.grupo_id = p_grupo and e.org_id = m.org_id),
    count(p.id),
    count(p.id) filter (where p.etapa in ('analise', 'proposta', 'disputa', 'habilitacao', 'recurso')),
    count(p.id) filter (where p.etapa in ('homologado', 'concluido')),
    count(p.id) filter (where p.etapa = 'perdido'),
    coalesce(sum(coalesce(p.valor_adjudicado, p.valor_proposto)) filter (where p.etapa in ('homologado', 'concluido')), 0),
    (select max(u.ultimo_acesso_em) from public.memberships mb join public.usuario_aparelhos u on u.user_id = mb.user_id where mb.org_id = m.org_id)
  from public.mentoria_membros m
  join public.organizations o on o.id = m.org_id
  left join public.processos p on p.org_id = m.org_id and p.created_at >= m.entrou_em
  where m.grupo_id = p_grupo
  group by m.org_id, o.nome, m.entrou_em
$$;
revoke all on function licitaflow_mentoria.metricas(uuid) from public, anon, authenticated;

-- Painel do mentor: grupos que ele administra, com mentorados e desempenho.
create function public.mentoria_painel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_mentor() then raise exception 'Acesso restrito ao mentor'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id, 'nome', g.nome, 'descricao', g.descricao, 'ativo', g.ativo, 'criado_em', g.created_at,
      'mentor', coalesce(pr.nome, pr.email, ''),
      'membros', coalesce((select jsonb_agg(to_jsonb(x) order by x.nome) from licitaflow_mentoria.metricas(g.id) x), '[]'),
      'avisos', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'titulo', a.titulo, 'texto', a.texto, 'link', a.link,
          'pncp_controle', a.pncp_controle, 'dados', a.dados, 'criado_em', a.created_at,
          'entregues', (select count(*) from public.mentoria_entregas e where e.aviso_id = a.id),
          'lidos', (select count(*) from public.mentoria_entregas e join public.notificacoes n on n.id = e.notificacao_id where e.aviso_id = a.id
            and (n.lida_em is not null or exists (select 1 from public.notificacao_leituras l where l.notificacao_id = n.id))))
          order by a.created_at desc)
        from (select * from public.mentoria_avisos where grupo_id = g.id order by created_at desc limit 50) a), '[]')
    ) order by g.ativo desc, g.nome)
    from public.mentoria_grupos g left join public.profiles pr on pr.id = g.mentor_id
    where public.mentoria_pode_gerir(g.id)
  ), '[]');
end $$;

-- Área do mentorado: grupos da organização, avisos recebidos e o desempenho dela comparado à média do grupo.
create function public.mentoria_minha(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_member(p_org) then raise exception 'Organização não autorizada'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id, 'nome', g.nome, 'descricao', g.descricao, 'mentor', coalesce(pr.nome, 'Mentor'), 'entrou_em', m.entrou_em,
      'eu', (select to_jsonb(x) - 'org_id' - 'nome' from licitaflow_mentoria.metricas(g.id) x where x.org_id = p_org),
      'media', (select jsonb_build_object('participantes', count(*), 'processos', round(avg(x.processos), 1), 'ganhos', round(avg(x.ganhos), 1),
          'aproveitadas', round(avg(x.aproveitadas), 1), 'valor_ganho', round(avg(x.valor_ganho), 2))
        from licitaflow_mentoria.metricas(g.id) x),
      'avisos', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'titulo', a.titulo, 'texto', a.texto, 'link', a.link,
          'pncp_controle', a.pncp_controle, 'dados', a.dados, 'criado_em', a.created_at, 'notificacao', e.notificacao_id) order by a.created_at desc)
        from (select * from public.mentoria_avisos where grupo_id = g.id order by created_at desc limit 100) a
        left join public.mentoria_entregas e on e.aviso_id = a.id and e.org_id = p_org), '[]')
    ) order by g.nome)
    from public.mentoria_membros m join public.mentoria_grupos g on g.id = m.grupo_id and g.ativo
    left join public.profiles pr on pr.id = g.mentor_id
    where m.org_id = p_org
  ), '[]');
end $$;

revoke all on function public.is_mentor(), public.mentoria_pode_gerir(uuid), public.mentoria_participa(uuid),
  public.mentoria_salvar_grupo(uuid, text, text, boolean), public.mentoria_excluir_grupo(uuid), public.mentoria_definir_membro(uuid, uuid, boolean),
  public.mentoria_enviar(uuid, text, text, text, text, text, jsonb), public.mentoria_painel(), public.mentoria_minha(uuid) from public, anon;
grant execute on function public.is_mentor(), public.mentoria_pode_gerir(uuid), public.mentoria_participa(uuid),
  public.mentoria_salvar_grupo(uuid, text, text, boolean), public.mentoria_excluir_grupo(uuid), public.mentoria_definir_membro(uuid, uuid, boolean),
  public.mentoria_enviar(uuid, text, text, text, text, text, jsonb), public.mentoria_painel(), public.mentoria_minha(uuid) to authenticated;
commit;
