begin;
create function public.central_indicadores_painel(p_empresa uuid,p_indicador text,p_filtro text,p_evento uuid)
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
 join licitaflow_central.limite_plano l on l.plano=o.plano and l.ferramenta=fs
 where x.empresa_id=p_empresa and x.status='ativo' and fs=any(x.ferramentas) and not public.teste_encerrado(o.id)
 and case p_indicador
 when 'projecoes' then p_filtro='ano' and m.papel in ('owner','admin') and public.modulo_liberado(o.id,'financeiro')
   and public.modulo_liberado(o.id,'contratos') and public.modulo_liberado(o.id,'processos')
   and exists(select from public.consultora_grupos g where g.org_id=o.id and to_jsonb(g)->'financeiro'='true'::jsonb and g.ativa)
 when 'radar' then p_filtro in ('abertas','amanha') and public.modulo_liberado(o.id,'oportunidades') and public.modulo_liberado(o.id,'recurso-agente-radar')
 when 'tarefas' then p_filtro in ('hoje','atrasadas','pendentes') and public.modulo_liberado(o.id,'processos')
 else false end
 for update of x for share of m,e,o,p,l;
 if not found then return null;end if;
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
revoke all on function public.central_indicadores_painel(uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.central_indicadores_painel(uuid,text,text,uuid) to authenticated;
commit;
