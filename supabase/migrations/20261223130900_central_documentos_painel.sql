-- Catálogo de documentos privados no painel; sem anexos ou transporte externo.
begin;
alter table licitaflow_central.leituras_privadas drop constraint leituras_privadas_ferramenta_check;
alter table licitaflow_central.leituras_privadas add constraint leituras_privadas_ferramenta_check check(ferramenta in ('certidoes','agenda','processos','documentos'));
alter table licitaflow_central.leituras_privadas_auditoria drop constraint leituras_privadas_auditoria_ferramenta_check;
alter table licitaflow_central.leituras_privadas_auditoria add constraint leituras_privadas_auditoria_ferramenta_check check(ferramenta in ('certidoes','agenda','processos','documentos'));
alter table licitaflow_central.assistentes drop constraint assistentes_ferramentas_check;
alter table licitaflow_central.assistentes add constraint assistentes_ferramentas_check
 check(ferramentas <@ array['oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca','agenda','documentos']);
alter table licitaflow_central.limite_plano drop constraint limite_plano_ferramenta_check;
alter table licitaflow_central.limite_plano add constraint limite_plano_ferramenta_check
 check(ferramenta in ('oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca','agenda','documentos'));
create function public.master_central_documentos_permissoes(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('usuario',m.user_id,'nome',coalesce(nullif(trim(p.nome),''),'Participante sem nome'),
      'papel',m.papel,'autorizado',coalesce(l.autorizado,false)) order by p.nome,m.user_id),'[]'::jsonb)
   from licitaflow_central.assistentes a join public.memberships m on m.org_id=a.org_id
   join public.profiles p on p.id=m.user_id
   left join licitaflow_central.leituras_privadas l on l.assistente_id=a.id and l.user_id=m.user_id and l.ferramenta='documentos'
   where a.empresa_id=p_empresa);
end $$;

create function public.master_central_documentos_permitir(p_empresa uuid,p_usuario uuid,p_autorizado boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes;
begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if p_autorizado is null then return false; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false; end if;
 insert into licitaflow_central.leituras_privadas as l(assistente_id,org_id,empresa_id,user_id,ferramenta,autorizado)
 values(a.id,a.org_id,a.empresa_id,p_usuario,'documentos',p_autorizado)
 on conflict(assistente_id,user_id,ferramenta) do update set autorizado=excluded.autorizado,atualizado_em=now()
 where l.autorizado is distinct from excluded.autorizado;
 if found then insert into licitaflow_central.leituras_privadas_auditoria(assistente_id,participante,administrador,autorizado,ferramenta)
 values(a.id,p_usuario,auth.uid(),p_autorizado,'documentos'); end if;
 return true;
end $$;

create function public.central_documentos_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('todos','habilitacao_juridica','qualificacao_tecnica','declaracao') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta='documentos'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'documentos'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='documentos'
     and public.modulo_liberado(a0.org_id,'documentos') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
    +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario
 then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
 values(a.id,u,p_evento,v_dia) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;



 -- Metadados de uma lista explícita de categorias, nunca arquivos, identificadores
 -- de processos, path de storage, números, documentos financeiros ou de outra filial.
 select coalesce(jsonb_agg(jsonb_build_object('nome',x.nome,'categoria',x.categoria,'validade',x.validade)
                            order by x.validade nulls last,x.nome,x.id),'[]'::jsonb) into lista
 from (
   select d.id,left(d.nome,120) nome,d.categoria,d.validade from public.documentos d
   where d.org_id=a.org_id and d.empresa_id=a.empresa_id and d.processo_id is null
    and coalesce(d.tipo,'') not in ('modelo_padronizado','identidade_proposta')
    and d.categoria in ('habilitacao_juridica','qualificacao_tecnica','declaracao')
    and (p_filtro='todos' or d.categoria=p_filtro)
   order by validade nulls last,nome,d.id limit 21
 ) x;
 return jsonb_build_object('estado','consultado','hoje',v_dia,'parcial',jsonb_array_length(lista)>20,'lista',lista-20);
end $$;
revoke all on function public.master_central_documentos_permissoes(uuid),
 public.master_central_documentos_permitir(uuid,uuid,boolean),public.central_documentos_painel(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.master_central_documentos_permissoes(uuid),
 public.master_central_documentos_permitir(uuid,uuid,boolean),public.central_documentos_painel(uuid,text,uuid) to authenticated;
commit;
