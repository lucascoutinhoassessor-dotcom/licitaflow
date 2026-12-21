-- Isolated candidate only. Preserve the existing context store, with a new safe format.
begin;
alter table licitaflow_central.interacoes add column ordem_memoria bigint generated always as identity;
alter table licitaflow_central.contextos add column ordem_memoria bigint not null default 0;
alter table licitaflow_central.turnos_motor add column memoria_segura boolean not null default false;

create function licitaflow_central.filtros_memoria(f text,a jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(k,v),'{}'::jsonb)
 from jsonb_each(case when jsonb_typeof(a)='object' then a else '{}'::jsonb end) e(k,v)
 where case k
 when 'uf' then f in ('oportunidades','precos','pca') and jsonb_typeof(v)='string' and (v #>> '{}')=any(string_to_array('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO',' '))
 when 'esfera' then f in ('oportunidades','pca') and v in ('"F"','"E"','"M"','"D"')
 when 'dia' then f='oportunidades' and v in ('0','1','2','3','4')
 when 'modalidade' then f in ('oportunidades','precos') and (v::text) ~ '^([1-9]|1[0-3])$'
 when 'min' then f='oportunidades' and case when jsonb_typeof(v)='number' then (v::text)::numeric between 0 and 1000000000000 else false end
 when 'ano' then f='pca' and v::text ~ '^(202[1-9]|20[3-9][0-9])$'
 when 'posicao' then f='edital' and v in ('1','2','3')
 when 'tipo' then f='precos' and v in ('"catmat"','"catser"','"pdm"')
 when 'analise' then f='precos' and v in ('"fornecedor"','"marca"','"orgao"')
 when 'codigo' then f='precos' and jsonb_typeof(v)='string' and (v #>> '{}') ~ '^[1-9][0-9]{1,9}$'
 when 'de' then f='precos' and jsonb_typeof(v)='string' and (v #>> '{}') ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
 when 'ate' then f='precos' and jsonb_typeof(v)='string' and (v #>> '{}') ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
 when 'requer_termo' then f in ('oportunidades','pca') and v='true'::jsonb
 when 'requer_municipio' then f in ('oportunidades','precos') and v='true'::jsonb
 else false end
$$;

create function licitaflow_central.referencias_memoria(a jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(v order by n),'[]'::jsonb)
 from (select v,n from jsonb_array_elements(case when jsonb_typeof(a)='array' then a else '[]'::jsonb end)
 with ordinality e(v,n) where jsonb_typeof(v)='string' and (v #>> '{}') ~ '^[0-9]{14}-1-[0-9]{1,12}/20[0-9]{2}$'
 order by n limit 3) x
$$;

create function licitaflow_central.projetar_memoria(c licitaflow_central.conectores, ator text, d jsonb, em bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare f text; a jsonb; t jsonb; fs jsonb:='{}'; ss jsonb:='{}'; itens jsonb:='[]'; ultima text; pode_edital boolean;
begin
 if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>6000 then return null; end if;
 pode_edital:=licitaflow_central.leitura_motor(c,ator,'edital');
 if pode_edital then itens:=licitaflow_central.referencias_memoria(d->'itens');end if;
 foreach f in array array['oportunidades','precos','pca','edital'] loop
   if not licitaflow_central.leitura_motor(c,ator,f) then continue; end if;
   a:=d->'filtros'->f;
   if jsonb_typeof(a)='object' then fs:=fs||jsonb_build_object(f,licitaflow_central.filtros_memoria(f,a));end if;
   t:=d->'salvos'->f;
   if jsonb_typeof(t->'args')='object' then
     ss:=ss||jsonb_build_object(f,jsonb_build_object('em',em,'args',licitaflow_central.filtros_memoria(f,t->'args'),
       'itens',case when pode_edital and f='oportunidades' then licitaflow_central.referencias_memoria(t->'itens') else '[]'::jsonb end));
   end if;
   if d->>'ultima'=f and (fs ? f) then ultima:=f;end if;
 end loop;
 return jsonb_build_object('em',em,'filtros',fs,'itens',itens,'ultima',ultima,'salvos',ss);
end $$;

revoke all on function licitaflow_central.filtros_memoria(text,jsonb), licitaflow_central.referencias_memoria(jsonb), licitaflow_central.projetar_memoria(licitaflow_central.conectores,text,jsonb,bigint) from public, anon, authenticated, service_role;

create or replace function public.central_memoria(p_token text,p_interacao uuid,p_acao text,p_dados jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; i licitaflow_central.interacoes; p licitaflow_central.participantes; d jsonb; anterior jsonb;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null then return null; end if;
 perform 1 from licitaflow_central.conectores x where x.id=c.id and x.revogado_em is null and x.expira_em>now() for share;
 if not found then return null; end if;
 select * into i from licitaflow_central.interacoes
 where id=p_interacao and conector_id=c.id and org_id=c.org_id and empresa_id=c.empresa_id and assistente_id=c.assistente_id
   and criado_em>now()-interval '2 minutes';
 if not found or not licitaflow_central.leitura_motor(c,i.ator_hash,i.ferramenta) then return null;end if;
 select * into p from licitaflow_central.participantes where conector_id=c.id
   and identificador_hash=i.ator_hash and revogado_em is null for share;
 if p.user_id is null then return null; end if;
 if p_acao='ler' then
   select licitaflow_central.projetar_memoria(c,i.ator_hash,x.dados,(extract(epoch from j.criado_em)*1000)::bigint)
   into d from licitaflow_central.contextos x join licitaflow_central.interacoes j on j.id=x.turno and j.conector_id=c.id
   where x.conector_id=c.id and x.usuario=p.user_id and x.ator=i.ator_hash and x.expira>now() and x.ordem_memoria>0 and x.ordem_memoria<i.ordem_memoria;
   return d;
 elsif p_acao='preparar' then
   -- References on a turn without a catalog query may only be carried from its
   -- own prior live scope, never supplied afresh by the current message/model.
   d:=licitaflow_central.projetar_memoria(c,i.ator_hash,p_dados,(extract(epoch from i.criado_em)*1000)::bigint);
   if d is not null and not exists(select 1 from licitaflow_central.turnos_motor t join licitaflow_central.marcos m on m.interacao_id=t.interacao_id
     where t.interacao_id=i.id and 'oportunidades'=any(t.ferramentas) and m.fase='consulta_executada') then
     select licitaflow_central.projetar_memoria(c,i.ator_hash,x.dados,(extract(epoch from i.criado_em)*1000)::bigint)
     into anterior from licitaflow_central.contextos x where x.conector_id=c.id and x.usuario=p.user_id and x.ator=i.ator_hash
      and x.expira>now() and x.ordem_memoria>0 and x.ordem_memoria<i.ordem_memoria;
     if d->'itens' is distinct from anterior->'itens' and d->'itens' is distinct from anterior->'salvos'->'oportunidades'->'itens' then d:=jsonb_set(d,'{itens}','[]'::jsonb);end if;
     if d->'salvos' ? 'oportunidades' then
       if d->'salvos'->'oportunidades'->'itens' is distinct from anterior->'salvos'->'oportunidades'->'itens' then d:=jsonb_set(d,'{salvos,oportunidades,itens}','[]'::jsonb);end if;
     end if;
   end if;
   if d is null then return null;end if;
   update licitaflow_central.turnos_motor set pendente=d,memoria_segura=true where interacao_id=i.id and not memoria_segura;
   if found then return 'true'::jsonb; end if;
 elsif p_acao='confirmar' and exists(select 1 from licitaflow_central.marcos m where m.interacao_id=i.id
   and ((p.painel and m.fase='resposta_gerada') or (not p.painel and m.fase='envio_aceito'))) then
   select pendente into d from licitaflow_central.turnos_motor where interacao_id=i.id and memoria_segura for update;
   d:=licitaflow_central.projetar_memoria(c,i.ator_hash,d,(extract(epoch from i.criado_em)*1000)::bigint);
   if d is not null then
     insert into licitaflow_central.contextos as x(conector_id,usuario,ator,turno,dados,expira,ordem_memoria)
      values(c.id,p.user_id,i.ator_hash,i.id,d,i.criado_em+interval '24 hours',i.ordem_memoria)
      on conflict(conector_id,usuario,ator) do update set dados=excluded.dados,turno=excluded.turno,
      expira=case when x.expira<=now() then excluded.expira else x.expira end,
      ordem_memoria=excluded.ordem_memoria where x.ordem_memoria<excluded.ordem_memoria;
     update licitaflow_central.turnos_motor set pendente=null where interacao_id=i.id;
   end if;
   return 'true'::jsonb;
 end if;
 return null;
end $$;

create or replace function licitaflow_central.apagar_contexto()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='participantes' then
   delete from licitaflow_central.contextos where conector_id=old.conector_id and usuario=old.user_id;
   update licitaflow_central.turnos_motor t set pendente=null,memoria_segura=true from licitaflow_central.interacoes i
   where t.interacao_id=i.id and i.conector_id=old.conector_id and i.ator_hash=old.identificador_hash and i.criado_em>now()-interval '2 minutes';
 elsif tg_table_name='conectores' then
   delete from licitaflow_central.contextos where conector_id=old.id;
   update licitaflow_central.turnos_motor t set pendente=null,memoria_segura=true from licitaflow_central.interacoes i
   where t.interacao_id=i.id and i.conector_id=old.id and i.criado_em>now()-interval '2 minutes';
 elsif tg_table_name='memberships' then
   delete from licitaflow_central.contextos x using licitaflow_central.conectores c where x.conector_id=c.id and c.org_id=old.org_id and x.usuario=old.user_id;
   update licitaflow_central.turnos_motor t set pendente=null,memoria_segura=true
   from licitaflow_central.interacoes i join licitaflow_central.participantes p
   on p.conector_id=i.conector_id and p.identificador_hash=i.ator_hash
   where t.interacao_id=i.id and i.org_id=old.org_id and p.user_id=old.user_id and i.criado_em>now()-interval '2 minutes';
 else
   delete from licitaflow_central.contextos x using licitaflow_central.conectores c where x.conector_id=c.id and c.assistente_id=old.id;
   update licitaflow_central.turnos_motor t set pendente=null,memoria_segura=true from licitaflow_central.interacoes i
   where t.interacao_id=i.id and i.assistente_id=old.id and i.criado_em>now()-interval '2 minutes';
 end if;
 return null;
end $$;

-- Legacy unstructured snapshots cannot be carried into the new format.
update licitaflow_central.contextos set dados='{}'::jsonb,expira=least(expira,now()) where ordem_memoria=0;
update licitaflow_central.turnos_motor set pendente=null where not memoria_segura and pendente is not null;

commit;
