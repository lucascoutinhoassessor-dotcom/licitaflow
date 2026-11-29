begin;
create table public.mercados_modulos (
 id text primary key check(id ~ '^[a-z0-9-]{2,40}$'), nome text not null check(length(nome) between 3 and 100),
 descricao text not null default '', termos text not null check(length(termos) between 3 and 300),
 incluso boolean not null default false, ativo boolean not null default false, venda_ativa boolean not null default false,
 preco_centavos integer check(preco_centavos between 100 and 10000000), dias integer not null default 30 check(dias between 1 and 366),
 updated_at timestamptz not null default now(), check(not venda_ativa or (ativo and not incluso and preco_centavos is not null))
);
create table public.mercados_acessos (
 org_id uuid not null references public.organizations(id) on delete cascade, modulo text not null references public.mercados_modulos(id),
 valido_ate timestamptz not null, primary key(org_id,modulo)
);
create table public.mercados_compras (
 id uuid primary key references public.plataforma_cobrancas(id), org_id uuid not null references public.organizations(id),
 modulo text not null references public.mercados_modulos(id), dias integer not null, valor_centavos integer not null,
 valido_ate timestamptz, estornada boolean not null default false, created_at timestamptz not null default now()
);
create index mercados_compras_acesso on public.mercados_compras(org_id,modulo,valido_ate) where not estornada;
create table public.mercados_fontes (
 id text primary key check(id ~ '^[a-z0-9-]{2,80}$'), modulo text not null references public.mercados_modulos(id), nome text not null,
 tipo text not null check(tipo in('caixa','json')), url text check(url like 'https://%'), ativo boolean not null default false,
 ultima_tentativa timestamptz, ultima_coleta timestamptz, registros integer not null default 0, erro text,
 check(tipo<>'json' or url is not null)
);
create index mercados_fontes_fila on public.mercados_fontes(ultima_coleta,id) where ativo;
alter table public.plataforma_cobrancas drop constraint plataforma_cobrancas_finalidade_check;
alter table public.plataforma_cobrancas add constraint plataforma_cobrancas_finalidade_check check(finalidade in('geral','creditos-ia','modulo'));

alter table public.mercados_modulos enable row level security;
alter table public.mercados_acessos enable row level security;
alter table public.mercados_compras enable row level security;
alter table public.mercados_fontes enable row level security;
revoke all on public.mercados_modulos,public.mercados_acessos,public.mercados_compras,public.mercados_fontes from anon,authenticated;
grant all on public.mercados_modulos,public.mercados_acessos,public.mercados_compras,public.mercados_fontes to service_role;
create trigger mercados_modulos_audit after insert or update on public.mercados_modulos for each row execute function public.auditar_administracao();
create trigger mercados_acessos_audit after insert or update or delete on public.mercados_acessos for each row execute function public.auditar_administracao();
create trigger mercados_fontes_audit after insert or update on public.mercados_fontes for each row execute function public.auditar_administracao();

create function public.mercado_autorizado(p_org uuid,p_modulo text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and public.is_member(p_org) and exists(select 1 from public.organizations where id=p_org and not suspensa and not public.teste_encerrado(p_org))
 and exists(select 1 from public.mercados_modulos where id=p_modulo and ativo)
 and (exists(select 1 from public.mercados_modulos where id=p_modulo and incluso) or exists(select 1 from public.mercados_acessos where org_id=p_org and modulo=p_modulo and valido_ate>now())
 or exists(select 1 from public.mercados_compras where org_id=p_org and modulo=p_modulo and not estornada and valido_ate>now()));
$$;
create function public.mercados_catalogo(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_member(p_org) then raise exception 'Acesso negado'; end if;
 return coalesce((select jsonb_agg(to_jsonb(m)||jsonb_build_object('acesso',public.mercado_autorizado(p_org,m.id),'fontes',(select coalesce(jsonb_agg(jsonb_build_object('nome',f.nome,'ultima_coleta',f.ultima_coleta,'registros',f.registros,'erro',f.erro)),'[]') from public.mercados_fontes f where f.modulo=m.id and f.ativo)) order by m.nome) from public.mercados_modulos m where m.ativo),'[]');
end; $$;
create function public.mercado_contexto(p_org uuid,p_modulo text) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.mercado_autorizado(p_org,p_modulo) then raise exception 'Módulo não contratado ou acesso encerrado'; end if;
 return (select to_jsonb(m) from public.mercados_modulos m where id=p_modulo);
end; $$;
create function public.admin_mercados() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 return jsonb_build_object('modulos',(select coalesce(jsonb_agg(to_jsonb(m) order by nome),'[]') from public.mercados_modulos m),
 'acessos',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from public.mercados_acessos a),
 'fontes',(select coalesce(jsonb_agg(to_jsonb(f) order by nome),'[]') from public.mercados_fontes f));
end; $$;
create function public.admin_salvar_mercado(p_dados jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 insert into public.mercados_modulos(id,nome,descricao,termos,ativo,venda_ativa,preco_centavos,dias)
 values(p_dados->>'id',p_dados->>'nome',coalesce(p_dados->>'descricao',''),p_dados->>'termos',coalesce((p_dados->>'ativo')::boolean,false),coalesce((p_dados->>'venda_ativa')::boolean,false),nullif(p_dados->>'preco_centavos','')::integer,coalesce((p_dados->>'dias')::integer,30))
 on conflict(id) do update set nome=excluded.nome,descricao=excluded.descricao,termos=excluded.termos,ativo=excluded.ativo,venda_ativa=excluded.venda_ativa,preco_centavos=excluded.preco_centavos,dias=excluded.dias,updated_at=now();
end; $$;
create function public.admin_acesso_mercado(p_org uuid,p_modulo text,p_dias integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 if p_dias<0 or p_dias>3660 then raise exception 'Período inválido'; end if;
 insert into public.mercados_acessos values(p_org,p_modulo,now()+make_interval(days=>p_dias)) on conflict(org_id,modulo) do update set valido_ate=excluded.valido_ate;
end; $$;
create function public.admin_fonte_mercado(p_dados jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.exigir_admin();
 if p_dados->>'tipo'<>'json' then raise exception 'Somente conectores JSON podem ser cadastrados aqui'; end if;
 insert into public.mercados_fontes(id,modulo,nome,tipo,url,ativo) values(p_dados->>'id',p_dados->>'modulo',p_dados->>'nome','json',p_dados->>'url',coalesce((p_dados->>'ativo')::boolean,false))
 on conflict(id) do update set nome=excluded.nome,url=excluded.url,ativo=excluded.ativo,modulo=excluded.modulo;
end; $$;
create function public.mercado_comprar(p_org uuid,p_modulo text) returns uuid language plpgsql security definer set search_path='' as $$
declare m public.mercados_modulos; v uuid;
begin
 if not public.is_member(p_org) or not public.has_role(p_org,array['owner','admin']) then raise exception 'Somente dono ou administrador pode contratar'; end if;
 if not exists(select 1 from public.organizations where id=p_org and not suspensa and not public.teste_encerrado(p_org)) then raise exception 'Conta suspensa'; end if;
 select * into m from public.mercados_modulos where id=p_modulo and ativo and venda_ativa and preco_centavos is not null;
 if not found then raise exception 'Venda não habilitada pelo master'; end if;
 perform pg_advisory_xact_lock(hashtextextended('mercado:'||p_org::text||':'||p_modulo,0));
 select c.id into v from public.mercados_compras c join public.plataforma_cobrancas b on b.id=c.id where c.org_id=p_org and c.modulo=p_modulo and c.valido_ate is null and not c.estornada and b.status in('rascunho','gerando','pendente','revisao') and b.vencimento>=(now() at time zone 'America/Sao_Paulo')::date order by c.created_at desc limit 1;
 if v is not null then return v; end if;
 insert into public.plataforma_cobrancas(org_id,descricao,valor_centavos,vencimento,gateway,created_by,finalidade) values(p_org,'Módulo '||m.nome||' · '||m.dias||' dias',m.preco_centavos,(now() at time zone 'America/Sao_Paulo')::date+3,'asaas',auth.uid(),'modulo') returning id into v;
 insert into public.mercados_compras(id,org_id,modulo,dias,valor_centavos) values(v,p_org,p_modulo,m.dias,m.preco_centavos);
 return v;
end; $$;
create function public.processar_mercado_pagamento(p_evento text,p_pagamento jsonb,p_producao boolean) returns text language plpgsql security definer set search_path='' as $$
declare v uuid; c public.mercados_compras; b public.plataforma_cobrancas; inicio timestamptz;
begin
 if not p_producao then return 'sandbox ignorado'; end if;
 if coalesce(p_pagamento->>'externalReference','') !~ '^mod:[0-9a-f-]{36}$' then return 'referência inválida'; end if;
 v=substring(p_pagamento->>'externalReference' from 5)::uuid;
 select * into c from public.mercados_compras where id=v;
 if found then perform pg_advisory_xact_lock(hashtextextended('mercado-pago:'||c.org_id::text||':'||c.modulo,0)); end if;
 select * into c from public.mercados_compras where id=v for update;
 if not found then return 'compra desconhecida'; end if;
 select * into b from public.plataforma_cobrancas where id=v for update;
 if b.finalidade<>'modulo' or b.gateway<>'asaas' or b.gateway_id is null or b.gateway_id is distinct from p_pagamento->>'paymentLink' then return 'pagamento divergente'; end if;
 if p_evento like '%REFUND%' or p_evento like '%CHARGEBACK%' then
  update public.mercados_compras set estornada=true where id=v;
  update public.plataforma_cobrancas set status='revisao' where id=v; return 'acesso da compra revogado';
 end if;
 if c.estornada or c.valido_ate is not null then return 'já processado'; end if;
 if coalesce(p_pagamento->>'status','') not in('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') or coalesce(round((p_pagamento->>'value')::numeric*100),-1)<>c.valor_centavos then return 'pagamento não confirmado'; end if;
 select greatest(now(),coalesce(max(valido_ate),now())) into inicio from public.mercados_compras where org_id=c.org_id and modulo=c.modulo and not estornada;
 update public.mercados_compras set valido_ate=inicio+make_interval(days=>c.dias) where id=v;
 update public.plataforma_cobrancas set status='paga',confirmado_em=now() where id=v; return 'módulo liberado';
end; $$;
-- O navegador não acessa tabelas nem fontes diretamente: somente catálogo e contexto validado.
revoke all on function public.mercado_autorizado(uuid,text),public.mercados_catalogo(uuid),public.mercado_contexto(uuid,text),public.admin_mercados(),public.admin_salvar_mercado(jsonb),public.admin_acesso_mercado(uuid,text,integer),public.admin_fonte_mercado(jsonb),public.mercado_comprar(uuid,text),public.processar_mercado_pagamento(text,jsonb,boolean) from public,anon;
grant execute on function public.mercado_autorizado(uuid,text),public.mercados_catalogo(uuid),public.mercado_contexto(uuid,text),public.admin_mercados(),public.admin_salvar_mercado(jsonb),public.admin_acesso_mercado(uuid,text,integer),public.admin_fonte_mercado(jsonb),public.mercado_comprar(uuid,text) to authenticated;
revoke all on function public.processar_mercado_pagamento(text,jsonb,boolean) from authenticated;
grant execute on function public.processar_mercado_pagamento(text,jsonb,boolean) to service_role;
insert into public.mercados_modulos(id,nome,descricao,termos) values
 ('imoveis','Casas e imóveis','Imóveis de fontes públicas e anúncios autorizados.','imovel;imoveis;casa;apartamento;terreno'),
 ('logistica-reversa','Logística reversa','Coleta, retorno, reciclagem e destinação de materiais.','logistica reversa;reciclagem;residuos;eletroeletronicos'),
 ('leiloes-judiciais','Leilões judiciais','Oportunidades vinculadas a processos judiciais; consulte o edital de origem.','leilao judicial;hasta publica;alienacao judicial'),
 ('leiloes-extrajudiciais','Leilões extrajudiciais','Leilões e alienações fora de processos judiciais.','leilao extrajudicial;alienacao fiduciaria;leilao de imoveis');
insert into public.mercados_fontes(id,modulo,nome,tipo,url,ativo)
 select 'caixa-'||lower(uf),'imoveis','CAIXA · '||uf,'caixa','https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_'||uf||'.csv',true
 from unnest(string_to_array('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO',' ')) uf;
insert into public.mercados_modulos(id,nome,descricao,termos,ativo,incluso) values('veiculos','Veículos','Veículos e frotas na busca existente.','veiculo;automovel;caminhao;motocicleta;frota',true,true);
-- Reserva atômica: no máximo uma fonte por rodada; cada lista é renovada diariamente.
create function public.mercados_retirar_fonte() returns jsonb language sql security definer set search_path='' as $$
 with candidata as (select f.id from public.mercados_fontes f join public.mercados_modulos m on m.id=f.modulo
 where f.ativo and m.ativo and (f.ultima_coleta is null or f.ultima_coleta<now()-interval '1 day')
 and (f.ultima_tentativa is null or f.ultima_tentativa<now()-interval '10 minutes') order by f.ultima_coleta nulls first,f.id for update of f skip locked limit 1),
 reservada as (update public.mercados_fontes f set ultima_tentativa=now() from candidata c where f.id=c.id returning f.*)
 select to_jsonb(r) from reservada r;
$$;
revoke all on function public.mercados_retirar_fonte() from public,anon,authenticated;
grant execute on function public.mercados_retirar_fonte() to service_role;

commit;
