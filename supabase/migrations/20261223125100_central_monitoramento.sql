-- Telemetria mínima, sem mensagens, contatos, URLs, credenciais ou logs crus.
begin;
create table licitaflow_central.sinais_ponte(
 conector_id uuid not null references licitaflow_central.conectores(id),
 sinal text not null check(sinal in ('processo','whatsapp','conectividade','painel','autenticacao','versao','versao_assistente','rota','provedor')),
 estado text not null check(estado in ('ok','falha')),
 motivo text check(motivo in ('tempo_limite','indisponivel','nao_autorizado','rota_inesperada','resposta_invalida','desconectado')),
 versao text check(versao ~ '^[0-9][A-Za-z0-9._-]{0,30}$'),
 inicio timestamptz not null, observado_em timestamptz not null,
 primary key(conector_id,sinal)
);
alter table licitaflow_central.sinais_ponte enable row level security;
revoke all on licitaflow_central.sinais_ponte from public,anon,authenticated,service_role;

create function public.central_registrar_sinal(p_token text,p_instancia text,p_grupo text,p_sinal text,p_estado text,p_motivo text,p_versao text default null,p_observado timestamptz default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or c.instancia is distinct from p_instancia or c.grupo is distinct from p_grupo
  or p_observado is null or p_observado<now()-interval '2 minutes' or p_observado>now()+interval '15 seconds'
  or p_sinal is null or p_sinal not in ('processo','whatsapp','conectividade','painel','autenticacao','versao','versao_assistente','rota','provedor')
  or p_estado is null or p_estado not in ('ok','falha')
  or (p_estado='ok' and p_motivo is not null) or (p_estado='falha' and (p_motivo is null or p_motivo not in ('tempo_limite','indisponivel','nao_autorizado','rota_inesperada','resposta_invalida','desconectado')))
  or (p_motivo='desconectado' and p_sinal<>'whatsapp')
  or (p_sinal in ('versao','versao_assistente') and (p_estado<>'ok' or coalesce(p_versao,'') !~ '^[0-9][A-Za-z0-9._-]{0,30}$'))
  or (p_sinal not in ('versao','versao_assistente') and p_versao is not null) then return false; end if;
 insert into licitaflow_central.sinais_ponte as s(conector_id,sinal,estado,motivo,versao,inicio,observado_em)
 values(c.id,p_sinal,p_estado,p_motivo,p_versao,p_observado,p_observado)
 on conflict(conector_id,sinal) do update
 set estado=excluded.estado,motivo=excluded.motivo,versao=excluded.versao,
  inicio=case when s.estado=excluded.estado and s.observado_em>=excluded.observado_em-interval '2 minutes' then s.inicio else now() end,
  observado_em=excluded.observado_em
 where s.observado_em<excluded.observado_em-interval '5 seconds';
 return found;
end $$;

create function licitaflow_central.monitoramento(empresa uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 with canal as (
    select c.id from licitaflow_central.conectores c
    join public.whatsapp_grupos g on g.org_id=c.org_id and g.grupo_jid=c.grupo and g.status='criado'
    where c.empresa_id=empresa and c.revogado_em is null and c.expira_em>now()
 ), un as (select id from canal where (select count(*) from canal)=1),
 med as (
  select s.sinal,jsonb_strip_nulls(jsonb_build_object('estado',s.estado,'motivo',s.motivo,'valor',s.versao,
    'observado_em',s.observado_em,'expira_em',s.observado_em+interval '2 minutes')) as info
    from un join licitaflow_central.sinais_ponte s on s.conector_id=un.id
  union all
  select 'downtime',jsonb_build_object('valor',floor(extract(epoch from (s.observado_em-s.inicio)))::int,
    'inicio',s.inicio,'fim',s.observado_em,'observado_em',s.observado_em,'expira_em',s.observado_em+interval '2 minutes')
    from un join licitaflow_central.sinais_ponte s on s.conector_id=un.id and s.sinal='processo' and s.estado='falha' and s.observado_em>s.inicio
  union all
  select x.sinal,jsonb_build_object('estado',x.estado,'observado_em',x.em,'expira_em',x.em+interval '24 hours')
  from (
   select distinct on (e.sinal) e.*
   from (
    select 'recebimento'::text sinal,'ok'::text estado,m.em from un
    join licitaflow_central.interacoes i on i.conector_id=un.id join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='processada'
    union all
    select 'processamento',case when m.fase='resposta_gerada' then 'ok' else 'falha' end,m.em from un
    join licitaflow_central.interacoes i on i.conector_id=un.id join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase in ('resposta_gerada','falha_processamento')
    where m.fase='falha_processamento' or not exists(select 1 from licitaflow_central.marcos erro where erro.interacao_id=i.id and erro.fase='falha_processamento')
    union all
    select 'envio',case when m.fase='envio_aceito' then 'ok' else 'falha' end,m.em from un
    join licitaflow_central.interacoes i on i.conector_id=un.id join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase in ('envio_aceito','falha_envio')
    union all
    select t.sinal,'ok',r.evento_em from un join licitaflow_central.recibos r on r.conector_id=un.id
    cross join (values('entrega'),('atividade')) t(sinal)
   ) e where e.em>now()-interval '24 hours' order by e.sinal,e.em desc,e.estado
  ) x
 )
 select coalesce(jsonb_object_agg(sinal,info),'{}'::jsonb) from med
$$;

revoke all on function public.central_registrar_sinal(text,text,text,text,text,text,text,timestamptz),licitaflow_central.monitoramento(uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_registrar_sinal(text,text,text,text,text,text,text,timestamptz) to anon;
create or replace function licitaflow_central.ficha(a licitaflow_central.assistentes,n text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'org_id',a.org_id,'empresa_id',a.empresa_id,'empresa_nome',n,
  'nome',a.nome,'status',a.status,'personalidade',a.personalidade,'instrucoes',a.instrucoes,'limite_diario',a.limite_diario,
  'ferramentas',a.ferramentas,'proativas',a.proativas,'versao',a.versao,'runtime_versao',null,
  'atualizado_em',a.atualizado_em,
  'monitoramento',licitaflow_central.monitoramento(a.empresa_id),
  'catalogo_execucao', (select coalesce(jsonb_object_agg(k,jsonb_build_object('leitura',true)),'{}'::jsonb) from (
    select distinct tm.ferramentas[1] as k
    from licitaflow_central.interacoes i
    join licitaflow_central.turnos_motor tm on tm.interacao_id=i.id and cardinality(tm.ferramentas)=1
    join licitaflow_central.conectores c on c.id=i.conector_id and c.assistente_id=i.assistente_id and c.empresa_id=i.empresa_id and c.org_id=i.org_id
    join public.whatsapp_grupos g on g.org_id=c.org_id and g.grupo_jid=c.grupo and g.status='criado'
    join public.organizations o on o.id=c.org_id and not o.suspensa and o.plano<>'cancelado'
    join public.empresas e on e.id=c.empresa_id and e.org_id=c.org_id and e.ativa
    join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='consulta_executada'
    join licitaflow_central.tentativas t on t.interacao_id=i.id and t.conector_id=c.id
    join licitaflow_central.recibos r on r.tentativa_id=t.id and r.conector_id=c.id and r.destinatario_hash=i.ator_hash
    where i.assistente_id=a.id and a.status='ativo' and c.revogado_em is null and c.expira_em>now()
      and i.criado_em>=greatest(a.atualizado_em,now()-interval '24 hours')
      and not public.teste_encerrado(o.id) and licitaflow_central.leitura_motor(c,i.ator_hash,tm.ferramentas[1])
  ) confirmadas)
 )
$$;
commit;
