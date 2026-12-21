begin;

-- Exceção temporária somente para consultas internas. Nenhuma linha é liberada
-- pela migração nem altera plano, limite, permissões individuais ou WhatsApp.
create table licitaflow_central.pilotos_painel (
 assistente_id uuid not null, org_id uuid not null, empresa_id uuid not null,
 usuario uuid not null, concedido_por uuid not null,
 concedido_em timestamptz not null, expira_em timestamptz not null,
 primary key (assistente_id,usuario),
 foreign key (assistente_id,org_id,empresa_id)
  references licitaflow_central.assistentes(id,org_id,empresa_id) on delete cascade,
 foreign key (org_id,usuario) references public.memberships(org_id,user_id) on delete cascade,
 check (expira_em > concedido_em and expira_em <= concedido_em + interval '24 hours')
);
alter table licitaflow_central.pilotos_painel enable row level security;
revoke all on licitaflow_central.pilotos_painel from public,anon,authenticated,service_role;

create function public.master_central_piloto_painel(p_empresa uuid,p_usuario uuid,p_ativo boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; v_agora timestamptz:=clock_timestamp();
begin
 if auth.uid() is null or not public.is_platform_admin() then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_ativo is null or p_usuario is null then return false;end if;
 select x.* into a from licitaflow_central.assistentes x
 join public.empresas e on e.id=x.empresa_id and e.org_id=x.org_id
 join public.organizations o on o.id=x.org_id
 where x.empresa_id=p_empresa
 and (not p_ativo or (e.ativa and not o.suspensa and o.plano<>'cancelado' and not public.teste_encerrado(o.id)))
 for update of x;
 if not found then return false;end if;
 if not p_ativo then
   delete from licitaflow_central.pilotos_painel where assistente_id=a.id and usuario=p_usuario;
   return true;
 end if;
 if not exists(select from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false;end if;
 insert into licitaflow_central.pilotos_painel(assistente_id,org_id,empresa_id,usuario,concedido_por,concedido_em,expira_em)
 values(a.id,a.org_id,a.empresa_id,p_usuario,auth.uid(),v_agora,v_agora+interval '24 hours')
 on conflict(assistente_id,usuario) do update set concedido_por=excluded.concedido_por,
 concedido_em=excluded.concedido_em,expira_em=excluded.expira_em;
 return true;
end $$;

create function public.master_central_pilotos_painel(p_empresa uuid)
returns table(usuario uuid,expira_em timestamptz) language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_platform_admin() then raise exception 'Acesso negado' using errcode='42501';end if;
 return query select p.usuario,p.expira_em from licitaflow_central.pilotos_painel p
 where p.empresa_id=p_empresa and p.expira_em>now();
end $$;

revoke all on function public.master_central_piloto_painel(uuid,uuid,boolean),
public.master_central_pilotos_painel(uuid) from public,anon,authenticated,service_role;
grant execute on function public.master_central_piloto_painel(uuid,uuid,boolean),
public.master_central_pilotos_painel(uuid) to authenticated;

create function licitaflow_central.piloto_painel_ativo(p_assistente uuid,p_usuario uuid,p_ferramenta text)
returns boolean language sql stable set search_path='' as $$
 select p_ferramenta in ('certidoes','agenda','processos','documentos','radar','projecoes','metas') and
 exists(select from licitaflow_central.pilotos_painel p where p.assistente_id=p_assistente
 and p.usuario=p_usuario and p.expira_em>now())
$$;

-- Chamado depois de bloquear a mesma linha do assistente que serializa a revogação.
-- Preserva também o bloqueio de leitura da política comercial durante a consulta.
create function licitaflow_central.painel_cobertura_consulta(p_assistente uuid,p_org uuid,p_usuario uuid,p_ferramenta text)
returns boolean language plpgsql set search_path='' as $$
begin
 perform 1 from licitaflow_central.limite_plano l join public.organizations o on o.plano=l.plano
 where o.id=p_org and l.ferramenta=p_ferramenta for share of l;
 if found then return true;end if;
 return coalesce(licitaflow_central.piloto_painel_ativo(p_assistente,p_usuario,p_ferramenta),false);
end $$;
revoke all on function licitaflow_central.piloto_painel_ativo(uuid,uuid,text),
licitaflow_central.painel_cobertura_consulta(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

-- Mantém todos os filtros, cotas e validações anteriores; substitui apenas o
-- requisito de disponibilidade comercial para aceitar também este piloto exato.

create or replace function public.central_certidoes_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('todas','vencidas','a_vencer','sem_validade') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'certidoes'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='certidoes'
     and public.modulo_liberado(a0.org_id,'documentos') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if not licitaflow_central.painel_cobertura_consulta(a.id,a.org_id,u,'certidoes') then return null; end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
    +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario
 then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
 values(a.id,u,p_evento,v_dia) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('nome',x.nome,'validade',x.validade) order by x.validade nulls last,x.id),'[]'::jsonb)
 into lista from (
  select d.id,left(d.nome,120) as nome,d.validade from public.documentos d
  where d.org_id=a.org_id and d.empresa_id=a.empresa_id and d.categoria='certidao'
    and d.processo_id is null and coalesce(d.tipo,'') not in ('modelo_padronizado','identidade_proposta')
    and (p_filtro='todas' or (p_filtro='vencidas' and d.validade<v_dia)
       or (p_filtro='a_vencer' and d.validade between v_dia and v_dia+15)
       or (p_filtro='sem_validade' and d.validade is null))
  order by d.validade nulls last,d.id limit 21
 ) x;
 return jsonb_build_object('estado','consultado','hoje',v_dia,'parcial',jsonb_array_length(lista)>20,'lista',lista-20);
end $$;

create or replace function public.central_agenda_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; v_inicio timestamptz; v_fim timestamptz; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('hoje','amanha','proximos_7') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'agenda'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='agenda'
     and public.modulo_liberado(a0.org_id,'prazos') and public.modulo_liberado(a0.org_id,'recurso-agenda-semanal') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if not licitaflow_central.painel_cobertura_consulta(a.id,a.org_id,u,'agenda') then return null; end if;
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

create or replace function public.central_processos_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('ativos','parados','proposta','disputa','habilitacao','recurso') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'processos'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='processos'
     and public.modulo_liberado(a0.org_id,'processos') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if not licitaflow_central.painel_cobertura_consulta(a.id,a.org_id,u,'processos') then return null; end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
    +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario
 then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
 values(a.id,u,p_evento,v_dia) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;


 -- Apenas fases ativas e registros da empresa vinculada, sem valores,
 -- observações, responsáveis ou inferência de prazo de recurso.
 select coalesce(jsonb_agg(jsonb_build_object('titulo',x.titulo,'etapa',x.etapa,'limite',x.limite)
                            order by x.limite nulls last,x.updated_at desc,x.id),'[]'::jsonb) into lista
 from (
  select pr.id,left(pr.objeto,120) titulo,pr.etapa,pr.updated_at,
   case when pr.etapa in ('captacao','analise','proposta') then pr.data_limite_proposta
        when pr.etapa='disputa' then pr.data_abertura end limite
  from public.processos pr
  where pr.org_id=a.org_id and pr.empresa_id=a.empresa_id and pr.arquivado_em is null
    and pr.etapa in ('captacao','analise','proposta','disputa','habilitacao','recurso')
    and (p_filtro='ativos' or (p_filtro='parados' and pr.updated_at<now()-interval '7 days') or pr.etapa=p_filtro)
  order by limite nulls last,pr.updated_at desc,pr.id limit 21
 ) x;
 return jsonb_build_object('estado','consultado','hoje',v_dia,'parcial',jsonb_array_length(lista)>20,'lista',lista-20);
end $$;

create or replace function public.central_documentos_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('todos','habilitacao_juridica','qualificacao_tecnica','declaracao') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'documentos'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='documentos'
     and public.modulo_liberado(a0.org_id,'documentos') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if not licitaflow_central.painel_cobertura_consulta(a.id,a.org_id,u,'documentos') then return null; end if;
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

create or replace function public.central_indicadores_painel(p_empresa uuid,p_indicador text,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; hoje date:=(now() at time zone 'America/Sao_Paulo')::date;
 u uuid:=auth.uid(); fs text; lista jsonb; financeiro jsonb;
begin
 if u is null or p_evento is null or p_indicador is null or p_filtro is null then return null; end if;
 fs:=case p_indicador when 'tarefas' then 'processos' when 'radar' then 'radar' when 'projecoes' then 'projecoes' end;
 select x.* into a from licitaflow_central.assistentes x
 join public.empresas e on e.id=x.empresa_id and e.org_id=x.org_id and e.ativa
 join public.organizations o on o.id=e.org_id and not o.suspensa and o.plano<>'cancelado'
 join public.memberships m on m.user_id=u and m.org_id=o.id
 join licitaflow_central.leituras_privadas p on p.assistente_id=x.id and p.user_id=u and p.ferramenta=fs and p.autorizado
 where x.empresa_id=p_empresa and x.status='ativo' and fs=any(x.ferramentas) and not public.teste_encerrado(o.id)
 and case p_indicador
 when 'projecoes' then p_filtro='ano' and m.papel in ('owner','admin') and public.modulo_liberado(o.id,'financeiro')
   and public.modulo_liberado(o.id,'contratos') and public.modulo_liberado(o.id,'processos')
   and exists(select from public.consultora_grupos g where g.org_id=o.id and to_jsonb(g)->'financeiro'='true'::jsonb and g.ativa)
 when 'radar' then p_filtro in ('abertas','amanha') and public.modulo_liberado(o.id,'oportunidades') and public.modulo_liberado(o.id,'recurso-agente-radar')
 when 'tarefas' then p_filtro in ('hoje','atrasadas','pendentes') and public.modulo_liberado(o.id,'processos')
 else false end
 for update of x for share of m,e,o,p;
 if not found then return null; end if;
 if not licitaflow_central.painel_cobertura_consulta(a.id,a.org_id,u,fs) then return null; end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso where assistente_id=a.id and dia=hoje)
   +(select count(*) from licitaflow_central.interacoes where assistente_id=a.id and dia_brasilia=hoje)>=a.limite_diario
   then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia) values(a.id,u,p_evento,hoje) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;
 if p_indicador='projecoes' then
  financeiro:=licitaflow_central.financeiro_empresa(a.org_id,'America/Sao_Paulo',p_empresa);
  return jsonb_build_object('estado','consultado','financeiro',financeiro);
 elsif p_indicador='radar' then
  select coalesce(jsonb_agg(r),'[]') into lista from (
    select left(objeto,150) titulo,pontuacao::text compatibilidade,uf,encerramento limite
    from public.radar_sugestoes where empresa_id=p_empresa and org_id=a.org_id
    and status='nova' and arquivado_em is null and encerramento>now()
    and (p_filtro='abertas' or (encerramento at time zone 'America/Sao_Paulo')::date=hoje+1)
    order by pontuacao desc nulls last,encerramento,id limit 21) r;
 else
  select coalesce(jsonb_agg(r),'[]') into lista from (
    select left(t.titulo,120) titulo,t.vencimento limite,left(pr.objeto,100) processo
    from public.tarefas t join public.processos pr on pr.id=t.processo_id and pr.org_id=t.org_id and pr.empresa_id=p_empresa
    where t.org_id=a.org_id and t.responsavel_id=u and t.status<>'concluida' and pr.arquivado_em is null
    and (p_filtro='pendentes' or (p_filtro='hoje' and (t.vencimento at time zone 'America/Sao_Paulo')::date=hoje)
      or (p_filtro='atrasadas' and t.vencimento<now()))
    order by t.vencimento nulls last,t.id limit 21) r;
 end if;
 return jsonb_build_object('estado','consultado','lista',lista-20,'parcial',jsonb_array_length(lista)>20);
end $$;

create or replace function public.central_metas_painel(p_empresa uuid,p_filtro text,p_evento uuid)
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
 where x.empresa_id=p_empresa and x.status='ativo' and 'metas'=any(x.ferramentas) and not public.teste_encerrado(o.id)
 for update of x for share of m,e,o,p;
 if not found then return null; end if;
 if not licitaflow_central.painel_cobertura_consulta(a.id,a.org_id,u,'metas') then return null; end if;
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

create or replace function public.central_painel_disponivel(p_empresa uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from licitaflow_central.assistentes a
    join public.empresas e on e.id = a.empresa_id and e.org_id = a.org_id and e.ativa
    join public.organizations o on o.id = a.org_id and not o.suspensa and o.plano <> 'cancelado'
    join public.memberships m on m.org_id = o.id and m.user_id = auth.uid()
    join licitaflow_central.leituras_privadas p on p.assistente_id = a.id and p.user_id = m.user_id and p.autorizado
    where a.empresa_id = p_empresa and a.status = 'ativo' and p.ferramenta = any(a.ferramentas)
      and not public.teste_encerrado(o.id)
      and (exists(select from licitaflow_central.limite_plano l where l.plano=o.plano and l.ferramenta=p.ferramenta)
        or licitaflow_central.piloto_painel_ativo(a.id,m.user_id,p.ferramenta))
  )
$$;

commit;
