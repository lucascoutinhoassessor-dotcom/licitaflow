begin;
-- Funcionalidades numa aba só, com liberação do jeito que o master quiser:
--   liberado = todos os clientes; oculto = ninguém; em_breve = aparece sem abrir;
--   teste ("Por plano ou cliente") = só os planos marcados (o que o cliente paga) e os clientes escolhidos um a um.
-- Uma regra só (public.modulo_liberado), usada pelo menu, pelos agentes e pelo Pregão ao Vivo.

alter table public.plataforma_modulos add column if not exists planos text[] not null default '{}';

create or replace function public.modulo_liberado(p_org uuid, p_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.plataforma_modulos m where m.id = p_id and (
    m.estado = 'liberado'
    or (m.estado = 'teste' and (p_org = any(m.orgs_teste)
        or exists (select 1 from public.organizations o where o.id = p_org and o.plano = any(m.planos))))))
$$;
revoke all on function public.modulo_liberado(uuid, text) from public, anon, authenticated;

create or replace function public.modulos_da_org(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_plano text;
begin
  if p_org is not null and not public.is_platform_admin()
     and not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = auth.uid()) then
    raise exception 'Acesso negado';
  end if;
  select plano into v_plano from public.organizations where id = p_org;
  return coalesce((select jsonb_object_agg(m.id,
      case when m.estado = 'teste' then
        case when p_org = any(m.orgs_teste) or v_plano = any(m.planos) then 'liberado' else 'oculto' end
      else m.estado end)
    from public.plataforma_modulos m), '{}'::jsonb);
end; $$;

create or replace function licitaflow_sentinela.agentes_liberados(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select public.modulo_liberado(p_org, 'agentes') $$;
create or replace function licitaflow_pav.liberado(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select public.modulo_liberado(p_org, 'pregao-ao-vivo') $$;

create or replace function public.admin_modulos() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  return coalesce((select jsonb_object_agg(m.id, jsonb_build_object('estado', m.estado, 'orgs_teste', m.orgs_teste, 'planos', m.planos, 'updated_at', m.updated_at))
    from public.plataforma_modulos m), '{}'::jsonb);
end; $$;

-- p_planos null = mantém os planos de antes.
drop function public.admin_salvar_modulo(text, text, uuid[]);
create function public.admin_salvar_modulo(p_id text, p_estado text, p_orgs uuid[] default '{}', p_planos text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  if p_estado not in ('liberado','teste','em_breve','oculto') then raise exception 'Estado inválido'; end if;
  if p_planos is not null and exists (select 1 from unnest(p_planos) x where not exists (select 1 from public.plataforma_planos p where p.id = x)) then
    raise exception 'Plano inexistente';
  end if;
  insert into public.plataforma_modulos(id, estado, orgs_teste, planos, updated_at)
    values (p_id, p_estado, coalesce(p_orgs, '{}'), coalesce(p_planos, '{}'), now())
  on conflict (id) do update set estado = excluded.estado, orgs_teste = excluded.orgs_teste,
    planos = coalesce(p_planos, public.plataforma_modulos.planos), updated_at = now();
end; $$;

-- Liga ou desliga uma funcionalidade para um cliente (ex.: pagou à parte). Se ela estava oculta ou em breve,
-- passa a "Por plano ou cliente" com esse cliente. Se estava liberada para todos, desligar um cliente
-- passa a liberar por todos os planos ativos menos esse cliente.
create function public.admin_modulo_cliente(p_id text, p_org uuid, p_liberar boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare m public.plataforma_modulos; v_plano text;
begin
  perform public.exigir_admin();
  select plano into v_plano from public.organizations where id = p_org;
  if not found then raise exception 'Cliente não encontrado'; end if;
  insert into public.plataforma_modulos(id, estado) values (p_id, 'oculto') on conflict (id) do nothing;
  select * into m from public.plataforma_modulos where id = p_id for update;
  if p_liberar then
    if m.estado = 'liberado' or public.modulo_liberado(p_org, p_id) then return m.estado; end if;
    update public.plataforma_modulos set estado = 'teste', orgs_teste = array_append(array_remove(orgs_teste, p_org), p_org), updated_at = now() where id = p_id;
  else
    if m.estado = 'liberado' then
      -- Todos os outros continuam com acesso: cada cliente com acesso vira um cliente escolhido.
      update public.plataforma_modulos set estado = 'teste', planos = '{}',
        orgs_teste = coalesce((select array_agg(o.id) from public.organizations o where o.id <> p_org), '{}'), updated_at = now() where id = p_id;
    else
      if v_plano = any(m.planos) then
        update public.plataforma_modulos set planos = array_remove(planos, v_plano),
          orgs_teste = array_remove(orgs_teste, p_org) || coalesce((select array_agg(o.id) from public.organizations o where o.plano = v_plano and o.id <> p_org and not o.id = any(m.orgs_teste)), '{}'),
          updated_at = now() where id = p_id;
      else
        update public.plataforma_modulos set orgs_teste = array_remove(orgs_teste, p_org), updated_at = now() where id = p_id;
      end if;
    end if;
  end if;
  select estado into m.estado from public.plataforma_modulos where id = p_id;
  return m.estado;
end; $$;

revoke execute on function public.admin_salvar_modulo(text, text, uuid[], text[]), public.admin_modulo_cliente(text, uuid, boolean) from public, anon;
grant execute on function public.admin_salvar_modulo(text, text, uuid[], text[]), public.admin_modulo_cliente(text, uuid, boolean) to authenticated;
commit;
