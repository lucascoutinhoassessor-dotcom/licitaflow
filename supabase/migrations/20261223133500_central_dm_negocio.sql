-- Expand opt-in, redacted 1:1 summaries; no seed, no channel activation.
begin;
alter table licitaflow_central.dm_permissoes drop constraint dm_permissoes_ferramenta_check;
alter table licitaflow_central.dm_permissoes add constraint dm_permissoes_ferramenta_check
 check(ferramenta in ('certidoes','agenda','processos','radar','metas','projecoes'));
alter table licitaflow_central.dm_mensagens drop constraint dm_mensagens_ferramenta_check;
alter table licitaflow_central.dm_mensagens add constraint dm_mensagens_ferramenta_check
 check(ferramenta in ('certidoes','agenda','processos','radar','metas','projecoes'));
create or replace function licitaflow_central.dm_ferramentas(a uuid,u uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select array(select p.ferramenta from licitaflow_central.dm_permissoes p
  join licitaflow_central.assistentes x on x.id=p.assistente_id and x.status='ativo'
  join licitaflow_central.leituras_privadas l on l.assistente_id=x.id and l.org_id=x.org_id and l.empresa_id=x.empresa_id and l.user_id=u
  join public.memberships m on m.org_id=x.org_id and m.user_id=u
  join public.organizations o on o.id=x.org_id and not o.suspensa and o.plano<>'cancelado'
  join public.empresas e on e.id=x.empresa_id and e.org_id=x.org_id and e.ativa
  join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta=p.ferramenta
  where p.assistente_id=a and p.participante=u and p.ativo and not public.teste_encerrado(o.id)
   and l.autorizado and l.ferramenta=p.ferramenta and p.ferramenta=any(x.ferramentas)
   and case p.ferramenta
    when 'certidoes' then public.modulo_liberado(o.id,'documentos')
    when 'agenda' then public.modulo_liberado(o.id,'prazos') and public.modulo_liberado(o.id,'recurso-agenda-semanal')
    when 'processos' then public.modulo_liberado(o.id,'processos')
    when 'radar' then public.modulo_liberado(o.id,'oportunidades') and public.modulo_liberado(o.id,'recurso-agente-radar')
    when 'metas' then m.papel in ('owner','admin')
      and coalesce((select cfg.plano_ativo from public.engajamento_config cfg where cfg.id),true)
      and not exists(select 1 from public.empresas outra where outra.org_id=o.id and outra.id<>e.id)
    when 'projecoes' then m.papel in ('owner','admin') and public.modulo_liberado(o.id,'financeiro')
      and public.modulo_liberado(o.id,'contratos') and public.modulo_liberado(o.id,'processos')
      and exists(select 1 from public.consultora_grupos g where g.org_id=o.id and to_jsonb(g)->'financeiro'='true'::jsonb and g.ativa)
    else false end
  order by p.ferramenta)
$$;

create or replace function public.master_central_dm_permitir(p_empresa uuid,p_usuario uuid,p_ferramenta text,p_ativo boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; admin uuid:=auth.uid();
begin
 if admin is null or not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if p_ativo is null or p_ferramenta is null or p_ferramenta not in ('certidoes','agenda','processos','radar','metas','projecoes') then return false; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false; end if;
 -- Recusa permissao nova para os papeis sem acesso a informacao sensivel.
 if p_ativo and p_ferramenta in ('metas','projecoes') and not exists(select 1 from public.memberships
   where org_id=a.org_id and user_id=p_usuario and papel in ('owner','admin')) then return false; end if;
 if p_ativo and p_ferramenta='metas' and exists(select 1 from public.empresas outra where outra.org_id=a.org_id and outra.id<>a.empresa_id)
   then return false; end if;
 insert into licitaflow_central.dm_permissoes as l(assistente_id,participante,ferramenta,ativo) values(a.id,p_usuario,p_ferramenta,p_ativo)
 on conflict(assistente_id,participante,ferramenta) do update set ativo=excluded.ativo,atualizado_em=now() where l.ativo is distinct from excluded.ativo;
 if found then insert into licitaflow_central.dm_auditoria(assistente_id,participante,ferramenta,operador,acao)
 values(a.id,p_usuario,p_ferramenta,admin,case when p_ativo then 'autorizar' else 'revogar' end); end if;
 return true;
end $$;

create or replace function public.master_central_dm_permissoes(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('usuario',m.user_id,'nome',coalesce(nullif(trim(p.nome),''),'Participante sem nome'),
  'ferramenta',f.id,'autorizado',coalesce(x.ativo,false),'painel_autorizado',coalesce(l.autorizado,false))
  order by p.nome,m.user_id,f.id),'[]'::jsonb)
  from licitaflow_central.assistentes a join public.memberships m on m.org_id=a.org_id join public.profiles p on p.id=m.user_id
  cross join (values('certidoes'),('agenda'),('processos'),('radar'),('metas'),('projecoes')) f(id)
  left join licitaflow_central.dm_permissoes x on x.assistente_id=a.id and x.participante=m.user_id and x.ferramenta=f.id
  left join licitaflow_central.leituras_privadas l on l.assistente_id=a.id and l.user_id=m.user_id and l.ferramenta=f.id
  where a.empresa_id=p_empresa);
end $$;

create or replace function public.central_dm_reservar_mensagem(p_token text,p_evento text,p_remetente_hash text,p_ferramenta text,p_instancia text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; d licitaflow_central.dm_pareamentos; r uuid; a licitaflow_central.assistentes; v_dia date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if coalesce(p_evento,'') !~ '^[A-Za-z0-9_-]{4,128}$' or coalesce(p_remetente_hash,'') !~ '^[a-f0-9]{64}$'
  or coalesce(p_ferramenta,'') not in ('certidoes','agenda','processos','radar','metas','projecoes') then return null; end if;
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or c.instancia is distinct from p_instancia
  or not public.central_dm_autorizar_resumo(p_token,p_remetente_hash,p_ferramenta,'empresarial_resumo','individual') then return null; end if;
 select * into a from licitaflow_central.assistentes where id=c.assistente_id and status='ativo' for update;
 if a.id is null or (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
   +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario then return null; end if;
 select * into d from licitaflow_central.dm_pareamentos x
  where x.conector_id=c.id and x.assistente_id=c.assistente_id and x.org_id=c.org_id and x.empresa_id=c.empresa_id
   and x.id_remetente_hash=p_remetente_hash and x.revogado_em is null and x.confirmado_em is not null and x.autorizado_ate>now()
  for update;
 if d.id is null or d.evento is not distinct from p_evento
  or not public.central_dm_autorizar_resumo(p_token,p_remetente_hash,p_ferramenta,'empresarial_resumo','individual') then return null; end if;
 insert into licitaflow_central.dm_mensagens(conector_id,par_id,evento,ferramenta)
  values(c.id,d.id,p_evento,p_ferramenta) on conflict(conector_id,evento) do nothing returning id into r;
 if r is not null then
   insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia) values(a.id,d.participante,r,v_dia);
 end if;
 return r;
end $$;

create or replace function public.central_dm_resumo_mensagem(p_token text,p_interacao uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare par record; dia date:=(now() at time zone 'America/Sao_Paulo')::date; inicio timestamptz; fim timestamptz; r jsonb; v_fin jsonb;
begin
 if p_interacao is null or not coalesce(public.central_dm_revalidar_mensagem(p_token,p_interacao),false) then return null; end if;
 select d.org_id,d.empresa_id,m.ferramenta into par
 from licitaflow_central.dm_mensagens m
 join licitaflow_central.dm_pareamentos d on d.id=m.par_id and d.conector_id=m.conector_id
 join licitaflow_central.conector(p_token) c on c.id=m.conector_id and c.org_id=d.org_id and c.empresa_id=d.empresa_id
 where m.id=p_interacao;
 if not found then return null; end if;
 if par.ferramenta='certidoes' then
   select jsonb_build_object('total',count(*),'vencidas',count(*) filter(where d.validade<dia),
      'vence15',count(*) filter(where d.validade between dia and dia+15),'sem_data',count(*) filter(where d.validade is null))
   into r from public.documentos d where d.org_id=par.org_id and d.empresa_id=par.empresa_id
    and d.categoria='certidao' and d.processo_id is null and coalesce(d.tipo,'') not in ('modelo_padronizado','identidade_proposta');
 elsif par.ferramenta='agenda' then
   inicio:=dia::timestamp at time zone 'America/Sao_Paulo'; fim:=(dia+7)::timestamp at time zone 'America/Sao_Paulo';
   with ps as (
    select p.processo_id,p.tipo,p.data_hora,p.concluido from public.prazos p
     where p.org_id=par.org_id and p.empresa_id=par.empresa_id and p.contrato_id is null and p.tipo<>'certidao'
       and (p.processo_id is null or exists (select 1 from public.processos pr where pr.id=p.processo_id
        and pr.org_id=par.org_id and pr.empresa_id=par.empresa_id))
   ), eventos as (
     select p.data_hora from ps p where not p.concluido and p.data_hora>=inicio and p.data_hora<fim
     union all
     select pr.data_abertura from public.processos pr where pr.org_id=par.org_id and pr.empresa_id=par.empresa_id
       and pr.arquivado_em is null and pr.data_abertura>=inicio and pr.data_abertura<fim
       and not exists(select 1 from ps p where p.tipo='sessao' and p.processo_id=pr.id)
   )
   select jsonb_build_object('total',count(*),'dias',7) into r from eventos;
 elsif par.ferramenta='processos' then
   select jsonb_build_object('total',coalesce(sum(n),0),'etapas',coalesce(jsonb_object_agg(etapa,n),'{}'::jsonb))
   into r from (select p.etapa,count(*) n from public.processos p
    where p.org_id=par.org_id and p.empresa_id=par.empresa_id and p.arquivado_em is null
    and p.etapa in ('captacao','analise','proposta','disputa','habilitacao','recurso') group by p.etapa) x;
 elsif par.ferramenta='radar' then
   with elegiveis as (
    select s.id,s.controle,s.objeto,s.pontuacao,s.encerramento from public.radar_sugestoes s
    where s.empresa_id=par.empresa_id and s.org_id=par.org_id and s.status='nova' and s.arquivado_em is null and s.encerramento>now()
   ), destaques as (
    select e.controle,left(e.objeto,150) titulo,e.pontuacao,e.encerramento,e.id
    from elegiveis e where e.controle ~ '^[0-9]{14}-1-[0-9]{6}/[0-9]{4}$'
      and nullif(btrim(e.objeto),'') is not null
    order by e.pontuacao desc nulls last,e.encerramento,e.id limit 3
   )
   select jsonb_build_object('total',count(*),'encerrando_amanha',
      count(*) filter(where (encerramento at time zone 'America/Sao_Paulo')::date=dia+1),
      'lista',(select coalesce(jsonb_agg(jsonb_build_object('controle',d.controle,'titulo',d.titulo)
        order by d.pontuacao desc nulls last,d.encerramento,d.id),'[]'::jsonb) from destaques d))
   into r from elegiveis;
 elsif par.ferramenta='metas' then
   -- Funcao original e por organizacao: nunca projetar para uma filial.
   if exists(select 1 from public.empresas outra where outra.org_id=par.org_id and outra.id<>par.empresa_id)
     then return null; end if;
   select jsonb_build_object('total',count(*),'batidas',count(*) filter(where
     licitaflow_plano.progresso(par.org_id,g.indicador,licitaflow_plano.inicio(g.periodo,now()),licitaflow_plano.fim(g.periodo,now()))>=g.alvo))
   into r from public.plano_metas g where g.org_id=par.org_id and g.ativo;
 elsif par.ferramenta='projecoes' then
   v_fin:=licitaflow_central.financeiro_empresa(par.org_id,'America/Sao_Paulo',par.empresa_id);
   if not coalesce(jsonb_typeof(v_fin->'recebido')='number' and jsonb_typeof(v_fin->'previsto')='number'
       and jsonb_typeof(v_fin->'atrasado')='number',false) then return null; end if;
   select jsonb_build_object('total',count(*),'recebido',v_fin->'recebido','previsto',v_fin->'previsto','atrasado',v_fin->'atrasado')
   into r from public.faturas f
   join public.contratos c on c.id=f.contrato_id and c.org_id=f.org_id and c.empresa_id=par.empresa_id
   where f.org_id=par.org_id and (
    (f.status='paga' and f.data_pagamento between date_trunc('year',dia)::date and dia)
    or (f.status not in ('cancelada','paga') and f.vencimento<=make_date(extract(year from dia)::int,12,31))
   ); else return null; end if;
 return jsonb_build_object('estado','consultado','ferramenta',par.ferramenta)||r;
end $$;
commit;
