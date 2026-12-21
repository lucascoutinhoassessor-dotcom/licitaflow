begin;
-- WhatsApp individual: responder somente com totais, nunca arquivos, valores, nomes ou dados pessoais.
create function public.central_dm_resumo_mensagem(p_token text,p_interacao uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare par record; dia date:=(now() at time zone 'America/Sao_Paulo')::date; inicio timestamptz; fim timestamptz; r jsonb;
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
 else return null; end if;
 return jsonb_build_object('estado','consultado','ferramenta',par.ferramenta)||r;
end $$;
revoke all on function public.central_dm_resumo_mensagem(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_dm_resumo_mensagem(text,uuid) to anon;
commit;
