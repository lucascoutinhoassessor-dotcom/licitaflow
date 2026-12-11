-- LicitaForce · Blindagem dos cupons.
--
-- 1. Tentativa e erro: conferir_cupom e resgatar_cupom_dias deixam de ser chamados direto pela API do Supabase com
--    o login do cliente. Só a API de pagamentos (chave de serviço) chama, por cupom_como_usuario, depois de aplicar
--    o limite de tentativas por usuário e por IP. As regras (dono/admin da organização, uma vez por organização,
--    limite de usos) continuam as mesmas e valem para o usuário informado.
-- 2. Cupom de desconto além do limite: o uso é reservado de forma atômica antes de aplicar o desconto
--    (reservar_cupom_desconto) e devolvido se o pedido não chegar ao gateway (liberar_cupons_assinatura).

-- ============ 1. Chamada em nome do usuário, só pela chave de serviço
create function public.cupom_como_usuario(p_usuario uuid, p_acao text, p_codigo text, p_org uuid, p_plano text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_usuario is null or not exists (select 1 from auth.users where id = p_usuario) then raise exception 'Usuário inválido'; end if;
  -- auth.uid() passa a ser o usuário informado até o fim desta transação (mesma leitura que o Supabase faz do login).
  perform set_config('request.jwt.claim.sub', p_usuario::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_usuario, 'role', 'authenticated')::text, true);
  if p_acao = 'conferir' then return public.conferir_cupom(p_codigo, p_org, p_plano); end if;
  if p_acao = 'resgatar' then return public.resgatar_cupom_dias(p_codigo, p_org); end if;
  raise exception 'Ação de cupom inválida';
end $$;

revoke all on function public.cupom_como_usuario(uuid, text, text, uuid, text) from public, anon, authenticated;
revoke execute on function public.conferir_cupom(text, uuid, text), public.resgatar_cupom_dias(text, uuid) from public, anon, authenticated;

-- ============ 2. Reserva atômica do cupom de desconto
create function public.reservar_cupom_desconto(p_codigo text, p_org uuid, p_usuario uuid, p_assinatura uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_codigo text := upper(trim(coalesce(p_codigo, '')));
begin
  insert into public.cupom_resgates(cupom, org_id, user_id, assinatura_id) values (v_codigo, p_org, p_usuario, p_assinatura)
    on conflict (cupom, org_id) do nothing;
  if not found then return false; end if;
  update public.cupons set usos = usos + 1
   where codigo = v_codigo and ativo and (valido_ate is null or valido_ate >= current_date) and (max_usos is null or usos < max_usos);
  if not found then
    delete from public.cupom_resgates where cupom = v_codigo and org_id = p_org and assinatura_id is not distinct from p_assinatura;
    return false;
  end if;
  return true;
end $$;

-- Pedido descartado ou que não chegou ao gateway: o uso volta para o cupom.
create function public.liberar_cupons_assinatura(p_assinatura uuid) returns integer
language sql security definer set search_path = '' as $$
  with soltos as (delete from public.cupom_resgates where assinatura_id = p_assinatura returning cupom),
  ajuste as (
    update public.cupons c set usos = greatest(c.usos - s.n, 0)
      from (select cupom, count(*)::int as n from soltos group by cupom) s
     where c.codigo = s.cupom returning 1)
  select count(*)::int from ajuste;
$$;

revoke all on function public.reservar_cupom_desconto(text, uuid, uuid, uuid), public.liberar_cupons_assinatura(uuid) from public, anon, authenticated;
grant execute on function public.cupom_como_usuario(uuid, text, text, uuid, text), public.reservar_cupom_desconto(text, uuid, uuid, uuid),
  public.liberar_cupons_assinatura(uuid) to service_role;
