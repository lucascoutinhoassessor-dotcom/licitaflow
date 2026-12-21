begin;
-- Sem nova tabela, retenção ou varredura dos documentos. Métricas das filas ativas.
create or replace function licitaflow_coleta.diagnostico() returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  filas jsonb;
  cargas jsonb := '[]'::jsonb;
  alertas text[] := '{}';
  tamanho bigint := pg_database_size(current_database());
  l record;
  v record;
  limite bigint := nullif(current_setting('app.limite_banco_bytes',true),'')::bigint;
  ultima timestamptz;
begin
  select coalesce(jsonb_agg(to_jsonb(f)),'[]'::jsonb) into filas from (
    select tipo, count(*) filter(where not concluido) pendentes,
      count(*) filter(where erro is not null) erros,
      count(*) filter(where concluido and erro is not null) esgotados,
      max(agendada_em) tentativa, max(concluida_em) filter(where concluido and erro is null) sucesso
    from licitaflow_coleta.jobs group by tipo
  ) f;
  for l in select * from jsonb_to_recordset(filas) as f(tipo text,pendentes bigint,esgotados bigint) loop
    if l.esgotados > 0 then alertas:=array_append(alertas,l.tipo||' com falhas sem nova tentativa'); end if;
    if l.pendentes > (case when l.tipo='desertos' then 25000 else 1500 end) then
      alertas:=array_append(alertas,'Fila elevada de '||l.tipo);
    end if;
  end loop;
  if limite>0 and tamanho>=limite*0.9 then alertas:=array_append(alertas,'Banco acima de 90% do limite configurado'); end if;
  if to_regclass('licitaflow_dados_mercado.pedidos') is not null and to_regclass('licitaflow_dados_mercado.bases') is not null then
    for v in execute $q$
      select b.id as base,b.automatico,b.worker_visto_em,b.ultimo_sucesso,b.atualizado_ate,b.linhas,
        max(p.solicitado_em) tentativa,max(p.encerrado_em) filter(where p.estado='concluida') confirmada,
        count(*) filter(where p.estado='falhou' and p.solicitado_em>=now()-interval '24 hours') falhas,
        count(*) filter(where p.estado in ('na_fila','em_andamento')) pendentes
      from licitaflow_dados_mercado.bases b left join licitaflow_dados_mercado.pedidos p on b.id=p.base
      group by b.id,b.automatico,b.worker_visto_em,b.ultimo_sucesso,b.atualizado_ate,b.linhas
    $q$ loop
      cargas:=cargas||jsonb_build_array(to_jsonb(v));
      if v.automatico and (v.confirmada is null or v.confirmada < now()-interval '13 hours') then
        alertas:=array_append(alertas,'Sem confirmação recente de '||v.base);
      end if;
      if v.falhas>=2 then alertas:=array_append(alertas,'Falhas repetidas em '||v.base); end if;
      if v.atualizado_ate is null or v.atualizado_ate < (now() at time zone 'America/Sao_Paulo')::date-3 then
        alertas:=array_append(alertas,'Recorte parcial atrasado de '||v.base);
      end if;
    end loop;
  end if;
  if to_regclass('net._http_response') is not null then
    -- O cron pode ter sucesso sem uma única página de atualização válida.
    execute $q$
      select max(created) from net._http_response where created>now()-interval '30 minutes'
        and status_code=200 and content like '%"mercados"%' and content like '%"fimDaLista":true%'
    $q$ into ultima;
    if ultima is null and exists(select from licitaflow_turso.config where ativo) then
      alertas:=array_append(alertas,'Sem página final do PNCP em 30 minutos');
    end if;
  end if;
  return jsonb_build_object('filas',filas,'cargas',cargas,'bytes',tamanho,'limite',limite,'alertas',alertas,'pagina_pncp',ultima);
end $$;
revoke all on function licitaflow_coleta.diagnostico() from public,anon,authenticated;

-- Conserva a autorização, o restante do corpo e as permissões da RPC instalada.
do $$
declare d text:=pg_get_functiondef('public.master_rotinas()'::regprocedure);
begin
  if position('licitaflow_coleta.diagnostico()' in d)>0 then return; end if;
  if position('return r;' in d)=0 or position('is_platform_admin()' in d)=0 then raise exception 'Revisar master_rotinas antes de aplicar'; end if;
  d:=replace(d,'where j.jobname like ''licitaflow-%''','where (j.jobname like ''licitaflow-%'' or j.jobname like ''licitaforce-%'')');
  d:=replace(d,'return r;', 'return r || jsonb_build_object(''coleta'',licitaflow_coleta.diagnostico());');
  execute d;
end $$;

-- Reabre só falhas temporárias de verificações existentes. Nunca um 404 ou uma chamada em voo.
create or replace function public.master_reprocessar_desertos() returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if public.is_platform_admin() is not true then raise exception 'Apenas o master' using errcode='42501'; end if;
  if not pg_try_advisory_xact_lock(73481041) then return 0; end if;
  with lote as (
    select j.id from licitaflow_coleta.jobs j
    where j.tipo='desertos' and j.concluido and j.request_id is null and not j.bloqueado
      and j.erro='Falha temporária na fonte' and j.concluida_em < now()-interval '1 hour'
      and exists(select from public.oportunidades_indice o where o.controle=j.controle)
    order by j.concluida_em limit 10 for update skip locked
  )
  update licitaflow_coleta.jobs j set concluido=false, concluida_em=null, tentativas=0, proxima_em=now()
  from lote where j.id=lote.id;
  get diagnostics n=row_count;
  return n;
end $$;
revoke all on function public.master_reprocessar_desertos() from public,anon;
grant execute on function public.master_reprocessar_desertos() to authenticated;

-- Um resumo por dia no mesmo sino do Master. Não consulta serviços externos.
create or replace function licitaflow_coleta.vigiar_base() returns void
language plpgsql security invoker set search_path='' as $$
declare avisos jsonb:=licitaflow_coleta.diagnostico()->'alertas'; chave text; mensagem text;
begin
  if jsonb_array_length(avisos)=0 then return; end if;
  chave:='vigia:base:'||(now() at time zone 'America/Sao_Paulo')::date;
  if not pg_try_advisory_xact_lock(73481049) then return; end if;
  select string_agg(x,'. ') into mensagem from jsonb_array_elements_text(avisos) x;
  insert into public.notificacoes_envios(user_id,org_id,origem,chaves,titulo,texto,link,canal)
    select pa.user_id,null,'vigia',array[chave],'Pendências na coleta de dados',left(mensagem,1000),'/master/saude#rotinas','push'
    from public.platform_admins pa where not exists (
      select from public.notificacoes_envios e where e.user_id=pa.user_id and e.origem='vigia' and e.chaves @> array[chave]);
end $$;
revoke all on function licitaflow_coleta.vigiar_base() from public,anon,authenticated;
do $$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('licitaforce-auditoria-base','37 * * * *','select licitaflow_coleta.vigiar_base()');
  end if;
end $$;
commit;
