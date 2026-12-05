begin;
-- Mercados especializados com as mesmas opções da aba Funcionalidades:
--   liberado = todos os clientes usam sem pagar à parte; teste ("Plano/cliente", beta) = só os planos marcados e os
--   clientes escolhidos (os demais veem na vitrine e podem contratar); em_breve = aparece na vitrine sem abrir;
--   oculto = ninguém vê.
-- Cada mercado é a funcionalidade 'mercado-<id>' em plataforma_modulos (mesma regra: public.modulo_liberado).
-- A coluna mercados_modulos.ativo continua existindo e acompanha o estado (ativo = não oculto).
-- Compras pagas e liberações por período (mercados_acessos) continuam valendo como antes.

alter table public.plataforma_modulos drop constraint if exists plataforma_modulos_id_check;
alter table public.plataforma_modulos add constraint plataforma_modulos_id_check check (id ~ '^[a-z0-9-]{2,60}$');

insert into public.plataforma_modulos(id, estado, updated_at)
  select 'mercado-' || m.id, case when m.ativo then 'teste' else 'oculto' end, now() from public.mercados_modulos m
  on conflict (id) do nothing;

-- Estado (Funcionalidades) -> mercado visível ou não.
create or replace function public.mercados_sync_estado() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.id like 'mercado-%' then
    update public.mercados_modulos set ativo = (new.estado <> 'oculto'), venda_ativa = venda_ativa and new.estado <> 'oculto', updated_at = now()
      where id = substr(new.id, 9) and ativo is distinct from (new.estado <> 'oculto');
  end if;
  return new;
end; $$;
drop trigger if exists plataforma_modulos_mercado on public.plataforma_modulos;
create trigger plataforma_modulos_mercado after insert or update of estado on public.plataforma_modulos
  for each row execute function public.mercados_sync_estado();

-- Mercado novo ou "Mostrar/Ocultar" antigo -> estado da funcionalidade.
create or replace function public.mercados_sync_ativo() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.plataforma_modulos(id, estado) values ('mercado-' || new.id, case when new.ativo then 'teste' else 'oculto' end)
    on conflict (id) do nothing;
  if tg_op = 'UPDATE' and new.ativo is distinct from old.ativo then
    if new.ativo then
      update public.plataforma_modulos set estado = 'teste', updated_at = now() where id = 'mercado-' || new.id and estado = 'oculto';
    else
      update public.plataforma_modulos set estado = 'oculto', updated_at = now() where id = 'mercado-' || new.id and estado <> 'oculto';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists mercados_modulos_estado on public.mercados_modulos;
create trigger mercados_modulos_estado after insert or update of ativo on public.mercados_modulos
  for each row execute function public.mercados_sync_ativo();
revoke all on function public.mercados_sync_estado(), public.mercados_sync_ativo() from public, anon, authenticated;

create or replace function public.mercado_estado(p_modulo text) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select estado from public.plataforma_modulos where id = 'mercado-' || p_modulo),
    case when exists(select 1 from public.mercados_modulos where id = p_modulo and ativo) then 'teste' else 'oculto' end)
$$;

create or replace function public.mercado_autorizado(p_org uuid,p_modulo text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and public.is_member(p_org)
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

create or replace function public.mercados_catalogo(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_member(p_org) then raise exception 'Acesso negado'; end if;
 return coalesce((select jsonb_agg(to_jsonb(m)||jsonb_build_object('estado',public.mercado_estado(m.id),'acesso',public.mercado_autorizado(p_org,m.id),'fontes',(select coalesce(jsonb_agg(jsonb_build_object('nome',f.nome,'ultima_coleta',f.ultima_coleta,'registros',f.registros,'erro',f.erro)),'[]') from public.mercados_fontes f where f.modulo=m.id and f.ativo)) order by m.nome) from public.mercados_modulos m where m.ativo),'[]');
end; $$;

create or replace function public.mercado_comprar(p_org uuid,p_modulo text) returns uuid language plpgsql security definer set search_path='' as $$
declare m public.mercados_modulos; v uuid;
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador pode contratar'; end if;
 if public.mercado_org_bloqueada(p_org) then raise exception 'Conta suspensa'; end if;
 if public.mercado_estado(p_modulo) not in ('liberado','teste') then raise exception 'Este mercado ainda não está disponível'; end if;
 select * into m from public.mercados_modulos where id=p_modulo and ativo and venda_ativa and preco_centavos is not null;
 if not found then raise exception 'Venda não habilitada pelo master'; end if;
 perform pg_advisory_xact_lock(hashtextextended('mercado:'||p_org::text||':'||p_modulo,0));
 select c.id into v from public.mercados_compras c join public.plataforma_cobrancas b on b.id=c.id where c.org_id=p_org and c.modulo=p_modulo and c.valido_ate is null and not c.estornada and b.status in('rascunho','gerando','pendente','revisao') and b.vencimento>=(now() at time zone 'America/Sao_Paulo')::date order by c.created_at desc limit 1;
 if v is not null then return v; end if;
 insert into public.plataforma_cobrancas(org_id,descricao,valor_centavos,vencimento,gateway,created_by,finalidade) values(p_org,'Módulo '||m.nome||' · '||m.dias||' dias',m.preco_centavos,(now() at time zone 'America/Sao_Paulo')::date+3,'asaas',auth.uid(),'modulo') returning id into v;
 insert into public.mercados_compras(id,org_id,modulo,dias,valor_centavos) values(v,p_org,p_modulo,m.dias,m.preco_centavos);
 return v;
end; $$;

create or replace function public.admin_mercados() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 return jsonb_build_object('modulos',(select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('estado',public.mercado_estado(m.id),
     'orgs_teste',coalesce(p.orgs_teste,'{}'),'planos',coalesce(p.planos,'{}')) order by m.nome),'[]')
   from public.mercados_modulos m left join public.plataforma_modulos p on p.id='mercado-'||m.id),
 'acessos',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from public.mercados_acessos a),
 'fontes',(select coalesce(jsonb_agg(to_jsonb(f) order by nome),'[]') from public.mercados_fontes f));
end; $$;

revoke all on function public.mercado_estado(text) from public, anon;
grant execute on function public.mercado_estado(text) to authenticated;
revoke all on function public.mercado_autorizado(uuid,text),public.mercados_catalogo(uuid),public.mercado_comprar(uuid,text),public.admin_mercados() from public,anon;
grant execute on function public.mercado_autorizado(uuid,text),public.mercados_catalogo(uuid),public.mercado_comprar(uuid,text),public.admin_mercados() to authenticated;
commit;
