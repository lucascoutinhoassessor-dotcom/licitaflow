begin;
-- Credencial separada em cada tela. Nenhuma organização recebe autorização de Gemini por padrão.
create table public.ia_gemini_clientes (
 org_id uuid not null references public.organizations(id) on delete cascade,
 destino text not null check (destino in ('agentes','assistente')),
 liberado_em timestamptz not null default now(),
 primary key(org_id,destino)
);
alter table public.ia_gemini_clientes enable row level security;
create trigger ia_gemini_clientes_audit after insert or delete on public.ia_gemini_clientes
 for each row execute function public.auditar_administracao();
revoke all on public.ia_gemini_clientes from public,anon,authenticated,service_role;

create function public.ia_gemini_liberado(p_org uuid,p_destino text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ia_gemini_clientes g
 join public.organizations o on o.id=g.org_id where g.org_id=p_org and g.destino=p_destino and not o.suspensa
 and not public.teste_encerrado(o.id))
$$;
revoke all on function public.ia_gemini_liberado(uuid,text) from public,anon,authenticated;
grant execute on function public.ia_gemini_liberado(uuid,text) to service_role;

create function public.admin_ia_gemini_clientes(p_destino text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 if p_destino is null or p_destino not in ('agentes','assistente') then raise exception 'Destino inválido'; end if;
 return coalesce((select jsonb_agg(g.org_id order by g.org_id) from public.ia_gemini_clientes g where g.destino=p_destino),'[]'::jsonb);
end $$;

create function public.admin_ia_gemini_liberar(p_destino text,p_org uuid,p_liberar boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 if p_destino is null or p_destino not in ('agentes','assistente') or p_org is null or p_liberar is null then raise exception 'Seleção inválida'; end if;
 if p_liberar then
   if not exists(select 1 from public.organizations o where o.id=p_org and not o.suspensa and not public.teste_encerrado(o.id)) then raise exception 'Cliente indisponível'; end if;
   insert into public.ia_gemini_clientes(org_id,destino) values(p_org,p_destino) on conflict do nothing;
 else
   delete from public.ia_gemini_clientes where org_id=p_org and destino=p_destino;
 end if;
end $$;
revoke all on function public.admin_ia_gemini_clientes(text),public.admin_ia_gemini_liberar(text,uuid,boolean) from public,anon;
grant execute on function public.admin_ia_gemini_clientes(text),public.admin_ia_gemini_liberar(text,uuid,boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.ia_conexoes_resumo(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r jsonb; uso jsonb;
begin
 uso:=public.ia_assistente_resumo(p_org);
 select coalesce(jsonb_agg(x),'[]'::jsonb) into r from (
 select jsonb_build_object('provedor',c.provedor,'modelo',c.modelo,'final',c.final,'ativa',c.ativa and not exists(select 1 from public.ia_preferencia_org where org_id=p_org),'origem','cliente','updated_at',c.updated_at) x from public.ia_chaves_cliente c where c.org_id=p_org
 union all
 select jsonb_build_object('provedor',c.provedor,'modelo',coalesce(case when e.modelo=any(c.modelos) then e.modelo end,c.modelo),'final','','ativa',e.org_id is not null,'origem','plataforma','modelos',c.modelos,'limite_mensal',uso->'limite_mensal','usadas',uso->'usadas','saldo_extra',uso->'saldo_extra','updated_at',c.updated_at)
 from public.ia_chaves_plataforma c left join public.ia_preferencia_org e on e.org_id=p_org and e.provedor=c.provedor where c.ativa and (uso->>'ativo')::boolean and (c.provedor <> 'google' or public.ia_gemini_liberado(p_org, 'assistente'))) q;
 return r;
end; $function$
;

CREATE OR REPLACE FUNCTION public.ia_escolher_plataforma(p_org uuid, p_provedor text, p_modelo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador altera a IA.'; end if;
 if not exists(select 1 from public.ia_assistente_politica where id and ativo) then raise exception 'Assistente da plataforma não liberado pelo master'; end if;
 if p_provedor='google' and not public.ia_gemini_liberado(p_org, 'assistente') then raise exception 'Gemini não liberado para esta organização'; end if;
 if not exists(select 1 from public.ia_chaves_plataforma where provedor=p_provedor and ativa and p_modelo=any(modelos)) then raise exception 'Esta IA ou modelo não está disponível'; end if;
 update public.ia_chaves_cliente set ativa=false where org_id=p_org and ativa;
 insert into public.ia_preferencia_org(org_id,provedor,modelo) values(p_org,p_provedor,p_modelo) on conflict(org_id) do update set provedor=excluded.provedor,modelo=excluded.modelo,updated_at=now();
 return public.ia_conexoes_resumo(p_org);
end; $function$
;

CREATE OR REPLACE FUNCTION public.ia_plataforma_reservar(p_org uuid, p_provedor text, p_usuario uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.ia_assistente_politica; limite integer; usada integer; saldo bigint; reserva uuid; v_fonte text:='franquia';
begin
 if not exists(select 1 from public.memberships m join public.organizations o on o.id=m.org_id where m.org_id=p_org and m.user_id=p_usuario and not o.suspensa and not public.teste_encerrado(o.id)) then raise exception 'Acesso negado'; end if;
 select * into p from public.ia_assistente_politica where id;
 if not p.ativo then raise exception 'O assistente da plataforma não está liberado pelo master. Você pode usar sua própria chave.'; end if;
 if p_provedor='google' and not public.ia_gemini_liberado(p_org, 'assistente') then raise exception 'Gemini não liberado para esta organização'; end if;
 if not exists(select 1 from public.ia_chaves_plataforma where provedor=p_provedor and ativa) then raise exception 'Conexão do assistente indisponível'; end if;
 perform pg_advisory_xact_lock(hashtextextended('assistente:'||p_org::text,0));
 limite:=case when p.franquia_ativa then (public.ia_limite_efetivo(p_org,'assistente-ia')->>'limite')::integer else 0 end;
 select count(*) into usada from public.ia_plataforma_reservas where org_id=p_org and fonte='franquia' and estado<>'falha' and created_at>=public.ia_inicio_mes();
 if limite is not null and usada>=limite then
   -- Desativar vendas impede novas compras, preservando créditos já pagos.
   update public.ia_assistente_saldos set saldo=ia_assistente_saldos.saldo-1 where org_id=p_org and ia_assistente_saldos.saldo>0 returning ia_assistente_saldos.saldo into saldo;
   if not found then raise exception 'Franquia do assistente esgotada e sem créditos extras. Use sua própria chave ou adquira um pacote, se disponível.'; end if;
   v_fonte:='pacote';
 end if;
 insert into public.ia_plataforma_reservas(org_id,user_id,provedor,fonte,custo_estimado_centavos) values(p_org,p_usuario,p_provedor,v_fonte,p.custo_credito_centavos) returning id into reserva;
 return reserva;
end; $function$
;

CREATE OR REPLACE FUNCTION public.ia_assistente_comprar_pacote(p_org uuid, p_pacote uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.ia_assistente_pacotes; v uuid;
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador pode comprar créditos.'; end if;
 if not exists(select 1 from public.ia_assistente_politica where id and ativo and pacotes_ativos) then raise exception 'Venda de pacotes não liberada pelo master.'; end if;
 if not exists(select 1 from public.ia_chaves_plataforma c where c.ativa and (c.provedor <> 'google' or public.ia_gemini_liberado(p_org, 'assistente'))) then raise exception 'Nenhuma conexão disponível para usar os créditos'; end if;
 select * into p from public.ia_assistente_pacotes where id=p_pacote and ativo;
 if not found then raise exception 'Pacote indisponível'; end if;
 perform pg_advisory_xact_lock(hashtextextended('compra-ia:'||p_org::text,0));
 select c.id into v from public.ia_assistente_compras c join public.plataforma_cobrancas b on b.id=c.id where c.org_id=p_org and c.pacote_id=p_pacote and not c.creditada and not c.reembolsada and b.status in('rascunho','gerando','pendente','revisao') and b.vencimento>=(now() at time zone 'America/Sao_Paulo')::date and c.created_at>now()-interval '1 day' order by c.created_at desc limit 1;
 if v is not null then return v; end if;
 insert into public.plataforma_cobrancas(org_id,descricao,valor_centavos,vencimento,gateway,created_by,finalidade) values(p_org,'Créditos do assistente: '||p.nome,p.preco_centavos,(now() at time zone 'America/Sao_Paulo')::date+3,'asaas',auth.uid(),'creditos-ia') returning id into v;
 insert into public.ia_assistente_compras(id,org_id,pacote_id,creditos) values(v,p_org,p.id,p.creditos);
 return v;
end; $function$
;

CREATE OR REPLACE FUNCTION public.ia_assistente_resumo(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.ia_assistente_politica; limite integer; usadas integer; saldo bigint;
begin
 if not public.is_member(p_org) then raise exception 'Acesso negado'; end if;
 select * into p from public.ia_assistente_politica where id;
 limite:=case when p.franquia_ativa then (public.ia_limite_efetivo(p_org,'assistente-ia')->>'limite')::integer else 0 end;
 select count(*) into usadas from public.ia_plataforma_reservas where org_id=p_org and fonte='franquia' and estado<>'falha' and created_at>=public.ia_inicio_mes();
 select coalesce(s.saldo,0) into saldo from public.ia_assistente_saldos s where s.org_id=p_org;
 return jsonb_build_object('ativo',p.ativo,'franquia_ativa',p.franquia_ativa,'pacotes_ativos',p.pacotes_ativos and exists(select 1 from public.ia_chaves_plataforma c where c.ativa and (c.provedor <> 'google' or public.ia_gemini_liberado(p_org, 'assistente'))),'limite_mensal',limite,'usadas',usadas,'saldo_extra',coalesce(saldo,0),
 'pacotes',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'nome',c.nome,'creditos',c.creditos,'preco_centavos',c.preco_centavos) order by c.preco_centavos) from public.ia_assistente_pacotes c where c.ativo and p.ativo and p.pacotes_ativos and exists(select 1 from public.ia_chaves_plataforma c where c.ativa and (c.provedor <> 'google' or public.ia_gemini_liberado(p_org, 'assistente')))),'[]'::jsonb));
end; $function$
;

commit;
