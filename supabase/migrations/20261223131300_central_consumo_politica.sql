-- Candidato: amplia a mesma reserva da Central; não modifica cotas dos agentes legados.
begin;
create table licitaflow_central.cota_serializador(id boolean primary key check(id));
insert into licitaflow_central.cota_serializador values(true);
create table licitaflow_central.cota_adicional(
 escopo text not null check(escopo in ('plano','organizacao','empresa','assistente','ferramenta')),
 chave text not null, ferramenta text not null default '',
 dia int check(dia between 0 and 100000), mes int check(mes between 0 and 100000),
 tokens_mes bigint check(tokens_mes between 0 and 1000000000),
 atualizado_em timestamptz not null default now(),
 primary key(escopo,chave,ferramenta),
 check((escopo='ferramenta' and ferramenta in ('oportunidades','edital','precos','pca') and tokens_mes is null)
    or (escopo<>'ferramenta' and ferramenta=''))
);
create table licitaflow_central.cota_auditoria(
 id bigint generated always as identity primary key,
 escopo text not null,chave text not null,ferramenta text not null, operador uuid not null,
 antes jsonb, depois jsonb, em timestamptz not null default now()
);
create table licitaflow_central.cota_ferramentas(
 interacao_id uuid not null references licitaflow_central.interacoes(id),
 assistente_id uuid not null, ferramenta text not null,
 dia date not null, mes date not null,
 primary key(interacao_id,ferramenta)
);
create index central_cota_ferramentas_mes on licitaflow_central.cota_ferramentas(assistente_id,ferramenta,mes);
alter table licitaflow_central.cota_modelo add column plano_observado text,
 add column iniciada_em timestamptz, add column http_status integer check(http_status between 100 and 599);
alter table licitaflow_central.cota_serializador enable row level security;
alter table licitaflow_central.cota_adicional enable row level security;
alter table licitaflow_central.cota_auditoria enable row level security;
alter table licitaflow_central.cota_ferramentas enable row level security;
revoke all on licitaflow_central.cota_serializador,licitaflow_central.cota_adicional,
 licitaflow_central.cota_auditoria,licitaflow_central.cota_ferramentas from public,anon,authenticated,service_role;

-- Reservas e tokens conhecidos em janelas civis de Brasília. Plano não é
-- reatribuído retroativamente se a organização mudar de contrato.
-- Usa CASE explícito para nunca converter texto de plano para UUID.
create function licitaflow_central.cota_modelo_medida(p_escopo text,p_chave text,p_dia date,p_mes date,p_org uuid default null)
returns table(dia bigint,mes bigint,entrada bigint,saida bigint,medicoes bigint,tentativas bigint,retornos bigint)
language sql stable set search_path='' as $$
 select count(*) filter(where i.dia_brasilia=p_dia),count(*),sum(mo.entrada),sum(mo.saida),
  count(*) filter(where mo.entrada is not null and mo.saida is not null),
  count(m.iniciada_em),count(m.http_status)
 from licitaflow_central.cota_modelo m join licitaflow_central.interacoes i on i.id=m.interacao_id
 left join licitaflow_central.modelos_observados mo on mo.interacao_id=m.interacao_id
 where m.mes=p_mes and case p_escopo when 'plano' then m.plano_observado=p_chave and m.org_id=p_org
  when 'organizacao' then i.org_id=p_chave::uuid when 'empresa' then i.empresa_id=p_chave::uuid
  when 'assistente' then i.assistente_id=p_chave::uuid else false end
$$;

create function public.master_central_consumo_limite(p_empresa uuid,p_escopo text,p_ferramenta text,p_dia int,p_mes int,p_tokens bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; pl text; chave_alvo text; f text:=coalesce(p_ferramenta,''); antes jsonb; depois jsonb;
begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if p_escopo is null or p_escopo not in ('plano','organizacao','empresa','assistente','ferramenta')
  or coalesce(p_dia,1) not between 0 and 100000 or coalesce(p_mes,1) not between 0 and 100000
  or coalesce(p_tokens,1) not between 0 and 1000000000
  or (p_escopo='ferramenta' and (f not in ('oportunidades','edital','precos','pca') or p_tokens is not null))
  or (p_escopo<>'ferramenta' and f<>'') then return false; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa;
 if a.id is null then return false; end if;
 select plano into pl from public.organizations where id=a.org_id;
 chave_alvo:=case p_escopo when 'plano' then pl when 'organizacao' then a.org_id::text when 'empresa' then a.empresa_id::text else a.id::text end;
 perform id from licitaflow_central.cota_serializador where id for update;
 select jsonb_build_object('dia',dia,'mes',mes,'tokens_mes',tokens_mes) into antes
  from licitaflow_central.cota_adicional where escopo=p_escopo and chave=chave_alvo and ferramenta=f;
 if p_dia is null and p_mes is null and p_tokens is null then
  delete from licitaflow_central.cota_adicional where escopo=p_escopo and chave=chave_alvo and ferramenta=f;
 else
  depois:=jsonb_build_object('dia',p_dia,'mes',p_mes,'tokens_mes',p_tokens);
  insert into licitaflow_central.cota_adicional(escopo,chave,ferramenta,dia,mes,tokens_mes) values(p_escopo,chave_alvo,f,p_dia,p_mes,p_tokens)
  on conflict(escopo,chave,ferramenta) do update set dia=excluded.dia,mes=excluded.mes,tokens_mes=excluded.tokens_mes,atualizado_em=now();
 end if;
 if antes is distinct from depois then
  insert into licitaflow_central.cota_auditoria(escopo,chave,ferramenta,operador,antes,depois)
   values(p_escopo,chave_alvo,f,auth.uid(),antes,depois);
 end if;
 return true;
end $$;

create function public.master_central_consumo(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a licitaflow_central.assistentes; pl text; prov text; padrao text; modelos text[]; prov_mes int;
 v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; v_mes date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
 empresa_uso record; org_uso bigint; limites jsonb; ferramentas jsonb; avisos jsonb;
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa;
 if a.id is null then return null; end if;
 select plano into pl from public.organizations where id=a.org_id;
 select provedor,modelo,ia_chaves_agentes.modelos,limite_mensal into prov,padrao,modelos,prov_mes from public.ia_chaves_agentes where ativa limit 1;
 select * into empresa_uso from licitaflow_central.cota_modelo_medida('empresa',a.empresa_id::text,v_dia,v_mes);
 select count(*) into org_uso from licitaflow_central.cota_modelo m where m.mes=v_mes and m.org_id=a.org_id and m.provedor=prov;
 with tool as (
  select f, count(x.interacao_id) filter(where x.dia=v_dia) as dia,count(x.interacao_id) as mes
  from unnest(array['oportunidades','edital','precos','pca']) f
  left join licitaflow_central.cota_ferramentas x on x.assistente_id=a.id and x.ferramenta=f and x.mes=v_mes
  group by f
 ), lim as (
  select e.escopo,e.f, c.dia,c.mes,c.tokens_mes,coalesce(u.dia,t.dia,0) usado_dia,coalesce(u.mes,t.mes,0) usado_mes,
    coalesce(u.entrada,0)+coalesce(u.saida,0) usado_tokens
  from (values ('plano',pl,''),('organizacao',a.org_id::text,''),('empresa',a.empresa_id::text,''),('assistente',a.id::text,'')
        union all select 'ferramenta',a.id::text,f from tool) e(escopo,chave,f)
  left join licitaflow_central.cota_adicional c on c.escopo=e.escopo and c.chave=e.chave and c.ferramenta=e.f
  left join lateral licitaflow_central.cota_modelo_medida(e.escopo,e.chave,v_dia,v_mes,a.org_id) u on e.escopo<>'ferramenta'
  left join tool t on t.f=e.f
 )
 select (select jsonb_agg(jsonb_build_object('escopo',escopo,'ferramenta',nullif(f,''),'dia',dia,'mes',mes,'tokens_mes',tokens_mes,
        'uso_dia',usado_dia,'uso_mes',usado_mes) order by escopo,f) from lim),
  (select jsonb_agg(jsonb_build_object('ferramenta',f,'dia',dia,'mes',mes) order by f) from tool),
  (select coalesce(jsonb_agg(jsonb_build_object('escopo',l.escopo,'ferramenta',nullif(l.f,''),'periodo',w.periodo,'uso',w.usado,'limite',w.maximo)), '[]'::jsonb)
   from (select * from lim union all select 'provedor','',null,prov_mes,null,0,org_uso,0) l
   cross join lateral (values('dia',l.usado_dia,l.dia::bigint),('mes',l.usado_mes,l.mes::bigint),('tokens_mes',l.usado_tokens,l.tokens_mes)) w(periodo,usado,maximo)
   where w.maximo is not null and w.usado*10>=w.maximo*8)
 into limites,ferramentas,avisos;
 return jsonb_build_object('plano',pl,'provedor',prov,'modelo_padrao',padrao,'modelos_autorizados',coalesce(modelos,'{}'),
  'limite_provedor_mes',prov_mes,'uso_dia',empresa_uso.dia,'uso_mes',empresa_uso.mes,'uso_org_mes',org_uso,
  'medicoes',empresa_uso.medicoes,'entrada',empresa_uso.entrada,'saida',empresa_uso.saida,
  'tentativas_mes',empresa_uso.tentativas,'retornos_mes',empresa_uso.retornos,
  'limites',limites,'ferramentas',ferramentas,'avisos',avisos);
end $$;
create or replace function public.central_reservar_modelo(p_token text,p_interacao uuid,p_provedor text,p_modelo text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; limite int; plano_atual text; v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; v_mes date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
begin
 if p_provedor is null or p_modelo is null then return false; end if;
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or not exists(
  select 1 from licitaflow_central.interacoes i join licitaflow_central.turnos_motor t on t.interacao_id=i.id
   join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='processada'
  where i.id=p_interacao and i.conector_id=c.id and i.org_id=c.org_id and i.empresa_id=c.empresa_id
    and i.criado_em>now()-interval '2 minutes' and licitaflow_central.pode(c,i.ator_hash,i.ferramenta)
 ) then return false; end if;
 if p_provedor='google' and not public.ia_gemini_liberado(c.org_id,'agentes') then return false; end if;
 perform id from licitaflow_central.cota_serializador where id for update;
 select plano into plano_atual from public.organizations where id=c.org_id;
 if exists(
  select 1 from licitaflow_central.cota_adicional l
  cross join lateral licitaflow_central.cota_modelo_medida(l.escopo,l.chave,v_dia,v_mes,c.org_id) u
  where l.ferramenta='' and case l.escopo when 'plano' then l.chave=plano_atual
    when 'organizacao' then l.chave=c.org_id::text when 'empresa' then l.chave=c.empresa_id::text
    when 'assistente' then l.chave=c.assistente_id::text else false end
  and ((l.dia is not null and u.dia>=l.dia)
    or (l.mes is not null and u.mes>=l.mes)
    or (l.tokens_mes is not null and coalesce(u.entrada,0)+coalesce(u.saida,0)>=l.tokens_mes))
 ) then return false; end if;
 -- Serializa reservas e mudanças na configuração do provedor sem ler a coluna da chave.
 select limite_mensal into limite from public.ia_chaves_agentes
 where provedor=p_provedor and ativa and (p_modelo=any(modelos) or (p_provedor='fila' and p_modelo='fila'))
 for update;
 if limite is null or (select count(*) from licitaflow_central.cota_modelo m where m.org_id=c.org_id and m.provedor=p_provedor and m.mes=v_mes)>=limite
 then return false; end if;
 insert into licitaflow_central.cota_modelo(interacao_id,org_id,provedor,mes,plano_observado)
 values(p_interacao,c.org_id,p_provedor,v_mes,plano_atual) on conflict do nothing;
 return found;
end $$;
create or replace function public.central_selar_leituras(p_token text,p_interacao uuid,p_ferramentas text[],p_operacao text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; i licitaflow_central.interacoes; v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; v_mes date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
begin
 if p_operacao is null or p_operacao not in ('leitura','resposta') or coalesce(cardinality(p_ferramentas),0) not between 1 and 3
    or (select count(distinct f) from unnest(p_ferramentas) f)<>cardinality(p_ferramentas) then return false; end if;
 select * into c from licitaflow_central.conector(p_token);
 select * into i from licitaflow_central.interacoes where id=p_interacao and conector_id=c.id
   and org_id=c.org_id and empresa_id=c.empresa_id and assistente_id=c.assistente_id and criado_em>now()-interval '2 minutes';
 if i.id is null or exists(select 1 from unnest(p_ferramentas) f where not licitaflow_central.leitura_motor(c,i.ator_hash,f))
   then return false; end if;
 perform id from licitaflow_central.cota_serializador where id for update;
 if p_operacao='leitura' and exists(select 1 from licitaflow_central.cota_adicional l
  where l.escopo='ferramenta' and l.chave=c.assistente_id::text and l.ferramenta=any(p_ferramentas)
  and ((l.dia is not null and (select count(*) from licitaflow_central.cota_ferramentas u where u.assistente_id=c.assistente_id and u.ferramenta=l.ferramenta and u.dia=v_dia)>=l.dia)
    or (l.mes is not null and (select count(*) from licitaflow_central.cota_ferramentas u where u.assistente_id=c.assistente_id and u.ferramenta=l.ferramenta and u.mes=v_mes)>=l.mes))) then return false; end if;
 update licitaflow_central.turnos_motor set ferramentas=p_ferramentas where interacao_id=i.id and cardinality(ferramentas)=0;
 if not found then return false; end if;
 if p_operacao='leitura' then
   insert into licitaflow_central.cota_ferramentas(interacao_id,assistente_id,ferramenta,dia,mes)
    select i.id,c.assistente_id,f,v_dia,v_mes from unnest(p_ferramentas) f;
 end if;
 return true;
end $$;


-- Tentativa = executor admitiu o envio. HTTP prova retorno, não cobrança.
create function public.central_modelo_transporte(p_token text,p_interacao uuid,p_fase text,p_http int default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or p_fase is null or p_fase not in ('iniciar','retorno') then return false; end if;
 if p_fase='iniciar' and p_http is null then
  update licitaflow_central.cota_modelo m set iniciada_em=now() from licitaflow_central.interacoes i
  where m.interacao_id=p_interacao and i.id=m.interacao_id and i.conector_id=c.id and i.org_id=c.org_id
    and i.empresa_id=c.empresa_id and i.assistente_id=c.assistente_id and m.iniciada_em is null
    and m.criado_em>now()-interval '2 minutes' and licitaflow_central.pode(c,i.ator_hash,i.ferramenta);
  return found;
 elsif p_fase='retorno' and p_http between 100 and 599 then
  update licitaflow_central.cota_modelo m set http_status=p_http from licitaflow_central.interacoes i
  where m.interacao_id=p_interacao and i.id=m.interacao_id and i.conector_id=c.id and i.org_id=c.org_id
    and i.empresa_id=c.empresa_id and i.assistente_id=c.assistente_id and m.iniciada_em is not null and m.http_status is null
    and m.criado_em>now()-interval '5 minutes';
  return found;
 end if;
 return false;
end $$;
revoke all on function licitaflow_central.cota_modelo_medida(text,text,date,date,uuid),
 public.master_central_consumo(uuid),public.master_central_consumo_limite(uuid,text,text,int,int,bigint),
 public.central_modelo_transporte(text,uuid,text,int) from public,anon,authenticated,service_role;
grant execute on function public.master_central_consumo(uuid),public.master_central_consumo_limite(uuid,text,text,int,int,bigint) to authenticated;
grant execute on function public.central_modelo_transporte(text,uuid,text,int) to anon;
commit;
