begin;
-- LicitaForce · Área "Mercados especializados" controlável pelo master.
-- A entrada "Mercados especializados" do menu do usuário (e a área licitaforce.com.br/mercados) passa a ser uma
-- funcionalidade como as outras (id 'mercados'): Liberado, Plano/cliente, Em breve ou Oculto, em Master → Funcionalidades
-- ou Master → Mercados. Até aqui ela ficava sempre visível; o registro abaixo mantém isso (liberado) até o master mudar.
-- Cada mercado (imóveis, leilões...) continua com a sua própria liberação ('mercado-<id>').
-- Pode rodar mais de uma vez.
insert into public.plataforma_modulos(id, estado) values ('mercados', 'liberado') on conflict (id) do nothing;

-- A área fechada para a organização (Oculto, Em breve, ou Plano/cliente sem ela) também bloqueia os dados no servidor,
-- não só o menu. Sem o registro 'mercados' (banco antigo) a área segue aberta, como antes.
create or replace function public.mercados_area_aberta(p_org uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.plataforma_modulos where id = 'mercados') or public.modulo_liberado(p_org, 'mercados')
$$;
revoke all on function public.mercados_area_aberta(uuid) from public, anon, authenticated;

create or replace function public.mercado_autorizado(p_org uuid,p_modulo text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and public.is_member(p_org)
 and public.mercados_area_aberta(p_org)
 and exists(select 1 from public.mercados_modulos where id=p_modulo and ativo)
 and public.mercado_estado(p_modulo) in ('liberado','teste')
 and (
  (exists(select 1 from public.mercados_modulos where id=p_modulo and incluso)
   and exists(select 1 from public.organizations where id=p_org and not suspensa and not public.teste_encerrado(p_org)))
  or (not public.mercado_org_bloqueada(p_org) and (
   public.modulo_liberado(p_org, 'mercado-' || p_modulo)
   or exists(select 1 from public.mercados_acessos where org_id=p_org and modulo=p_modulo and valido_ate>now())
   or exists(select 1 from public.mercados_compras where org_id=p_org and modulo=p_modulo and not estornada and valido_ate>now())))
 );
$$;
revoke all on function public.mercado_autorizado(uuid,text) from public, anon;
grant execute on function public.mercado_autorizado(uuid,text) to authenticated;
commit;
