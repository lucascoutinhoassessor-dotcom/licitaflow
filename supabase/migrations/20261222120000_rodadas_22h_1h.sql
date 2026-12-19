-- Base da Análise de mercado: mais duas rodadas automáticas, às 22h e à 1h (Brasília), mantendo o passo de 3 h
-- a partir das 19h. Agenda final: 1h, 7h, 10h, 13h, 16h, 19h e 22h.
--
-- As funções do acervo (licitaflow_dados_mercado.janela, admin_dados_mercado_status, admin_dados_mercado_historico…)
-- foram instaladas em produção fora das migrações. Por isso a troca é feita sobre o texto que está no banco:
-- toda lista 7,10,13,16,19 (com ou sem espaços) vira 1,7,10,13,16,19,22, e generate_series(7,19,3) vira a lista
-- nova. No fim confere a janela às 22h e à 1h; se não bater, a transação inteira é desfeita.
-- Idempotente: rodar de novo não muda nada.
begin;

do $$
declare
  f record;
  def text;
  novo text;
  trocadas int := 0;
begin
  if to_regnamespace('licitaflow_dados_mercado') is null then
    raise notice 'Esquema licitaflow_dados_mercado ausente: nada a fazer.';
    return;
  end if;

  for f in
    select p.oid
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.prokind = 'f'
      and (n.nspname = 'licitaflow_dados_mercado' or (n.nspname = 'public' and p.proname like '%dados_mercado%'))
  loop
    def := pg_get_functiondef(f.oid);
    novo := regexp_replace(def, '(?<![0-9,])7,(\s*)10,(\s*)13,(\s*)16,(\s*)19(?![0-9])', '1,\17,\210,\313,\416,\419,\422', 'g');
    novo := regexp_replace(novo, 'generate_series\(\s*7\s*,\s*19\s*,\s*3\s*\)', 'unnest(array[1,7,10,13,16,19,22])', 'g');
    if novo is distinct from def then
      execute novo;  -- pg_get_functiondef devolve CREATE OR REPLACE com dono, grants e search_path preservados
      trocadas := trocadas + 1;
    end if;
  end loop;
  raise notice 'Funções da Análise de mercado atualizadas: %', trocadas;

  -- Conferência: 22h e 1h viram janela; 2h e 23h continuam fora.
  if licitaflow_dados_mercado.janela(timestamp '2026-12-22 22:05' at time zone 'America/Sao_Paulo') is null
     or licitaflow_dados_mercado.janela(timestamp '2026-12-23 01:05' at time zone 'America/Sao_Paulo') is null
     or licitaflow_dados_mercado.janela(timestamp '2026-12-22 23:05' at time zone 'America/Sao_Paulo') is not null
     or licitaflow_dados_mercado.janela(timestamp '2026-12-23 02:05' at time zone 'America/Sao_Paulo') is not null then
    raise exception 'A janela das 22h/1h não ficou ativa: confira licitaflow_dados_mercado.janela à mão.';
  end if;
end $$;

-- Agenda do pg_cron que acorda o coletor da Análise de mercado (horas em UTC; Brasília = UTC-3):
-- 1h→04, 7h→10, 10h→13, 13h→16, 16h→19, 19h→22, 22h→01.
do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  perform cron.alter_job(jobid, schedule := '0 1,4,10,13,16,19,22 * * *')
  from cron.job where jobname = 'licitaforce-mercado-rodada';
end $$;

commit;
