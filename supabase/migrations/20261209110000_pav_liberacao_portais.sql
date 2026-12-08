begin;

-- Os cinco portais já existem. Sem configuração individual, a regra anterior é preservada.
-- A liberação do módulo pai é sempre obrigatória; o Master usa a mesma tabela e os mesmos planos/clientes.
-- Registros explícitos preservam os demais clientes quando o Master desliga só um cliente.
insert into public.plataforma_modulos(id, estado) values
  ('recurso-pav-portal-comprasgov','liberado'),
  ('recurso-pav-portal-bll','liberado'),
  ('recurso-pav-portal-bnc','liberado'),
  ('recurso-pav-portal-licitanet','liberado'),
  ('recurso-pav-portal-pcp','liberado')
on conflict (id) do nothing;

create function licitaflow_pav.portal_liberado(p_org uuid, p_portal text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_portal in ('comprasgov','bll','bnc','licitanet','pcp'), false)
    and licitaflow_pav.liberado(p_org)
    and (
      not exists (select 1 from public.plataforma_modulos m where m.id = 'recurso-pav-portal-' || p_portal)
      or public.modulo_liberado(p_org, 'recurso-pav-portal-' || p_portal)
    )
$$;
revoke all on function licitaflow_pav.portal_liberado(uuid, text) from public, anon, authenticated;

create function licitaflow_pav.validar_portal_da_sessao() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Não transforme uma sessão antiga em outra compra/portal para preservar a associação dos eventos.
  if tg_op = 'UPDATE' and (old.portal, old.org_id, old.chave) is distinct from (new.portal, new.org_id, new.chave) then
    raise exception 'A identificação de uma sessão do Pregão ao Vivo não pode ser alterada.' using errcode = '42501';
  end if;
  -- Permite pausar/encerrar um registro antigo depois de bloquear o portal sem apagar o histórico.
  if (tg_op = 'INSERT' or new.situacao in ('acompanhando', 'vigia'))
    and not licitaflow_pav.portal_liberado(new.org_id, new.portal) then
    raise exception 'Este portal não está liberado para a sua conta.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function licitaflow_pav.validar_portal_da_sessao() from public, anon, authenticated;

create trigger pav_sessoes_portal_liberado before insert or update on public.pav_sessoes
  for each row execute function licitaflow_pav.validar_portal_da_sessao();

create function licitaflow_pav.validar_portal_do_evento() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_portal text;
begin
  -- pav_eventos_antes, que roda primeiro, já atribuiu org_id com base na sessão real. Mesmo um
  -- instalador antigo não pode persistir eventos ou gerar avisos novos de um portal bloqueado.
  select s.portal into v_portal from public.pav_sessoes s where s.id = new.sessao_id and s.org_id = new.org_id;
  if not licitaflow_pav.portal_liberado(new.org_id, v_portal) then
    raise exception 'Este portal não está liberado para a sua conta.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function licitaflow_pav.validar_portal_do_evento() from public, anon, authenticated;

create trigger pav_eventos_portal_liberado before insert on public.pav_eventos
  for each row execute function licitaflow_pav.validar_portal_do_evento();

commit;
