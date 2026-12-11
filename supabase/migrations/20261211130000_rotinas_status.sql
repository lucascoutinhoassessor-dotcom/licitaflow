begin;
-- LicitaForce · Rotinas automáticas e bases de dados (Master → Saúde do sistema).
-- Uma leitura só para o master: cada rotina agendada (pg_cron) com a última execução, falhas nas últimas 24 h,
-- o funcionamento da Sentinela (editais vigiados, verificados, atrasados, com erro) e a data mais recente das bases
-- coletadas no banco (catálogo de preços, contratos e fornecedores). Não altera nada. Pode rodar mais de uma vez.
-- Cada bloco confere se a tabela existe: num banco sem um coletor, o bloco volta vazio em vez de dar erro.

create or replace function public.master_rotinas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb := jsonb_build_object('gerado_em', now());
  v jsonb;
begin
  if not public.is_platform_admin() then
    raise exception 'Apenas o master consulta as rotinas' using errcode = '42501';
  end if;

  -- Rotinas do pg_cron com o prefixo da plataforma. O histórico do cron guarda só o último dia.
  if to_regclass('cron.job') is not null and to_regclass('cron.job_run_details') is not null then
    execute $q$
      select coalesce(jsonb_agg(x order by x->>'nome'), '[]'::jsonb) from (
        select jsonb_build_object(
          'nome', j.jobname, 'agenda', j.schedule, 'ativo', j.active,
          'ultima_inicio', u.start_time, 'ultima_fim', u.end_time, 'ultimo_status', u.status,
          'ultima_mensagem', left(u.return_message, 300),
          'execucoes_24h', coalesce(s.total, 0), 'falhas_24h', coalesce(s.falhas, 0),
          'ultima_falha', s.ultima_falha, 'mensagem_falha', left(f.return_message, 300)) x
        from cron.job j
        left join lateral (
          select d.start_time, d.end_time, d.status, d.return_message from cron.job_run_details d
          where d.jobid = j.jobid order by d.start_time desc nulls last limit 1) u on true
        left join lateral (
          select count(*) total, count(*) filter (where d.status = 'failed') falhas,
                 max(d.start_time) filter (where d.status = 'failed') ultima_falha
          from cron.job_run_details d where d.jobid = j.jobid and d.start_time > now() - interval '24 hours') s on true
        left join lateral (
          select d.return_message from cron.job_run_details d
          where d.jobid = j.jobid and d.status = 'failed' order by d.start_time desc nulls last limit 1) f on true
        where j.jobname like 'licitaflow-%') t
    $q$ into v;
    r := r || jsonb_build_object('rotinas', v);
  else
    r := r || jsonb_build_object('rotinas', null);
  end if;

  -- Sentinela: só os editais que ela deve vigiar agora (processos em andamento, módulo liberado, limite do plano).
  if to_regclass('licitaflow_sentinela.editais') is not null then
    with vig as (select distinct controle from licitaflow_sentinela.vigiados()),
    e as (select e.* from licitaflow_sentinela.editais e join vig on vig.controle = e.controle)
    select jsonb_build_object(
      'ativa', coalesce((select c.ativo from licitaflow_sentinela.config c where c.id), false),
      'vigiados', (select count(*) from vig),
      'verificados_24h', count(*) filter (where e.verificado_em > now() - interval '24 hours'),
      'nunca_verificados', (select count(*) from vig) - count(*) filter (where e.verificado_em is not null),
      'atrasados', count(*) filter (where e.proxima_em < now() - interval '1 hour'),
      'com_falha', count(*) filter (where e.falhas > 0),
      'ultima_verificacao', max(e.verificado_em),
      'ultimo_erro', (select left(x.ultimo_erro, 300) from e x where x.falhas > 0 and x.ultimo_erro is not null
                      order by x.tentado_em desc nulls last, x.controle limit 1),
      'eventos_24h', (select count(*) from public.sentinela_eventos s where s.created_at > now() - interval '24 hours'),
      'eventos_7d', (select count(*) from public.sentinela_eventos s where s.created_at > now() - interval '7 days'),
      'ultimo_evento', (select max(s.created_at) from public.sentinela_eventos s))
    into v from e;
    r := r || jsonb_build_object('sentinela', v);
  end if;

  -- Bases alimentadas pelos coletores do banco.
  if to_regclass('public.catalogo_compras') is not null then
    select jsonb_build_object('itens', count(*), 'atualizado_em', max(atualizado_em)) into v from public.catalogo_compras;
    if to_regclass('licitaflow_coleta.catalogo_carga') is not null then
      v := v || jsonb_build_object(
        'carga_concluida_em', (select max(concluida_em) from licitaflow_coleta.catalogo_carga),
        'erro', (select left(erro, 300) from licitaflow_coleta.catalogo_carga where erro is not null limit 1));
    end if;
    r := r || jsonb_build_object('catalogo', v);
  end if;
  if to_regclass('licitaflow_coleta.contratos_estado') is not null then
    select jsonb_build_object('ativa', s.ativo, 'ultima_coleta_em', s.ultima_coleta_em,
      'dia_mais_recente', (select max(dia) from licitaflow_coleta.contratos_jobs where concluido),
      'paginas_pendentes', (select count(*) from licitaflow_coleta.contratos_jobs where not concluido),
      'paginas_com_erro', (select count(*) from licitaflow_coleta.contratos_jobs where not concluido and erro is not null),
      'erro', (select left(erro, 300) from licitaflow_coleta.contratos_jobs where not concluido and erro is not null
               order by dia desc, pagina limit 1))
    into v from licitaflow_coleta.contratos_estado s where s.id;
    r := r || jsonb_build_object('contratos', v);
  end if;
  if to_regclass('public.fornecedores_resumo') is not null then
    select jsonb_build_object('empresas', count(*), 'atualizado_em', max(atualizado_em), 'contrato_mais_recente', max(ultimo))
    into v from public.fornecedores_resumo;
    r := r || jsonb_build_object('fornecedores', v);
  end if;
  return r;
end $$;
revoke all on function public.master_rotinas() from public, anon;
grant execute on function public.master_rotinas() to authenticated;
commit;
