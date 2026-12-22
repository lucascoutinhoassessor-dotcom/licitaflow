-- CANDIDATO. Não colocar em supabase/migrations: depende de piloto-whatsapp-individual.sql,
-- que está em produção como 20261221215301 e não faz parte da sequência de migrações do repositório.
-- Não concede nada sozinho: a autorização contínua só nasce de uma ação do Master.
begin;

-- 1. Prazo: até 24 h (como hoje) ou contínua, representada por um vencimento a 100 anos.
--    Assim todas as verificações existentes de validade e revogação seguem valendo sem mudança.
do $$
declare v_regra text;
begin
 select conname into strict v_regra from pg_constraint
 where conrelid='licitaflow_central.piloto_whatsapp_individual'::regclass and contype='c'
  and pg_get_constraintdef(oid) like '%expira%' and pg_get_constraintdef(oid) like '%criado%';
 execute format('alter table licitaflow_central.piloto_whatsapp_individual drop constraint %I',v_regra);
end $$;
alter table licitaflow_central.piloto_whatsapp_individual add constraint piloto_whatsapp_individual_prazo
 check(expira>criado and (expira<=criado+interval '24 hours' or expira>=criado+interval '99 years'));

create function public.master_central_whatsapp_continuo(
 p_org uuid,p_empresa uuid,p_usuario uuid,p_grupo text,p_instancia text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
 -- Reaproveita todas as conferências da autorização temporária, inclusive a de Master.
 if public.master_central_whatsapp_piloto(p_org,p_empresa,p_usuario,p_grupo,p_instancia,true,now()+interval '1 hour') is distinct from true
  then return false; end if;
 update licitaflow_central.piloto_whatsapp_individual set expira=criado+interval '100 years'
  where (grupo,org,empresa,usuario,instancia)=(p_grupo,p_org,p_empresa,p_usuario,p_instancia) and revogado is null;
 return found;
end $$;
revoke all on function public.master_central_whatsapp_continuo(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.master_central_whatsapp_continuo(uuid,uuid,uuid,text,text) to authenticated;

-- 2. Cota: o piloto temporário continua em 3 perguntas por dia. A autorização contínua usa o
--    limite diário que o Master definiu para o assistente da empresa.
-- 3. Memória: produto e município pesquisados podem acompanhar a conversa por até 24 h, só em
--    formato simples e sem sequências numéricas longas. Revogar ou trocar o vínculo apaga tudo.
-- As funções são alteradas a partir da versão instalada; se ela for diferente da esperada, nada muda.
do $$
declare v text; antes text; depois text;
begin
 v:=pg_get_functiondef('public.central_reservar_interacao(text,text,text,text)'::regprocedure);
 antes:='case when c.piloto_whatsapp_revisao is null then a.limite_diario else least(a.limite_diario,3) end';
 depois:='case when c.piloto_whatsapp_revisao is null or c.expira_em>now()+interval ''1 year'' then a.limite_diario else least(a.limite_diario,3) end';
 if (length(v)-length(replace(v,antes,'')))<>length(antes) then raise exception 'Reserva do piloto diferente da esperada'; end if;
 execute replace(v,antes,depois);

 v:=pg_get_functiondef('licitaflow_central.filtros_memoria(text,jsonb)'::regprocedure);
 antes:=' when ''requer_termo'' then';
 depois:=' when ''termo'' then f=''oportunidades'' and licitaflow_central.busca_simples(v)'||chr(10)
  ||' when ''municipio'' then f=''oportunidades'' and licitaflow_central.busca_simples(v)'||chr(10)||antes;
 if (length(v)-length(replace(v,antes,'')))<>length(antes) then raise exception 'Memória diferente da esperada'; end if;
 create function licitaflow_central.busca_simples(v jsonb) returns boolean language sql immutable set search_path='' as $f$
  select jsonb_typeof(v)='string' and (v #>> '{}') ~ '^[[:alnum:]À-ÿ][[:alnum:]À-ÿ .,/()+-]{1,79}$' and (v #>> '{}') !~ '[0-9]{5,}'
 $f$;
 revoke all on function licitaflow_central.busca_simples(jsonb) from public,anon,authenticated,service_role;
 execute replace(v,antes,depois);
end $$;

commit;
