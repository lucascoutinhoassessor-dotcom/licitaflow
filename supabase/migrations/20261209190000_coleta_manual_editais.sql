-- O cron continua chamando disparar() sem parâmetros. O overload privado diferencia a execução
-- manual de editais sem mexer no destino nem no token já definidos na configuração do servidor.
create function licitaflow_turso.disparar(p_so_editais boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c licitaflow_turso.config; cabecalhos jsonb;
begin
  select * into c from licitaflow_turso.config where id;
  if not found or not c.ativo or c.token is null or to_regnamespace('net') is null then return false; end if;
  cabecalhos := jsonb_build_object('x-coleta',c.token,'Content-Type','application/json');
  if p_so_editais then cabecalhos := cabecalhos || jsonb_build_object('x-coleta-escopo','editais'); end if;
  perform net.http_post(url := c.url, headers := cabecalhos, body := '{}'::jsonb, timeout_milliseconds := 60000);
  return true;
end $$;
revoke all on function licitaflow_turso.disparar(boolean) from public, anon, authenticated, service_role;

create or replace function licitaflow_turso.disparar() returns boolean
language sql security definer set search_path = '' as $$
  select licitaflow_turso.disparar(false);
$$;
revoke all on function licitaflow_turso.disparar() from public, anon, authenticated;

-- Registro privado do pedido. Não altera o cron nem os cursores.
create table licitaflow_turso.coleta_manual (
  id uuid primary key default gen_random_uuid(),
  solicitado_por uuid not null,
  solicitado_em timestamptz not null default clock_timestamp(),
  iniciado_em timestamptz,
  concluido_em timestamptz,
  estado text not null default 'na_fila' check (estado in ('na_fila','em_andamento','concluida','parcial','falhou')),
  motivo text,
  gravados bigint
);
create index coleta_manual_recente on licitaflow_turso.coleta_manual (solicitado_em desc);
create table licitaflow_turso.coleta_lease (
  id boolean primary key default true check (id), lease uuid not null,
  ate timestamptz not null, pedido uuid
);
alter table licitaflow_turso.coleta_manual enable row level security;
alter table licitaflow_turso.coleta_lease enable row level security;
revoke all on licitaflow_turso.coleta_manual, licitaflow_turso.coleta_lease from public, anon, authenticated, service_role;

create function public.admin_coleta_editais_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r licitaflow_turso.coleta_manual;
begin
  if auth.uid() is null or not public.is_platform_admin() then raise exception 'Acesso restrito ao Master' using errcode='42501'; end if;
  select * into r from licitaflow_turso.coleta_manual order by solicitado_em desc limit 1;
  return jsonb_build_object('pedido', case when r.id is null then null else to_jsonb(r) - 'solicitado_por' end);
end $$;

create function public.admin_coleta_editais_pedir() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare agora timestamptz := clock_timestamp(); r licitaflow_turso.coleta_manual; disparou boolean := false;
begin
  if auth.uid() is null or not public.is_platform_admin() then raise exception 'Acesso restrito ao Master' using errcode='42501'; end if;
  -- Só serializa as alterações pequenas desta fila/lease, nunca espera o PNCP.
  perform pg_advisory_xact_lock(73481073);
  if not public.turso_coleta_ativa() then return jsonb_build_object('acao','desativada'); end if;
  if to_regclass('cron.job') is null then return jsonb_build_object('acao','desativada'); end if;
  if not exists(select 1 from cron.job where jobname='licitaflow-turso-coleta' and active) then
    return jsonb_build_object('acao','desativada');
  end if;
  update licitaflow_turso.coleta_manual set estado='falhou', motivo='prazo', concluido_em=agora
    where estado in ('na_fila','em_andamento') and solicitado_em < agora - interval '15 minutes';
  select * into r from licitaflow_turso.coleta_manual order by solicitado_em desc limit 1;
  if r.estado in ('na_fila','em_andamento') then return jsonb_build_object('acao','ja_na_fila'); end if;
  if r.solicitado_em > agora - interval '5 minutes' then
    return jsonb_build_object('acao','aguarde','tentar_em',r.solicitado_em + interval '5 minutes');
  end if;
  delete from licitaflow_turso.coleta_manual where solicitado_em < agora - interval '90 days';
  insert into licitaflow_turso.coleta_manual(solicitado_por,solicitado_em) values (auth.uid(),agora) returning * into r;
  -- Não dispara se já há uma execução (mesmo coletor) ou se o cron está despachando neste instante.
  -- net.http_post, dentro do disparador privado, só sai após o commit. O lease da API impede consumir duas vezes em paralelo.
  if not exists(select 1 from licitaflow_turso.coleta_lease where id and ate > clock_timestamp())
     and pg_try_advisory_xact_lock(73481050) then
    begin
      disparou := coalesce(licitaflow_turso.disparar(true), false);
    exception when others then
      -- O cron já existente pode consumir o pedido; não apaga o registro nem repassa detalhes internos.
      disparou := false;
    end;
  end if;
  return jsonb_build_object('acao','agendada','pedido',r.id,'disparo',disparou);
end $$;

-- Todas as execuções do endpoint (cron) disputam a mesma concessão. A função Vercel dura no máximo 60 s;
-- uma concessão órfã fica livre após 90 s. O UUID impede uma confirmação antiga de liberar uma nova execução.
create function public.turso_coleta_adquirir() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare agora timestamptz := clock_timestamp(); p uuid; l uuid := gen_random_uuid();
begin
  perform pg_advisory_xact_lock(73481073);
  if exists(select 1 from licitaflow_turso.coleta_lease where id and ate > agora) then return jsonb_build_object('ocupado',true); end if;
  update licitaflow_turso.coleta_manual set estado='falhou', motivo='prazo', concluido_em=agora
    where estado in ('na_fila','em_andamento') and solicitado_em < agora - interval '15 minutes';
  select id into p from licitaflow_turso.coleta_manual where estado in ('na_fila','em_andamento') order by solicitado_em limit 1;
  insert into licitaflow_turso.coleta_lease(id,lease,ate,pedido) values(true,l,agora + interval '90 seconds',p)
    on conflict(id) do update set lease=excluded.lease, ate=excluded.ate, pedido=excluded.pedido;
  if p is not null then update licitaflow_turso.coleta_manual set estado='em_andamento', iniciado_em=agora, motivo=null where id=p; end if;
  return jsonb_build_object('lease',l,'pedido',p);
end $$;

create function public.turso_coleta_concluir(p_lease uuid, p_estado text, p_motivo text, p_gravados bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare p uuid;
begin
  if p_estado is null or p_estado not in ('concluida','parcial','falhou','na_fila') then return false; end if;
  perform pg_advisory_xact_lock(73481073);
  delete from licitaflow_turso.coleta_lease where id and lease=p_lease returning pedido into p;
  if not found then return false; end if;
  if p is not null then
    update licitaflow_turso.coleta_manual set estado=p_estado,
      concluido_em=case when p_estado='na_fila' then null else clock_timestamp() end,
      motivo=case when p_motivo in ('pausa','cota','fonte','rodada','tempo') then p_motivo end,
      gravados=greatest(0,coalesce(p_gravados,0))
    where id=p and estado='em_andamento';
  end if;
  return true;
end $$;

revoke all on function public.admin_coleta_editais_status(), public.admin_coleta_editais_pedir() from public, anon, authenticated, service_role;
grant execute on function public.admin_coleta_editais_status(), public.admin_coleta_editais_pedir() to authenticated;
revoke all on function public.turso_coleta_adquirir(), public.turso_coleta_concluir(uuid,text,text,bigint) from public, anon, authenticated, service_role;
grant execute on function public.turso_coleta_adquirir(), public.turso_coleta_concluir(uuid,text,text,bigint) to service_role;
