begin;
-- Acrescenta apenas a ferramenta de leitura; nenhuma concessao por padrao.
alter table licitaflow_central.assistentes drop constraint assistentes_ferramentas_check;
alter table licitaflow_central.assistentes add constraint assistentes_ferramentas_check
 check(ferramentas <@ array['oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca','agenda','documentos','metas']);
alter table licitaflow_central.limite_plano drop constraint limite_plano_ferramenta_check;
alter table licitaflow_central.limite_plano add constraint limite_plano_ferramenta_check
 check(ferramenta in ('oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca','agenda','documentos','metas'));
alter table licitaflow_central.leituras_privadas drop constraint leituras_privadas_ferramenta_check;
alter table licitaflow_central.leituras_privadas add constraint leituras_privadas_ferramenta_check
 check(ferramenta in ('certidoes','agenda','processos','documentos','projecoes','radar','metas'));
create or replace function public.master_central_politica(p_empresa uuid,p_plano text,p_ferramenta text,p_usuario uuid,p_ativa boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes;
begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'Acesso negado' using errcode='42501';end if;
 select a0.* into a from licitaflow_central.assistentes a0 join public.organizations o on a0.org_id=o.id and o.plano=p_plano
 where a0.empresa_id=p_empresa for update of a0;
 if not found or p_ativa is null or p_ferramenta is null or p_ferramenta not in
 ('radar','projecoes','metas','oportunidades','precos','pca','certidoes','agenda','processos','documentos','adicionar_funil','tarefa') then return false;end if;
 if p_usuario is null then
   if p_ferramenta='tarefa' then
     if p_ativa then insert into licitaflow_central.tarefa_escrita_plano values(p_plano) on conflict do nothing;
     else delete from licitaflow_central.tarefa_escrita_plano where plano=p_plano; end if;
   elsif p_ativa then insert into licitaflow_central.limite_plano values(p_plano,p_ferramenta) on conflict do nothing;
   else delete from licitaflow_central.limite_plano where plano=p_plano and ferramenta=p_ferramenta; end if;
 elsif not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false;
 elsif p_ferramenta in ('projecoes','radar','metas') then
   insert into licitaflow_central.leituras_privadas(assistente_id,org_id,empresa_id,user_id,ferramenta,autorizado)
    values(a.id,a.org_id,p_empresa,p_usuario,p_ferramenta,p_ativa)
   on conflict(assistente_id,user_id,ferramenta) do update set autorizado=excluded.autorizado,atualizado_em=now();
 elsif p_ferramenta='tarefa' then
   insert into licitaflow_central.tarefa_escrita_pessoa values(a.id,a.org_id,p_empresa,p_usuario,p_ativa)
   on conflict(assistente_id,user_id) do update set autorizado=excluded.autorizado;
 elsif p_ferramenta='adicionar_funil' then
   insert into licitaflow_central.funil_escrita_pessoa values(a.id,a.org_id,p_empresa,p_usuario,p_ativa)
   on conflict(assistente_id,user_id) do update set autorizado=excluded.autorizado;
 else return false;end if;
 insert into licitaflow_central.politica_log(administrador,empresa,plano,usuario,ferramenta,autorizado)
 values(auth.uid(),p_empresa,p_plano,p_usuario,p_ferramenta,p_ativa);
 return true;
end $$;
revoke all on function public.master_central_politica(uuid,text,text,uuid,boolean) from public,anon,service_role;
grant execute on function public.master_central_politica(uuid,text,text,uuid,boolean) to authenticated;



create function public.central_metas_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); instante timestamptz:=now();
 v_dia date:=(instante at time zone 'America/Sao_Paulo')::date; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('ativas','dia','semana','mes') then return null; end if;
 select x.* into a from licitaflow_central.assistentes x
 join public.empresas e on e.id=x.empresa_id and e.org_id=x.org_id and e.ativa
 join public.organizations o on o.id=e.org_id and not o.suspensa and o.plano<>'cancelado'
 join public.memberships m on m.user_id=u and m.org_id=o.id and m.papel in ('owner','admin')
 join licitaflow_central.leituras_privadas p on p.assistente_id=x.id and p.org_id=x.org_id
   and p.empresa_id=e.id and p.user_id=u and p.ferramenta='metas' and p.autorizado
 join licitaflow_central.limite_plano l on l.plano=o.plano and l.ferramenta='metas'
 where x.empresa_id=p_empresa and x.status='ativo' and 'metas'=any(x.ferramentas) and not public.teste_encerrado(o.id)
 for update of x for share of m,e,o,p,l;
 if not found then return null; end if;
 if not coalesce((select c.plano_ativo from public.engajamento_config c where c.id),true) then
   return jsonb_build_object('estado','modulo_desligado');
 end if;
 -- O modulo existente calcula por organizacao e nao tem coluna de filial.
 -- Nunca atribuir resultado agregado a uma das varias empresas desta organizacao.
 if exists(select 1 from public.empresas outro where outro.org_id=a.org_id and outro.id<>p_empresa) then
   return jsonb_build_object('estado','recorte_nao_disponivel');
 end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso where assistente_id=a.id and dia=v_dia)
   +(select count(*) from licitaflow_central.interacoes where assistente_id=a.id and dia_brasilia=v_dia)>=a.limite_diario
 then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
 values(a.id,u,p_evento,v_dia) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;
 select coalesce(jsonb_agg(r order by r.ordem),'[]') into lista from (
   select row_number() over (order by g.created_at,g.id) ordem,left(g.titulo,100) titulo,g.periodo,g.alvo::text alvo,
    least(g.alvo,licitaflow_plano.progresso(a.org_id,g.indicador,licitaflow_plano.inicio(g.periodo,instante),licitaflow_plano.fim(g.periodo,instante)))::text feito
   from public.plano_metas g where g.org_id=a.org_id and g.ativo and (p_filtro='ativas' or g.periodo=p_filtro)
   order by g.created_at,g.id limit 21
 ) r;
 select coalesce(jsonb_agg(v-'ordem' order by (v->>'ordem')::integer),'[]') into lista from jsonb_array_elements(lista) v;
 return jsonb_build_object('estado','consultado','lista',lista-20,'parcial',jsonb_array_length(lista)>20);
end $$;
revoke all on function public.central_metas_painel(uuid,text,uuid) from public,anon,service_role;
grant execute on function public.central_metas_painel(uuid,text,uuid) to authenticated;
commit;
