begin;
-- Credenciais e liberação dos agentes são independentes do robô e das chaves dos clientes.
create table public.ia_chaves_agentes (like public.ia_chaves_plataforma including all);
alter table public.ia_chaves_agentes enable row level security;
revoke all on public.ia_chaves_agentes from anon,authenticated;
grant select,insert,update,delete on public.ia_chaves_agentes to service_role;
create unique index ia_agentes_unica_ativa on public.ia_chaves_agentes((true)) where ativa;

create table public.ia_assistente_politica (
 id boolean primary key default true check(id), ativo boolean not null default false,
 franquia_ativa boolean not null default true, pacotes_ativos boolean not null default false,
 custo_credito_centavos numeric(12,4) check(custo_credito_centavos>=0), updated_at timestamptz not null default now()
);
insert into public.ia_assistente_politica(id) values(true);
create table public.ia_assistente_pacotes (
 id uuid primary key default gen_random_uuid(), nome text not null check(length(trim(nome)) between 3 and 80),
 creditos integer not null check(creditos between 1 and 1000000),
 preco_centavos integer not null check(preco_centavos between 100 and 100000000),
 ativo boolean not null default false, updated_at timestamptz not null default now()
);
create table public.ia_assistente_saldos (
 org_id uuid primary key references public.organizations(id) on delete cascade, saldo bigint not null default 0
);
alter table public.plataforma_cobrancas add column finalidade text not null default 'geral' check(finalidade in('geral','creditos-ia'));
create table public.ia_assistente_compras (
 id uuid primary key references public.plataforma_cobrancas(id) on delete restrict,
 org_id uuid not null references public.organizations(id), pacote_id uuid not null references public.ia_assistente_pacotes(id),
 creditos integer not null check(creditos>0), creditada boolean not null default false,
 reembolsada boolean not null default false, estorno_centavos integer not null default 0,
 creditos_estornados integer not null default 0, created_at timestamptz not null default now()
);
alter table public.ia_plataforma_reservas add column fonte text not null default 'franquia' check(fonte in('franquia','pacote'));
alter table public.ia_plataforma_reservas add column custo_estimado_centavos numeric(12,4);
create index ia_assistente_compras_org on public.ia_assistente_compras(org_id);
create index ia_assistente_cota_org on public.ia_plataforma_reservas(org_id,created_at) where fonte='franquia' and estado<>'falha';

alter table public.ia_assistente_politica enable row level security;
alter table public.ia_assistente_pacotes enable row level security;
alter table public.ia_assistente_saldos enable row level security;
alter table public.ia_assistente_compras enable row level security;
revoke all on public.ia_assistente_politica,public.ia_assistente_pacotes,public.ia_assistente_saldos,public.ia_assistente_compras from anon,authenticated;
grant select,insert,update,delete on public.ia_assistente_politica,public.ia_assistente_pacotes,public.ia_assistente_saldos,public.ia_assistente_compras to service_role;
grant select,update on public.ia_assistente_politica to authenticated;
grant select,insert,update on public.ia_assistente_pacotes to authenticated;
create policy politica_master on public.ia_assistente_politica for all to authenticated using(public.is_platform_admin()) with check(public.is_platform_admin());
create policy pacotes_master on public.ia_assistente_pacotes for all to authenticated using(public.is_platform_admin()) with check(public.is_platform_admin());
create trigger ia_politica_audit after update on public.ia_assistente_politica for each row execute function public.auditar_administracao();
create trigger ia_pacotes_audit after insert or update on public.ia_assistente_pacotes for each row execute function public.auditar_administracao();

create function public.ia_assistente_validar_liberacao() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.ativo and not exists(select 1 from public.ia_chaves_plataforma where ativa) then raise exception 'Cadastre e teste uma conexão do assistente antes de liberar o uso.'; end if;
 return new;
end; $$;
create trigger ia_assistente_liberacao before update on public.ia_assistente_politica for each row execute function public.ia_assistente_validar_liberacao();

create or replace function public.ia_usos_mes(p_org uuid,p_agente text) returns integer language sql stable security definer set search_path='' as $$
 select case when p_agente='assistente-ia' then
 (select count(*)::integer from public.ia_plataforma_reservas where org_id=p_org and fonte='franquia' and estado<>'falha' and created_at>=public.ia_inicio_mes())
 else (select count(*)::integer from public.ia_uso where org_id=p_org and agente=p_agente and nova and provedor='licitaforce' and created_at>=public.ia_inicio_mes()) end
$$;

create function public.ia_assistente_resumo(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.ia_assistente_politica; limite integer; usadas integer; saldo bigint;
begin
 if not public.is_member(p_org) then raise exception 'Acesso negado'; end if;
 select * into p from public.ia_assistente_politica where id;
 limite:=case when p.franquia_ativa then (public.ia_limite_efetivo(p_org,'assistente-ia')->>'limite')::integer else 0 end;
 select count(*) into usadas from public.ia_plataforma_reservas where org_id=p_org and fonte='franquia' and estado<>'falha' and created_at>=public.ia_inicio_mes();
 select coalesce(s.saldo,0) into saldo from public.ia_assistente_saldos s where s.org_id=p_org;
 return jsonb_build_object('ativo',p.ativo,'franquia_ativa',p.franquia_ativa,'pacotes_ativos',p.pacotes_ativos,'limite_mensal',limite,'usadas',usadas,'saldo_extra',coalesce(saldo,0),
 'pacotes',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'nome',c.nome,'creditos',c.creditos,'preco_centavos',c.preco_centavos) order by c.preco_centavos) from public.ia_assistente_pacotes c where c.ativo and p.ativo and p.pacotes_ativos),'[]'::jsonb));
end; $$;

create or replace function public.ia_plataforma_reservar(p_org uuid,p_provedor text,p_usuario uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.ia_assistente_politica; limite integer; usada integer; saldo bigint; reserva uuid; v_fonte text:='franquia';
begin
 if not exists(select 1 from public.memberships m join public.organizations o on o.id=m.org_id where m.org_id=p_org and m.user_id=p_usuario and not o.suspensa and not public.teste_encerrado(o.id)) then raise exception 'Acesso negado'; end if;
 select * into p from public.ia_assistente_politica where id;
 if not p.ativo then raise exception 'O assistente da plataforma não está liberado pelo master. Você pode usar sua própria chave.'; end if;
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
end; $$;

create function public.ia_assistente_finalizar(p_id uuid,p_estado text) returns void language plpgsql security definer set search_path='' as $$
declare r public.ia_plataforma_reservas;
begin
 if p_estado not in('concluida','falha') then raise exception 'Estado inválido'; end if;
 select * into r from public.ia_plataforma_reservas where id=p_id for update;
 if not found then raise exception 'Reserva não encontrada'; end if;
 if r.estado<>'reservada' then return; end if;
 if p_estado='falha' and r.fonte='pacote' then update public.ia_assistente_saldos set saldo=saldo+1 where org_id=r.org_id; end if;
 update public.ia_plataforma_reservas set estado=p_estado where id=p_id;
end; $$;

create or replace function public.ia_conexoes_resumo(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb; uso jsonb;
begin
 uso:=public.ia_assistente_resumo(p_org);
 select coalesce(jsonb_agg(x),'[]'::jsonb) into r from (
 select jsonb_build_object('provedor',c.provedor,'modelo',c.modelo,'final',c.final,'ativa',c.ativa and not exists(select 1 from public.ia_preferencia_org where org_id=p_org),'origem','cliente','updated_at',c.updated_at) x from public.ia_chaves_cliente c where c.org_id=p_org
 union all
 select jsonb_build_object('provedor',c.provedor,'modelo',coalesce(case when e.modelo=any(c.modelos) then e.modelo end,c.modelo),'final','','ativa',e.org_id is not null,'origem','plataforma','modelos',c.modelos,'limite_mensal',uso->'limite_mensal','usadas',uso->'usadas','saldo_extra',uso->'saldo_extra','updated_at',c.updated_at)
 from public.ia_chaves_plataforma c left join public.ia_preferencia_org e on e.org_id=p_org and e.provedor=c.provedor where c.ativa and (uso->>'ativo')::boolean) q;
 return r;
end; $$;

create or replace function public.ia_escolher_plataforma(p_org uuid,p_provedor text,p_modelo text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador altera a IA.'; end if;
 if not exists(select 1 from public.ia_assistente_politica where id and ativo) then raise exception 'Assistente da plataforma não liberado pelo master'; end if;
 if not exists(select 1 from public.ia_chaves_plataforma where provedor=p_provedor and ativa and p_modelo=any(modelos)) then raise exception 'Esta IA ou modelo não está disponível'; end if;
 update public.ia_chaves_cliente set ativa=false where org_id=p_org and ativa;
 insert into public.ia_preferencia_org(org_id,provedor,modelo) values(p_org,p_provedor,p_modelo) on conflict(org_id) do update set provedor=excluded.provedor,modelo=excluded.modelo,updated_at=now();
 return public.ia_conexoes_resumo(p_org);
end; $$;

create function public.ia_assistente_comprar_pacote(p_org uuid,p_pacote uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.ia_assistente_pacotes; v uuid;
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador pode comprar créditos.'; end if;
 if not exists(select 1 from public.ia_assistente_politica where id and ativo and pacotes_ativos) then raise exception 'Venda de pacotes não liberada pelo master.'; end if;
 if not exists(select 1 from public.ia_chaves_plataforma where ativa) then raise exception 'Nenhuma conexão disponível para usar os créditos'; end if;
 select * into p from public.ia_assistente_pacotes where id=p_pacote and ativo;
 if not found then raise exception 'Pacote indisponível'; end if;
 perform pg_advisory_xact_lock(hashtextextended('compra-ia:'||p_org::text,0));
 select c.id into v from public.ia_assistente_compras c join public.plataforma_cobrancas b on b.id=c.id where c.org_id=p_org and c.pacote_id=p_pacote and not c.creditada and not c.reembolsada and b.status in('rascunho','gerando','pendente','revisao') and b.vencimento>=(now() at time zone 'America/Sao_Paulo')::date and c.created_at>now()-interval '1 day' order by c.created_at desc limit 1;
 if v is not null then return v; end if;
 insert into public.plataforma_cobrancas(org_id,descricao,valor_centavos,vencimento,gateway,created_by,finalidade) values(p_org,'Créditos do assistente: '||p.nome,p.preco_centavos,(now() at time zone 'America/Sao_Paulo')::date+3,'asaas',auth.uid(),'creditos-ia') returning id into v;
 insert into public.ia_assistente_compras(id,org_id,pacote_id,creditos) values(v,p_org,p.id,p.creditos);
 return v;
end; $$;

create function public.ia_assistente_compra_autorizada(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ia_assistente_compras c where c.id=p_id and public.is_member(c.org_id) and public.has_role(c.org_id,array['owner','admin']))
$$;

create function public.ia_assistente_creditar_compra() returns trigger language plpgsql security definer set search_path='' as $$
declare c public.ia_assistente_compras;
begin
 if new.finalidade<>'creditos-ia' or new.status<>'paga' then return new; end if;
 perform pg_advisory_xact_lock(hashtextextended('assistente:'||new.org_id::text,0));
 select * into c from public.ia_assistente_compras where id=new.id for update;
 if found and not c.creditada and not c.reembolsada then
   insert into public.ia_assistente_saldos(org_id,saldo) values(c.org_id,c.creditos-c.creditos_estornados) on conflict(org_id) do update set saldo=ia_assistente_saldos.saldo+excluded.saldo;
   update public.ia_assistente_compras set creditada=true where id=c.id;
 end if;
 return new;
end; $$;
create trigger ia_assistente_pagamento after update of status on public.plataforma_cobrancas for each row execute function public.ia_assistente_creditar_compra();

create function public.processar_creditos_ia_pagamento(p_evento text,p_pagamento jsonb,p_producao boolean) returns text language plpgsql security definer set search_path='' as $$
declare b public.plataforma_cobrancas; c public.ia_assistente_compras; v uuid; valor integer; devolvido integer; remover integer;
begin
 if not p_producao then return 'ignorado: créditos de teste não liberam saldo'; end if;
 if coalesce(p_pagamento->>'externalReference','') !~ '^ia:[0-9a-f-]{36}$' then raise exception 'Referência de créditos inválida'; end if;
 v:=substring(p_pagamento->>'externalReference' from 4)::uuid;
 select * into c from public.ia_assistente_compras where id=v;
 if not found then raise exception 'Compra não encontrada'; end if;
 select * into b from public.plataforma_cobrancas where id=v for update;
 valor:=round((p_pagamento->>'value')::numeric*100);
 if b.gateway<>'asaas' or b.gateway_id is null or b.gateway_id<>coalesce(p_pagamento->>'paymentLink','') or b.valor_centavos<>valor then raise exception 'Pagamento não confere com a compra'; end if;
 perform pg_advisory_xact_lock(hashtextextended('assistente:'||c.org_id::text,0));
 select * into c from public.ia_assistente_compras where id=v for update;
 if p_evento in('PAYMENT_REFUNDED','PAYMENT_PARTIALLY_REFUNDED','PAYMENT_CHARGEBACK_REQUESTED','PAYMENT_CHARGEBACK_DISPUTE') then
   if p_evento='PAYMENT_PARTIALLY_REFUNDED' then
     select coalesce(sum(round((x->>'value')::numeric*100)),0)::integer into devolvido from jsonb_array_elements(case when jsonb_typeof(p_pagamento->'refunds')='array' then p_pagamento->'refunds' else '[]'::jsonb end) x where x->>'status'='DONE';
     if devolvido<=0 then return 'estorno parcial aguardando valores concluídos'; end if;
     devolvido:=least(b.valor_centavos,greatest(c.estorno_centavos,devolvido));
   else devolvido:=b.valor_centavos; end if;
   remover:=floor(c.creditos::numeric*devolvido/b.valor_centavos)::integer;
   if c.creditada then update public.ia_assistente_saldos set saldo=saldo-greatest(0,remover-c.creditos_estornados) where org_id=c.org_id; end if;
   update public.ia_assistente_compras set reembolsada=devolvido>=b.valor_centavos,estorno_centavos=devolvido,creditos_estornados=remover where id=v;
   update public.plataforma_cobrancas set status='revisao' where id=v;
   return 'créditos estornados';
 end if;
 if p_evento in('PAYMENT_CONFIRMED','PAYMENT_RECEIVED') and not c.creditada and not c.reembolsada and p_pagamento->>'status' in('RECEIVED','CONFIRMED') then
   update public.plataforma_cobrancas set status='paga',confirmado_em=now() where id=v;
   return 'créditos liberados';
 end if;
 return 'compra de créditos registrada';
end; $$;

create function public.admin_assistente_consumo() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 return coalesce((select jsonb_agg(jsonb_build_object('org_id',o.id,'org',o.nome,'plano',o.plano,
 'franquia',public.ia_limite_efetivo(o.id,'assistente-ia')->'limite',
 'franquia_usada',(select count(*) from public.ia_plataforma_reservas r where r.org_id=o.id and r.fonte='franquia' and r.estado<>'falha' and r.created_at>=public.ia_inicio_mes()),
 'extras_usados',(select count(*) from public.ia_plataforma_reservas r where r.org_id=o.id and r.fonte='pacote' and r.estado<>'falha' and r.created_at>=public.ia_inicio_mes()),
 'saldo_extra',coalesce((select s.saldo from public.ia_assistente_saldos s where s.org_id=o.id),0),
 'custo_estimado_centavos',(select sum(r.custo_estimado_centavos) from public.ia_plataforma_reservas r where r.org_id=o.id and r.estado='concluida' and r.created_at>=public.ia_inicio_mes()),
 'sem_custo_estimado',(select count(*) from public.ia_plataforma_reservas r where r.org_id=o.id and r.estado='concluida' and r.custo_estimado_centavos is null and r.created_at>=public.ia_inicio_mes()),
 'vendas_centavos',coalesce((select sum(b.valor_centavos-c.estorno_centavos) from public.ia_assistente_compras c join public.plataforma_cobrancas b on b.id=c.id where c.org_id=o.id and c.creditada and not c.reembolsada and b.confirmado_em>=public.ia_inicio_mes()),0)) order by o.nome) from public.organizations o),'[]'::jsonb);
end; $$;

revoke execute on function public.ia_assistente_resumo(uuid),public.ia_assistente_comprar_pacote(uuid,uuid),public.ia_assistente_compra_autorizada(uuid),public.ia_assistente_finalizar(uuid,text),public.processar_creditos_ia_pagamento(text,jsonb,boolean),public.admin_assistente_consumo() from public,anon,authenticated;
revoke execute on function public.ia_assistente_creditar_compra() from public,anon,authenticated;
revoke execute on function public.ia_assistente_validar_liberacao() from public,anon,authenticated;
grant execute on function public.ia_assistente_resumo(uuid),public.ia_assistente_comprar_pacote(uuid,uuid),public.ia_assistente_compra_autorizada(uuid) to authenticated;
grant execute on function public.admin_assistente_consumo() to authenticated;
grant execute on function public.ia_assistente_finalizar(uuid,text),public.processar_creditos_ia_pagamento(text,jsonb,boolean) to service_role;
commit;
