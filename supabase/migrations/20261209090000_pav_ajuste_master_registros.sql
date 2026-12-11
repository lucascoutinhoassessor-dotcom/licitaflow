-- LicitaForce · Pregão ao Vivo: ajuste fino da máquina de lances definido pelo master e registro de cada conta.
--
-- 1) pav_ajustes: tempo de reação e intervalo entre lances (ms). Uma linha geral (org_id nulo = padrão de todos)
--    e, se o master quiser, uma linha por conta. O cliente não edita mais: o programa instalado lê o valor
--    valendo para a conta (pav_meus_ajustes) a cada minuto e guarda a última cópia para disputar sem internet.
-- 2) pav_registros: o que o programa fez em cada conta (lances enviados, recusados, incertos, liga/desliga,
--    mudanças de estratégia, erros, lentidão, atualizações). O cliente só grava; só o master lê
--    (admin_pav_registros). Guardado por 90 dias.
-- Pode rodar mais de uma vez.

begin;

create table if not exists public.pav_ajustes (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid references public.organizations (id) on delete cascade,
  reacao_ms      integer not null default 0 check (reacao_ms between 0 and 600000),
  intervalo_ms   integer not null default 0 check (intervalo_ms between 0 and 600000),
  atualizado_por uuid references auth.users (id) on delete set null,
  updated_at     timestamptz not null default now()
);
create unique index if not exists pav_ajustes_org_uk on public.pav_ajustes (org_id) where org_id is not null;
create unique index if not exists pav_ajustes_geral_uk on public.pav_ajustes ((true)) where org_id is null;
alter table public.pav_ajustes enable row level security;
revoke all on public.pav_ajustes from anon, authenticated;
insert into public.pav_ajustes (org_id) select null where not exists (select 1 from public.pav_ajustes where org_id is null);
drop trigger if exists pav_ajustes_auditoria on public.pav_ajustes;
create trigger pav_ajustes_auditoria after insert or update or delete on public.pav_ajustes
  for each row execute function public.auditar_administracao();

create table if not exists public.pav_registros (
  id            bigint generated always as identity primary key,
  org_id        uuid not null references public.organizations (id) on delete cascade,
  user_id       uuid default auth.uid() references auth.users (id) on delete set null,
  computador_id uuid references public.pav_computadores (id) on delete set null,
  versao        text check (length(versao) <= 20),
  nivel         text not null default 'info' check (nivel in ('info', 'lento', 'erro')),
  tipo          text not null check (tipo ~ '^[a-z_]{2,30}$'),
  portal        text check (length(portal) <= 20),
  chave         text check (length(chave) <= 60),
  item          text check (length(item) <= 10),
  texto         text not null check (length(texto) <= 1000),
  duracao_ms    integer check (duracao_ms between 0 and 86400000),
  dados         jsonb not null default '{}'::jsonb check (pg_column_size(dados) <= 4000),
  quando        timestamptz not null default now(),
  impressao     text not null check (length(impressao) between 8 and 64),
  created_at    timestamptz not null default now(),
  unique (org_id, impressao)
);
create index if not exists pav_registros_org_quando_ix on public.pav_registros (org_id, quando desc, id desc);
create index if not exists pav_registros_quando_ix on public.pav_registros (quando);
alter table public.pav_registros enable row level security;
revoke all on public.pav_registros from anon, authenticated;
grant insert on public.pav_registros to authenticated;
grant usage on sequence public.pav_registros_id_seq to authenticated;
drop policy if exists pav_reg_ins on public.pav_registros;
create policy pav_reg_ins on public.pav_registros for insert to authenticated
  with check (public.is_member(org_id) and user_id = (select auth.uid()) and tipo <> 'ajuste_master'
    and (computador_id is null or exists (select 1 from public.pav_computadores pc
      where pc.id = computador_id and pc.org_id = pav_registros.org_id and pc.user_id = (select auth.uid()))));

-- Ajuste valendo para a conta (o da conta, senão o geral). Qualquer membro da conta lê.
-- Ingestão privada e idempotente: ON CONFLICT direto exigiria SELECT na tabela de registros.
create or replace function public.pav_registrar(p_org uuid, p_registros jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_n integer;
begin
  if not public.is_member(p_org) then raise exception 'Sem acesso a esta conta.'; end if;
  if jsonb_typeof(p_registros) is distinct from 'array' or jsonb_array_length(p_registros) > 200 then raise exception 'Lote inválido.'; end if;
  for r in select value from jsonb_array_elements(p_registros) loop
    if (r->>'org_id')::uuid is distinct from p_org or (r->>'user_id')::uuid is distinct from auth.uid()
      or coalesce(r->>'tipo','') = 'ajuste_master' then raise exception 'Origem do registro inválida.'; end if;
    if r->>'computador_id' is not null and not exists (select 1 from public.pav_computadores pc
      where pc.id = (r->>'computador_id')::uuid and pc.org_id = p_org and pc.user_id = auth.uid()) then
      raise exception 'Computador de outra conta ou usuário.';
    end if;
  end loop;
  insert into public.pav_registros (org_id,user_id,computador_id,versao,nivel,tipo,portal,chave,item,texto,duracao_ms,dados,quando,impressao)
  select p_org,auth.uid(),(x->>'computador_id')::uuid,x->>'versao',coalesce(x->>'nivel','info'),x->>'tipo',x->>'portal',x->>'chave',x->>'item',
    x->>'texto',(x->>'duracao_ms')::integer,coalesce(x->'dados','{}'::jsonb),coalesce((x->>'quando')::timestamptz,now()),x->>'impressao'
  from jsonb_array_elements(p_registros) x on conflict (org_id,impressao) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.pav_registrar(uuid,jsonb) from public,anon;
grant execute on function public.pav_registrar(uuid,jsonb) to authenticated;

create or replace function public.pav_meus_ajustes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record;
begin
  if not public.is_member(p_org) then raise exception 'Sem acesso a esta conta.'; end if;
  select a.reacao_ms, a.intervalo_ms, (a.org_id is not null) proprio, a.updated_at into r
    from public.pav_ajustes a where a.org_id = p_org or a.org_id is null
    order by (a.org_id is null) limit 1;
  return jsonb_build_object('reacao_ms', coalesce(r.reacao_ms, 0), 'intervalo_ms', coalesce(r.intervalo_ms, 0),
    'proprio', coalesce(r.proprio, false), 'atualizado_em', r.updated_at);
end $$;

-- Master: lê o ajuste geral e o da conta (p_org nulo = só o geral).
create or replace function public.admin_pav_ajustes(p_org uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  return jsonb_build_object(
    'geral', (select jsonb_build_object('reacao_ms', reacao_ms, 'intervalo_ms', intervalo_ms, 'atualizado_em', updated_at) from public.pav_ajustes where org_id is null),
    'conta', (select jsonb_build_object('reacao_ms', reacao_ms, 'intervalo_ms', intervalo_ms, 'atualizado_em', updated_at) from public.pav_ajustes where p_org is not null and org_id = p_org));
end $$;

-- Master: grava o ajuste geral (p_org nulo) ou o da conta. p_remover volta a conta para o geral.
-- Fica no registro da conta (ou de nenhuma, se for o geral) quem mudou e de quanto para quanto.
create or replace function public.admin_pav_ajustes_salvar(p_org uuid, p_reacao_ms integer, p_intervalo_ms integer, p_remover boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_antes jsonb;
begin
  perform public.exigir_admin();
  if not p_remover and (p_reacao_ms is null or p_intervalo_ms is null or p_reacao_ms not between 0 and 600000 or p_intervalo_ms not between 0 and 600000) then
    raise exception 'Tempos de 0 a 600000 ms.';
  end if;
  if p_org is null then
    update public.pav_ajustes set reacao_ms = p_reacao_ms, intervalo_ms = p_intervalo_ms, atualizado_por = auth.uid(), updated_at = now() where org_id is null;
  else
    v_antes := public.pav_meus_ajustes_interno(p_org);
    if p_remover then
      delete from public.pav_ajustes where org_id = p_org;
    else
      insert into public.pav_ajustes (org_id, reacao_ms, intervalo_ms, atualizado_por) values (p_org, p_reacao_ms, p_intervalo_ms, auth.uid())
      on conflict (org_id) where org_id is not null do update set reacao_ms = excluded.reacao_ms, intervalo_ms = excluded.intervalo_ms,
        atualizado_por = excluded.atualizado_por, updated_at = now();
    end if;
    insert into public.pav_registros (org_id, user_id, nivel, tipo, texto, dados, impressao)
    values (p_org, auth.uid(), 'info', 'ajuste_master',
      case when p_remover then 'Master voltou o ajuste fino desta conta para o padrão geral.'
           else format('Master definiu o ajuste fino: reação %s ms, intervalo %s ms.', p_reacao_ms, p_intervalo_ms) end,
      jsonb_build_object('antes', v_antes, 'depois', public.pav_meus_ajustes_interno(p_org)),
      md5('ajuste_master|' || clock_timestamp()::text || random()::text));
  end if;
  return public.admin_pav_ajustes(p_org);
end $$;

create or replace function public.pav_meus_ajustes_interno(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('reacao_ms', a.reacao_ms, 'intervalo_ms', a.intervalo_ms, 'proprio', a.org_id is not null)
  from public.pav_ajustes a where a.org_id = p_org or a.org_id is null order by (a.org_id is null) limit 1
$$;

-- Master: registro de uma conta, do mais novo para o mais antigo, com filtro por nível e paginação por data.
create or replace function public.admin_pav_registros(p_org uuid, p_nivel text default null, p_antes timestamptz default null, p_limite integer default 100, p_antes_id bigint default null, p_tipo text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lim integer := least(greatest(coalesce(p_limite, 100), 1), 500);
begin
  perform public.exigir_admin();
  return jsonb_build_object(
    'registros', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'quando', r.quando, 'nivel', r.nivel, 'tipo', r.tipo, 'portal', r.portal, 'chave', r.chave,
        'item', r.item, 'texto', r.texto, 'duracao_ms', r.duracao_ms, 'dados', r.dados, 'versao', r.versao,
        'computador', pc.nome, 'usuario', p.email) order by r.quando desc, r.id desc)
      from (select * from public.pav_registros x
            where x.org_id = p_org and (p_nivel is null or x.nivel = p_nivel)
              and (p_tipo is null or (p_tipo = 'lances' and (x.tipo like 'lance\_%' escape '\' or x.tipo in ('recusa_intervalo', 'limite'))))
              and (p_antes is null or x.quando < p_antes or (x.quando = p_antes and p_antes_id is not null and x.id < p_antes_id))
            order by x.quando desc, x.id desc limit v_lim) r
      left join public.pav_computadores pc on pc.id = r.computador_id
      left join public.profiles p on p.id = r.user_id), '[]'::jsonb),
    'resumo', (select jsonb_build_object(
        'lances_24h', count(*) filter (where tipo = 'lance_enviado' and quando > now() - interval '24 hours'),
        'erros_24h', count(*) filter (where nivel = 'erro' and quando > now() - interval '24 hours'),
        'lentos_24h', count(*) filter (where nivel = 'lento' and quando > now() - interval '24 hours'),
        'resposta_media_ms', (avg(duracao_ms) filter (where tipo = 'lance_enviado' and quando > now() - interval '7 days'))::integer,
        'ultimo', max(quando))
      from public.pav_registros where org_id = p_org and quando > now() - interval '7 days'),
    'computadores', coalesce((select jsonb_agg(jsonb_build_object('nome', nome, 'versao', versao, 'sinal_em', sinal_em, 'registros', estado->'registros') order by sinal_em desc)
      from public.pav_computadores where org_id = p_org), '[]'::jsonb));
end $$;

revoke all on function public.pav_meus_ajustes(uuid), public.pav_meus_ajustes_interno(uuid), public.admin_pav_ajustes(uuid),
  public.admin_pav_ajustes_salvar(uuid, integer, integer, boolean), public.admin_pav_registros(uuid, text, timestamptz, integer, bigint, text) from public, anon;
revoke all on function public.pav_meus_ajustes_interno(uuid) from authenticated;
grant execute on function public.pav_meus_ajustes(uuid), public.admin_pav_ajustes(uuid),
  public.admin_pav_ajustes_salvar(uuid, integer, integer, boolean), public.admin_pav_registros(uuid, text, timestamptz, integer, bigint, text) to authenticated;

-- Limpeza diária: registros com mais de 90 dias.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-pav-registros-limpeza';
    perform cron.schedule('licitaflow-pav-registros-limpeza', '53 4 * * *',
      $c$set statement_timeout = '60s'; delete from public.pav_registros where quando < now() - interval '90 days'$c$);
  end if;
end $$;

commit;
