begin;
create function licitaflow_central.financeiro_empresa(p_org uuid,p_fuso text,p_empresa uuid)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare hoje date:=(now() at time zone p_fuso)::date; ano date:=date_trunc('year',hoje)::date; fim date:=make_date(extract(year from hoje)::int,12,31);
begin
 if not exists(select 1 from public.empresas e where e.id=p_empresa and e.org_id=p_org and e.ativa) then return null; end if;
    return (select jsonb_build_object('hoje',hoje,'dias',fim-hoje,
     'faturado',coalesce(sum(valor) filter(where status<>'cancelada' and data_emissao between ano and hoje),0),
     'recebido',coalesce(sum(valor) filter(where status='paga' and data_pagamento between ano and hoje),0),
     'previsto',coalesce(sum(valor) filter(where status not in ('cancelada','paga') and vencimento between hoje and fim),0),
     'atrasado',coalesce(sum(valor) filter(where status not in ('cancelada','paga') and vencimento<hoje),0),
     'contratado',(select sum(valor_total) from public.contratos where org_id=p_org and empresa_id=p_empresa and tipo='contrato' and inicio_vigencia between ano and hoje and status<>'cancelado'),
     'metas',null::jsonb,
     'funil',(select jsonb_build_object('ativos',count(*) filter(where etapa not in ('homologado','perdido','desistencia','concluido')),
      'homologado',sum(valor_adjudicado) filter(where etapa='homologado'),
      'propostas',count(*) filter(where valor_proposto>0),'potencial',sum(valor_proposto) filter(where etapa in ('proposta','disputa','habilitacao','recurso')),
      'ganhos',count(*) filter(where etapa='homologado' and valor_adjudicado>0),
      'perdas',count(*) filter(where etapa='perdido'))
      from public.processos where org_id=p_org and empresa_id=p_empresa and arquivado_em is null and coalesce(data_abertura,data_limite_proposta,created_at)::date between ano and fim))
     from public.faturas f where f.org_id=p_org and exists(select from public.contratos c where c.id=f.contrato_id and c.empresa_id=p_empresa and c.org_id=p_org));
end $$;
revoke all on function licitaflow_central.financeiro_empresa(uuid,text,uuid) from public,anon,authenticated,service_role;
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
   join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta='processos'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'processos'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='processos'
     and public.modulo_liberado(a0.org_id,'processos') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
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
create or replace function public.central_estado_canal(p_token text,p_evento text,p_ator text,p_citado text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c licitaflow_central.conectores;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null then return null;end if;
 return jsonb_build_object('ativa',exists(select from licitaflow_central.contextos x join licitaflow_central.interacoes i on i.id=x.turno and i.conector_id=c.id and i.ator_hash=p_ator where x.conector_id=c.id and x.ator=p_ator and x.expira>now() and i.criado_em>now()-interval '30 minutes'),
 'resposta',exists(select from licitaflow_central.tentativas where conector_id=c.id and id_externo=p_citado),
 'interacao',(select id from licitaflow_central.interacoes where conector_id=c.id and evento_entrada=p_evento));
end $$;
commit;
