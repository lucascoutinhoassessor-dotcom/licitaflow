-- Mercados especializados viram uma área própria (licitaforce.com.br/mercados), contratada à parte do plano de licitações.
-- Antes, o acesso exigia o teste grátis ou a assinatura de licitações em dia. Agora:
--  · mercado incluso (Veículos) continua seguindo a conta de licitações;
--  · mercado liberado pelo master ou comprado vale sozinho, mesmo com o teste encerrado ou a assinatura de licitações
--    pendente/atrasada. Só uma suspensão manual do master (motivo que não é de cobrança automática) bloqueia.
begin;

create or replace function public.mercado_org_bloqueada(p_org uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.organizations where id=p_org and suspensa
  and coalesce(motivo_suspensao,'') not in('Teste grátis encerrado (automático)','Contratação pendente (automático)','Aguardando o primeiro pagamento','Pagamento em atraso (automático)'))
  or not exists(select 1 from public.organizations where id=p_org);
$$;

create or replace function public.mercado_autorizado(p_org uuid,p_modulo text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and public.is_member(p_org)
 and exists(select 1 from public.mercados_modulos where id=p_modulo and ativo)
 and (
  -- Incluso no plano de licitações: segue a conta de licitações.
  (exists(select 1 from public.mercados_modulos where id=p_modulo and incluso)
   and exists(select 1 from public.organizations where id=p_org and not suspensa and not public.teste_encerrado(p_org)))
  -- Contratado à parte (liberação do master ou compra paga): independe do plano de licitações.
  or (not public.mercado_org_bloqueada(p_org) and (
   exists(select 1 from public.mercados_acessos where org_id=p_org and modulo=p_modulo and valido_ate>now())
   or exists(select 1 from public.mercados_compras where org_id=p_org and modulo=p_modulo and not estornada and valido_ate>now())))
 );
$$;

create or replace function public.mercado_comprar(p_org uuid,p_modulo text) returns uuid language plpgsql security definer set search_path='' as $$
declare m public.mercados_modulos; v uuid;
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador pode contratar'; end if;
 if public.mercado_org_bloqueada(p_org) then raise exception 'Conta suspensa'; end if;
 select * into m from public.mercados_modulos where id=p_modulo and ativo and venda_ativa and preco_centavos is not null;
 if not found then raise exception 'Venda não habilitada pelo master'; end if;
 perform pg_advisory_xact_lock(hashtextextended('mercado:'||p_org::text||':'||p_modulo,0));
 select c.id into v from public.mercados_compras c join public.plataforma_cobrancas b on b.id=c.id where c.org_id=p_org and c.modulo=p_modulo and c.valido_ate is null and not c.estornada and b.status in('rascunho','gerando','pendente','revisao') and b.vencimento>=(now() at time zone 'America/Sao_Paulo')::date order by c.created_at desc limit 1;
 if v is not null then return v; end if;
 insert into public.plataforma_cobrancas(org_id,descricao,valor_centavos,vencimento,gateway,created_by,finalidade) values(p_org,'Módulo '||m.nome||' · '||m.dias||' dias',m.preco_centavos,(now() at time zone 'America/Sao_Paulo')::date+3,'asaas',auth.uid(),'modulo') returning id into v;
 insert into public.mercados_compras(id,org_id,modulo,dias,valor_centavos) values(v,p_org,p_modulo,m.dias,m.preco_centavos);
 return v;
end; $$;

revoke all on function public.mercado_org_bloqueada(uuid) from public,anon,authenticated;
revoke all on function public.mercado_autorizado(uuid,text),public.mercado_comprar(uuid,text) from public,anon;
grant execute on function public.mercado_autorizado(uuid,text),public.mercado_comprar(uuid,text) to authenticated;

commit;
