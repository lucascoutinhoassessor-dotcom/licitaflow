-- Ensaio local. Não é migração de produção, não instala cron e não toca Turso/editais.
begin;
create schema licitaflow_dados_mercado;
revoke all on schema licitaflow_dados_mercado from public, anon, authenticated;

create table licitaflow_dados_mercado.bases (
  id text primary key check (id in ('homologadas','pca')),
  automatico boolean not null default false,
  worker_visto_em timestamptz,
  ultimo_sucesso timestamptz,
  atualizado_ate date,
  linhas integer check(linhas is null or linhas>0),
  versao text check(versao is null or versao~'^[0-9a-f]{64}$'),
  snapshot jsonb,
  check ((snapshot is null and versao is null) or (snapshot is not null and versao is not null))
);
create table licitaflow_dados_mercado.pedidos (
  id uuid primary key default gen_random_uuid(),
  base text not null references licitaflow_dados_mercado.bases(id),
  origem text not null check(origem in ('manual','automatica')),
  janela timestamp,
  estado text not null default 'na_fila' check(estado in ('na_fila','em_andamento','concluida','falhou')),
  solicitado_em timestamptz not null default now(),
  reservado_ate timestamptz,
  reserva uuid,
  encerrado_em timestamptz,
  motivo text check(motivo is null or motivo in ('fonte','validacao','expirou','sem_alteracao')),
  check ((origem='manual' and janela is null) or (origem='automatica' and janela is not null))
);
create unique index dados_mercado_uma_pendente_por_base on licitaflow_dados_mercado.pedidos(base)
  where estado in ('na_fila','em_andamento');
create unique index dados_mercado_uma_por_janela on licitaflow_dados_mercado.pedidos(base,janela)
  where janela is not null;
create index dados_mercado_recent on licitaflow_dados_mercado.pedidos(base,solicitado_em desc);
alter table licitaflow_dados_mercado.bases enable row level security;
alter table licitaflow_dados_mercado.pedidos enable row level security;
revoke all on all tables in schema licitaflow_dados_mercado from public,anon,authenticated;
insert into licitaflow_dados_mercado.bases(id) values ('homologadas'),('pca');

create function licitaflow_dados_mercado.janela(p_hora timestamptz) returns timestamp
language sql stable set search_path='' as $$
 select case when extract(hour from p_hora at time zone 'America/Sao_Paulo') in (1,7,10,13,16,19,22)
 then date_trunc('hour',p_hora at time zone 'America/Sao_Paulo') else null end
$$;
create function licitaflow_dados_mercado.limpar_expirados() returns void
language sql set search_path='' as $$
 update licitaflow_dados_mercado.pedidos set estado='falhou',motivo='expirou',encerrado_em=now(),reserva=null,reservado_ate=null
 where (estado='em_andamento' and reservado_ate<=now()) or (estado='na_fila' and solicitado_em<=now()-interval '1 hour')
$$;

create function public.admin_dados_mercado_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare saida jsonb;
begin
 perform public.exigir_admin();
 select jsonb_build_object('horarios',jsonb_build_array(1,7,10,13,16,19,22),'bases',jsonb_agg(jsonb_build_object(
  'base', b.id, 'automatico', b.automatico, 'worker_disponivel', coalesce(b.worker_visto_em>now()-interval '15 min',false),
  'ultimo_sucesso',b.ultimo_sucesso,'atualizado_ate',b.atualizado_ate,'linhas',b.linhas,
  'pedido',(select jsonb_build_object('id',p.id,'origem',p.origem,'estado',
    case when p.estado='em_andamento' and p.reservado_ate<=now() or p.estado='na_fila' and p.solicitado_em<=now()-interval '1 hour' then 'falhou' else p.estado end,
    'solicitado_em',p.solicitado_em,'motivo',
    case when p.estado='em_andamento' and p.reservado_ate<=now() or p.estado='na_fila' and p.solicitado_em<=now()-interval '1 hour' then 'expirou' else p.motivo end)
    from licitaflow_dados_mercado.pedidos p where p.base=b.id order by p.solicitado_em desc,p.id limit 1)
 ) order by b.id)) into saida from licitaflow_dados_mercado.bases b;
 return saida;
end $$;

create function public.admin_dados_mercado_pedir(p_base text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare visto timestamptz; ultimo timestamptz; pedido uuid;
begin
 perform public.exigir_admin();
 perform pg_advisory_xact_lock(800911,20261210);
 select worker_visto_em into visto from licitaflow_dados_mercado.bases where id=p_base for update;
 if not found then raise exception 'Base inválida' using errcode='22023'; end if;
 perform licitaflow_dados_mercado.limpar_expirados();
 if visto is null or visto<=now()-interval '15 min' then return jsonb_build_object('acao','indisponivel'); end if;
 select id into pedido from licitaflow_dados_mercado.pedidos where base=p_base and estado in ('na_fila','em_andamento');
 if pedido is not null then return jsonb_build_object('acao','ja_na_fila','pedido',pedido); end if;
 if exists(select 1 from licitaflow_dados_mercado.pedidos where estado in ('na_fila','em_andamento')) then
  return jsonb_build_object('acao','ocupada_outra');
 end if;
 select max(solicitado_em) into ultimo from licitaflow_dados_mercado.pedidos where base=p_base and origem='manual';
 if ultimo>now()-interval '5 min' then return jsonb_build_object('acao','aguarde','tentar_em',ultimo+interval '5 min'); end if;
 insert into licitaflow_dados_mercado.pedidos(base,origem) values (p_base,'manual') returning id into pedido;
 return jsonb_build_object('acao','agendada','pedido',pedido);
end $$;

create function public.svc_dados_mercado_proxima(p_base text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare janela_local timestamp:=licitaflow_dados_mercado.janela(now()); habilitado boolean;
 pedido licitaflow_dados_mercado.pedidos%rowtype;
begin
 -- Ordem única de locks: lock compartilhado entre bases antes de tocar qualquer fila.
 if not pg_try_advisory_xact_lock(800911,20261210) then return null; end if;
 select automatico into habilitado from licitaflow_dados_mercado.bases where id=p_base for update;
 if not found then raise exception 'Base inválida' using errcode='22023'; end if;
 update licitaflow_dados_mercado.bases set worker_visto_em=now() where id=p_base;
 perform licitaflow_dados_mercado.limpar_expirados();
 if habilitado and janela_local is not null and not exists(
   select 1 from licitaflow_dados_mercado.pedidos p where p.base=p_base and p.origem='manual' and p.estado='concluida'
   and date_trunc('hour',p.encerrado_em at time zone 'America/Sao_Paulo')=janela_local
 ) then
  insert into licitaflow_dados_mercado.pedidos(base,origem,janela) values(p_base,'automatica',janela_local) on conflict do nothing;
 end if;
 if exists(select 1 from licitaflow_dados_mercado.pedidos where estado='em_andamento') then return null; end if;
 select * into pedido from licitaflow_dados_mercado.pedidos
 where base=p_base and estado='na_fila'
 and (origem='manual' or not exists(select 1 from licitaflow_dados_mercado.pedidos
    where origem='manual' and estado='na_fila'))
 order by (origem='manual') desc,solicitado_em,id limit 1 for update skip locked;
 if not found then return null; end if;
 update licitaflow_dados_mercado.pedidos set estado='em_andamento',reserva=gen_random_uuid(),reservado_ate=now()+interval '10 min'
 where id=pedido.id returning * into pedido;
 return jsonb_build_object('id',pedido.id,'base',pedido.base,'origem',pedido.origem,'reserva',pedido.reserva,'reservado_ate',pedido.reservado_ate);
end $$;

create function public.svc_dados_mercado_concluir(p_id uuid,p_reserva uuid,p_snapshot text default null,p_ate date default null,p_linhas integer default null,p_motivo text default null,p_versao_esperada text default null,p_sem_alteracao boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare b text; d jsonb; sig text;
begin
 if not pg_try_advisory_xact_lock(800911,20261210) then return false; end if;
 select base into b from licitaflow_dados_mercado.pedidos where id=p_id;
 if not found then return false; end if;
 perform 1 from licitaflow_dados_mercado.bases where id=b for update;
 if (p_snapshot is not null or p_sem_alteracao is true) and exists(select 1 from licitaflow_dados_mercado.bases where id=b and versao is distinct from p_versao_esperada)
 then raise exception 'A versão ativa mudou' using errcode='40001'; end if;
 -- Token de lease impede que um processo lento sobrescreva uma rodada nova ou outra base.
 perform 1 from licitaflow_dados_mercado.pedidos
 where id=p_id and reserva=p_reserva and estado='em_andamento' and reservado_ate>now() for update;
 if not found then return false; end if;
 if p_sem_alteracao is true then
  if p_snapshot is not null or p_ate is not null or p_linhas is not null or p_motivo is not null then raise exception 'Confirmação de versão inválida' using errcode='22023'; end if;
  update licitaflow_dados_mercado.pedidos set estado='concluida',motivo='sem_alteracao',encerrado_em=now(),reserva=null,reservado_ate=null where id=p_id;
  return true;
 end if;
 if p_snapshot is null then
  update licitaflow_dados_mercado.pedidos set estado='falhou',motivo=case when p_motivo='fonte' then 'fonte' else 'validacao' end,
    encerrado_em=now(),reserva=null,reservado_ate=null where id=p_id;
  return true;
 end if;
 if octet_length(p_snapshot)>12582912 or p_ate is null or p_linhas is null or p_linhas<1
 or p_ate>(now() at time zone 'America/Sao_Paulo')::date
 or exists(select 1 from licitaflow_dados_mercado.bases where id=b and (atualizado_ate>p_ate or linhas>p_linhas)) then
  raise exception 'Carga recusada por limite ou perda de cobertura' using errcode='22023';
 end if;
 d=p_snapshot::jsonb;
 if jsonb_typeof(d)<>'object' or d->>'base' is distinct from b or d->>'versao' is distinct from '1'
 or d->>'escopo' is distinct from 'parcial' then raise exception 'Artefato incompatível com a base' using errcode='22023'; end if;
 sig=encode(sha256(convert_to(p_snapshot,'UTF8')),'hex');
 update licitaflow_dados_mercado.bases set snapshot=d,versao=sig,atualizado_ate=p_ate,linhas=p_linhas,ultimo_sucesso=now() where id=b;
 update licitaflow_dados_mercado.pedidos set estado='concluida',encerrado_em=now(),reserva=null,reservado_ate=null where id=p_id;
 return true;
end $$;

create function public.svc_dados_mercado_snapshot(p_base text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('versao',b.versao,'atualizado_ate',b.atualizado_ate,'linhas',b.linhas,'snapshot',b.snapshot)
 from licitaflow_dados_mercado.bases b where b.id=p_base
$$;

create function public.svc_dados_mercado_sinal(p_base text) returns boolean
language sql security definer set search_path='' as $$
 with atualizado as (update licitaflow_dados_mercado.bases set worker_visto_em=now() where id=p_base returning 1)
 select exists(select 1 from atualizado)
$$;
revoke all on function public.svc_dados_mercado_sinal(text) from public,anon,authenticated;
grant execute on function public.svc_dados_mercado_sinal(text) to service_role;

revoke all on all functions in schema licitaflow_dados_mercado from public,anon,authenticated;
revoke all on function public.admin_dados_mercado_status(),public.admin_dados_mercado_pedir(text) from public,anon;
grant execute on function public.admin_dados_mercado_status(),public.admin_dados_mercado_pedir(text) to authenticated;
revoke all on function public.svc_dados_mercado_proxima(text), public.svc_dados_mercado_concluir(uuid,uuid,text,date,integer,text,text,boolean) from public,anon,authenticated;
revoke all on function public.svc_dados_mercado_snapshot(text) from public,anon,authenticated;
grant execute on function public.svc_dados_mercado_snapshot(text) to service_role;
grant execute on function public.svc_dados_mercado_proxima(text), public.svc_dados_mercado_concluir(uuid,uuid,text,date,integer,text,text,boolean) to service_role;
commit;
