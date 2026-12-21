-- Agenda passa pelo mesmo controle de leituras privadas, mas tem permissão independente.
begin;
alter table licitaflow_central.leituras_privadas drop constraint leituras_privadas_ferramenta_check;
alter table licitaflow_central.leituras_privadas add constraint leituras_privadas_ferramenta_check check(ferramenta in ('certidoes','agenda'));
alter table licitaflow_central.leituras_privadas_auditoria add column ferramenta text not null default 'certidoes'
 check(ferramenta in ('certidoes','agenda'));
alter table licitaflow_central.assistentes drop constraint assistentes_ferramentas_check;
alter table licitaflow_central.assistentes add constraint assistentes_ferramentas_check
 check(ferramentas <@ array['oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca','agenda']);
alter table licitaflow_central.limite_plano drop constraint limite_plano_ferramenta_check;
alter table licitaflow_central.limite_plano add constraint limite_plano_ferramenta_check
 check(ferramenta in ('oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca','agenda'));

create function public.master_central_agenda_permissoes(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('usuario',m.user_id,'nome',coalesce(nullif(trim(p.nome),''),'Participante sem nome'),
      'papel',m.papel,'autorizado',coalesce(l.autorizado,false)) order by p.nome,m.user_id),'[]'::jsonb)
   from licitaflow_central.assistentes a join public.memberships m on m.org_id=a.org_id
   join public.profiles p on p.id=m.user_id
   left join licitaflow_central.leituras_privadas l on l.assistente_id=a.id and l.user_id=m.user_id and l.ferramenta='agenda'
   where a.empresa_id=p_empresa);
end $$;

create function public.master_central_agenda_permitir(p_empresa uuid,p_usuario uuid,p_autorizado boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes;
begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if p_autorizado is null then return false; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false; end if;
 insert into licitaflow_central.leituras_privadas as l(assistente_id,org_id,empresa_id,user_id,ferramenta,autorizado)
 values(a.id,a.org_id,a.empresa_id,p_usuario,'agenda',p_autorizado)
 on conflict(assistente_id,user_id,ferramenta) do update set autorizado=excluded.autorizado,atualizado_em=now()
 where l.autorizado is distinct from excluded.autorizado;
 if found then insert into licitaflow_central.leituras_privadas_auditoria(assistente_id,participante,administrador,autorizado,ferramenta)
 values(a.id,p_usuario,auth.uid(),p_autorizado,'agenda'); end if;
 return true;
end $$;

create function public.central_agenda_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; v_inicio timestamptz; v_fim timestamptz; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('hoje','amanha','proximos_7') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta='agenda'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'agenda'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='agenda'
     and public.modulo_liberado(a0.org_id,'prazos') and public.modulo_liberado(a0.org_id,'recurso-agenda-semanal') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
    +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario
 then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
 values(a.id,u,p_evento,v_dia) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;

 -- Intervalos civis de Brasilia, sem misturar registros gerais ou de outras filiais.
 v_inicio:=(v_dia+case when p_filtro='amanha' then 1 else 0 end)::timestamp at time zone 'America/Sao_Paulo';
 v_fim:=(v_dia+case p_filtro when 'amanha' then 2 when 'proximos_7' then 7 else 1 end)::timestamp at time zone 'America/Sao_Paulo';
 with prazos_escopo as (
  select p.id,p.processo_id,p.tipo,left(p.titulo,120) titulo,p.data_hora quando,p.concluido
  from public.prazos p
  where p.org_id=a.org_id and p.empresa_id=a.empresa_id and p.contrato_id is null
    and p.tipo<>'certidao'
    and (p.processo_id is null or exists(select 1 from public.processos pr
         where pr.id=p.processo_id and pr.org_id=a.org_id and pr.empresa_id=a.empresa_id))
 ), eventos as (
  select 'p:'||p.id k,p.titulo,p.tipo,p.quando from prazos_escopo p
  where not p.concluido and p.quando>=v_inicio and p.quando<v_fim
  union all
  select 's:'||pr.id,left(pr.objeto,120),'sessao',pr.data_abertura from public.processos pr
  where pr.org_id=a.org_id and pr.empresa_id=a.empresa_id and pr.arquivado_em is null
    and pr.data_abertura>=v_inicio and pr.data_abertura<v_fim
    and not exists(select 1 from prazos_escopo p where p.tipo='sessao' and p.processo_id=pr.id)
 )
 select coalesce(jsonb_agg(jsonb_build_object('titulo',x.titulo,'tipo',x.tipo,'quando',x.quando) order by x.quando,x.k),'[]'::jsonb)
 into lista from (select * from eventos order by quando,k limit 21) x;
 return jsonb_build_object('estado','consultado','hoje',v_dia,'parcial',jsonb_array_length(lista)>20,'lista',lista-20);
end $$;

revoke all on function public.master_central_agenda_permissoes(uuid),
 public.master_central_agenda_permitir(uuid,uuid,boolean),public.central_agenda_painel(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.master_central_agenda_permissoes(uuid),
 public.master_central_agenda_permitir(uuid,uuid,boolean),public.central_agenda_painel(uuid,text,uuid) to authenticated;
commit;
