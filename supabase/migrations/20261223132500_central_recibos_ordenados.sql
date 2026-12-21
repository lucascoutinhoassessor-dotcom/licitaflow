-- Evidência antecipada é temporária e nunca autoriza reenvio.
begin;
create table licitaflow_central.recibos_pendentes(
 conector_id uuid not null references licitaflow_central.conectores(id) on delete cascade,
 id_externo text not null, evento_provedor text not null, destinatario_hash text not null,
 tipo text not null check(tipo in ('entrega','leitura')), evento_em timestamptz not null,
 recebido_em timestamptz not null default now(), primary key(conector_id,evento_provedor)
);
alter table licitaflow_central.recibos_pendentes enable row level security;
revoke all on licitaflow_central.recibos_pendentes from public,anon,authenticated,service_role;
create or replace function public.central_registrar_recibo(p_token text,p_externo text,p_evento text,p_destino text,p_tipo text,p_em timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; alvo record;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or coalesce(p_externo,'') !~ '^[A-Za-z0-9_-]{4,128}$'
  or coalesce(p_evento,'') !~ '^[A-Za-z0-9_-]{4,128}$' or coalesce(p_destino,'') !~ '^[a-f0-9]{64}$'
  or p_tipo is null or p_tipo not in ('entrega','leitura')
  or p_em is null or p_em>now()+interval '5 minutes' or p_em<now()-interval '24 hours' then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended('lf-recibo:'||c.id::text,0));
 if not exists(select from licitaflow_central.conector(p_token) vigente where vigente.id=c.id)
  or exists(select from licitaflow_central.recibos r where r.conector_id=c.id and r.evento_provedor=p_evento)
 then return false;end if;
 select t.id,t.criado_em,i.ator_hash,i.ferramenta into alvo
 from licitaflow_central.tentativas t join licitaflow_central.interacoes i on i.id=t.interacao_id and i.conector_id=t.conector_id
 where t.conector_id=c.id and t.id_externo=p_externo;
 if found then
  if alvo.ator_hash is distinct from p_destino or p_em<alvo.criado_em-interval '5 seconds'
   or not licitaflow_central.pode(c,p_destino,alvo.ferramenta) then return false;end if;
  insert into licitaflow_central.recibos(tentativa_id,conector_id,evento_provedor,destinatario_hash,tipo,evento_em)
  values(alvo.id,c.id,p_evento,p_destino,p_tipo,p_em) on conflict do nothing;
  return found;
 end if;
 if not exists(select from licitaflow_central.tentativas t
  join licitaflow_central.interacoes i on i.id=t.interacao_id and i.conector_id=t.conector_id
  where t.conector_id=c.id and t.id_externo is null and t.criado_em>now()-interval '5 minutes'
   and i.ator_hash=p_destino and p_em>=t.criado_em-interval '5 seconds'
   and licitaflow_central.pode(c,p_destino,i.ferramenta)
   and not exists(select from licitaflow_central.marcos m where m.interacao_id=i.id and m.fase='falha_envio'))
 then return false;end if;
 delete from licitaflow_central.recibos_pendentes where conector_id=c.id and recebido_em<now()-interval '10 minutes';
 if (select count(*) from licitaflow_central.recibos_pendentes where conector_id=c.id)>=50 then return false;end if;
 insert into licitaflow_central.recibos_pendentes(conector_id,id_externo,evento_provedor,destinatario_hash,tipo,evento_em)
 values(c.id,p_externo,p_evento,p_destino,p_tipo,p_em) on conflict do nothing;
 return found;
end $$;
create function licitaflow_central.associar_recibos() returns trigger
language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; i licitaflow_central.interacoes;
begin
 perform pg_advisory_xact_lock(hashtextextended('lf-recibo:'||new.conector_id::text,0));
 select * into i from licitaflow_central.interacoes where id=new.interacao_id and conector_id=new.conector_id;
 select * into c from licitaflow_central.conectores where id=new.conector_id and revogado_em is null and expira_em>now();
 if c.id is not null and i.id is not null and licitaflow_central.pode(c,i.ator_hash,i.ferramenta) then
  insert into licitaflow_central.recibos(tentativa_id,conector_id,evento_provedor,destinatario_hash,tipo,evento_em,recebido_em)
  select new.id,p.conector_id,p.evento_provedor,p.destinatario_hash,p.tipo,p.evento_em,p.recebido_em
  from licitaflow_central.recibos_pendentes p
  where p.conector_id=new.conector_id and p.id_externo=new.id_externo
   and p.destinatario_hash=i.ator_hash and p.evento_em>=new.criado_em-interval '5 seconds'
   and p.recebido_em>=now()-interval '10 minutes' on conflict do nothing;
 end if;
 delete from licitaflow_central.recibos_pendentes p where p.conector_id=new.conector_id
  and (p.id_externo=new.id_externo or p.recebido_em<now()-interval '10 minutes');
 return new;
end $$;
revoke all on function licitaflow_central.associar_recibos() from public,anon,authenticated,service_role;
create trigger central_associar_recibos after update of id_externo on licitaflow_central.tentativas
 for each row when (old.id_externo is null and new.id_externo is not null)
 execute function licitaflow_central.associar_recibos();


create or replace function public.master_central_operacao(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.criado_em desc),'[]'::jsonb) from (
   select i.id,i.criado_em,i.ferramenta,
    (select jsonb_strip_nulls(jsonb_build_object('modelo',mo.modelo,'entrada',mo.entrada,'saida',mo.saida,'em',mo.em))
      from licitaflow_central.modelos_observados mo where mo.interacao_id=i.id) as uso_informado,
    coalesce((select jsonb_object_agg(m.fase,m.em) from licitaflow_central.marcos m where m.interacao_id=i.id),'{}'::jsonb) as marcos,
    (select min(r.evento_em) from licitaflow_central.recibos r join licitaflow_central.tentativas t on t.id=r.tentativa_id
      where t.interacao_id=i.id and r.tipo='entrega') as entrega_solicitante_em,
    (select min(r.evento_em) from licitaflow_central.recibos r join licitaflow_central.tentativas t on t.id=r.tentativa_id
      where t.interacao_id=i.id and r.tipo='leitura') as leitura_solicitante_em
   from licitaflow_central.interacoes i join public.empresas e on e.id=i.empresa_id and e.org_id=i.org_id
   where i.empresa_id=p_empresa and i.criado_em>=now()-interval '30 days' order by i.criado_em desc,i.id limit 30
 ) x);
end $$;

create or replace function licitaflow_central.monitoramento(empresa uuid)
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
    cross join (values('entrega'),('atividade')) t(sinal) where t.sinal='atividade' or r.tipo='entrega'
   ) e where e.em>now()-interval '24 hours' order by e.sinal,e.em desc,e.estado
  ) x
 )
 select coalesce(jsonb_object_agg(sinal,info),'{}'::jsonb) from med
$$;
commit;
