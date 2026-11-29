begin;

-- Chaves cifradas e cotas da plataforma: nunca expostas diretamente pela API do cliente.
create table public.ia_chaves_plataforma (
  provedor text primary key check (provedor in ('anthropic','google','openai')),
  cifrada text not null, final text not null,
  modelo text not null, modelos text[] not null default '{}',
  disponiveis text[] not null default '{}', ativa boolean not null default false,
  limite_mensal integer not null default 100 check (limite_mensal between 1 and 100000),
  updated_at timestamptz not null default now(),
  check (modelo = any(modelos)), check (modelos <@ disponiveis)
);
create table public.ia_preferencia_org (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  provedor text not null references public.ia_chaves_plataforma(provedor) on delete cascade,
  modelo text not null, updated_at timestamptz not null default now()
);
create table public.ia_plataforma_reservas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  provedor text not null references public.ia_chaves_plataforma(provedor),
  estado text not null default 'reservada' check (estado in ('reservada','concluida','falha')),
  created_at timestamptz not null default now()
);
create index ia_plataforma_cota on public.ia_plataforma_reservas(org_id,provedor,created_at);
alter table public.ia_chaves_plataforma enable row level security;
alter table public.ia_preferencia_org enable row level security;
alter table public.ia_plataforma_reservas enable row level security;
revoke all on public.ia_chaves_plataforma, public.ia_preferencia_org, public.ia_plataforma_reservas from anon, authenticated;
grant select,insert,update,delete on public.ia_chaves_plataforma, public.ia_preferencia_org, public.ia_plataforma_reservas to service_role;

create function public.ia_conexoes_resumo(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r jsonb;
begin
  if not public.is_member(p_org) then raise exception 'Acesso negado'; end if;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into r from (
    select jsonb_build_object('provedor',c.provedor,'modelo',c.modelo,'final',c.final,
      'ativa',c.ativa and not exists(select 1 from public.ia_preferencia_org where org_id=p_org),
      'origem','cliente','updated_at',c.updated_at) x
      from public.ia_chaves_cliente c where c.org_id=p_org
    union all
    select jsonb_build_object('provedor',c.provedor,'modelo',coalesce(case when e.modelo=any(c.modelos) then e.modelo end,c.modelo),
      'final','','ativa',e.org_id is not null,'origem','plataforma','modelos',c.modelos,
      'limite_mensal',c.limite_mensal,'usadas',(select count(*) from public.ia_plataforma_reservas u
        where u.org_id=p_org and u.provedor=c.provedor and u.estado<>'falha' and u.created_at>=public.ia_inicio_mes()),
      'updated_at',c.updated_at) x
      from public.ia_chaves_plataforma c left join public.ia_preferencia_org e on e.org_id=p_org and e.provedor=c.provedor
      where c.ativa
  ) q;
  return r;
end; $$;

create function public.ia_escolher_plataforma(p_org uuid,p_provedor text,p_modelo text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not public.has_role(p_org,array['owner','admin']) then raise exception 'Só o dono ou um administrador muda a IA da organização.'; end if;
  if not exists(select 1 from public.ia_chaves_plataforma where provedor=p_provedor and ativa and p_modelo=any(modelos)) then
    raise exception 'Esta IA ou modelo não está disponível na plataforma.';
  end if;
  update public.ia_chaves_cliente set ativa=false where org_id=p_org and ativa;
  insert into public.ia_preferencia_org(org_id,provedor,modelo) values(p_org,p_provedor,p_modelo)
    on conflict(org_id) do update set provedor=excluded.provedor,modelo=excluded.modelo,updated_at=now();
  return public.ia_conexoes_resumo(p_org);
end; $$;

-- Ativar uma chave própria continua funcionando nas telas e clientes anteriores.
create function public.ia_preferir_chave_cliente() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.ativa then delete from public.ia_preferencia_org where org_id=new.org_id; end if;
  return new;
end; $$;
create trigger ia_preferencia_chave after insert or update of ativa on public.ia_chaves_cliente
  for each row execute function public.ia_preferir_chave_cliente();

create function public.ia_plataforma_reservar(p_org uuid,p_provedor text,p_usuario uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare limite integer; usada integer; reserva uuid;
begin
  if not exists(select 1 from public.memberships m join public.organizations o on o.id=m.org_id
    where m.org_id=p_org and m.user_id=p_usuario and not o.suspensa and not public.teste_encerrado(o.id)) then raise exception 'Acesso negado'; end if;
  select limite_mensal into limite from public.ia_chaves_plataforma where provedor=p_provedor and ativa;
  if limite is null then raise exception 'IA da plataforma indisponível'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text||p_provedor,0));
  select count(*) into usada from public.ia_plataforma_reservas
    where org_id=p_org and provedor=p_provedor and estado<>'falha' and created_at>=public.ia_inicio_mes();
  if usada>=limite then raise exception 'Limite mensal da IA do LicitaForce atingido. Use sua própria chave ou aguarde a renovação.'; end if;
  insert into public.ia_plataforma_reservas(org_id,user_id,provedor) values(p_org,p_usuario,p_provedor) returning id into reserva;
  return reserva;
end; $$;

revoke execute on function public.ia_conexoes_resumo(uuid),public.ia_escolher_plataforma(uuid,text,text),public.ia_preferir_chave_cliente(),public.ia_plataforma_reservar(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.ia_conexoes_resumo(uuid),public.ia_escolher_plataforma(uuid,text,text) to authenticated;
grant execute on function public.ia_plataforma_reservar(uuid,text,uuid) to service_role;
commit;
