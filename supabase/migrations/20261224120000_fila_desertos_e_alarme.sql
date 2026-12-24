-- Fila de desertos crescia sem parar: o coletor vivia no teto de 8 consultas por minuto e cada edital era conferido
-- três vezes, mesmo com todos os itens já decididos. Nenhum edital, item ou resultado é apagado aqui.
begin;
set local lock_timeout='10s';

-- Edital com todos os itens decididos (homologado, cancelado, deserto ou fracassado) não precisa de nova conferência.
do $$
declare d text:=replace(pg_get_functiondef('licitaflow_coleta.registrar_desertos(text,jsonb,integer)'::regprocedure),E'\r','');
begin
 if position('verificacoes_deserto=3' in d)>0 then return;end if;
 if position(E' end loop;\nend;' in d)=0 then raise exception 'Revisar registrar_desertos antes de aplicar';end if;
 execute replace(d,E' end loop;\nend;',E' end loop;\n if p_pagina=1 and jsonb_array_length(p_itens) between 1 and 499 and not exists(select 1 from jsonb_array_elements(p_itens) x\n   where coalesce(licitaflow_coleta.codigo_item(x->>''situacaoCompraItem'',x->>''situacaoCompraItemNome'',''situacao''),1) not in (2,3,4,5)) then\n  update public.oportunidades_indice set verificacoes_deserto=3 where controle=p_controle and verificacoes_deserto<3;\n end if;\nend;');
end $$;

-- A conferência nova substitui a antiga do mesmo edital que ainda não saiu da fila.
create or replace function licitaflow_coleta.agendar_desertos(p_limite integer default 200) returns integer
language plpgsql set search_path to '' as $$
declare n integer;
begin
 with alvo as (
  select o.controle,greatest(o.verificacoes_deserto+1,case when o.encerramento<now()-interval '20 days' then 3 when o.encerramento<now()-interval '7 days' then 2 else 1 end) v
   from public.oportunidades_indice o
   where o.verificacoes_deserto<3 and o.modalidade in (2,4,5,6,7,8)
     and o.encerramento>=now()-interval '30 days' and o.encerramento<now()-interval '2 days'
     and o.encerramento<now()-case o.verificacoes_deserto when 0 then interval '2 days' when 1 then interval '7 days' else interval '20 days' end
     and coalesce(o.situacao,1) not in (2,3)
   order by o.encerramento desc limit p_limite
   for update of o skip locked
 ), marcados as (
  update public.oportunidades_indice o set verificacoes_deserto=alvo.v from alvo where o.controle=alvo.controle returning o.controle,alvo.v
 ), trocados as (
  delete from licitaflow_coleta.jobs j using marcados m where j.tipo='desertos' and j.controle=m.controle and not j.concluido
   and j.request_id is null and j.ciclo<>m.controle||'/deserto-'||m.v
 )
 insert into licitaflow_coleta.jobs(tipo,ciclo,controle) select 'desertos',controle||'/deserto-'||v,controle from marcados on conflict do nothing;
 get diagnostics n=row_count;
 return n;
end;$$;

-- Até 12 consultas por rodada (o limite de 24 por minuto e a pausa pedida pela fonte continuam) e desertos mais recentes primeiro.
do $$
declare d text:=replace(pg_get_functiondef('licitaflow_coleta.tick()'::regprocedure),E'\r','');
begin
 if position('least(12-voo,24-janela)' in d)>0 then return;end if;
 if position('least(8-voo,24-janela)' in d)=0 or position('end end,pagina,id limit 1 for update skip locked' in d)=0 then
  raise exception 'Revisar tick antes de aplicar';end if;
 d:=replace(d,'least(8-voo,24-janela)','least(12-voo,24-janela)');
 execute replace(d,'end end,pagina,id limit 1 for update skip locked',
  'end end,case when tipo=''desertos'' then -pagina else pagina end,case when tipo=''desertos'' then -id else id end limit 1 for update skip locked');
end $$;

-- Tira da fila só as conferências repetidas (fica a mais nova de cada edital) e as de editais que já saíram do catálogo.
with fila as materialized (
 select id,controle,request_id,max(id) over (partition by controle) ultima from licitaflow_coleta.jobs
 where tipo='desertos' and not concluido and pagina=1
), sobra as (
 select f.id from fila f left join public.oportunidades_indice o on o.controle=f.controle
 where f.request_id is null and (o.controle is null or f.id<f.ultima)
)
delete from licitaflow_coleta.jobs j using sobra s where j.id=s.id and j.request_id is null and not j.concluido;

-- "Não encontrada na fonte" é resposta definitiva do PNCP, não falha. Sem limite configurado, vale o do plano (500 MB).
do $$
declare d text;
begin
 if to_regprocedure('licitaflow_coleta.diagnostico()') is null then return;end if;
 d:=replace(pg_get_functiondef('licitaflow_coleta.diagnostico()'::regprocedure),E'\r','');
 if position('524288000' in d)>0 then return;end if;
 if position('count(*) filter(where erro is not null) erros' in d)=0 or position('filter(where concluido and erro is not null) esgotados' in d)=0
  or position('nullif(current_setting(''app.limite_banco_bytes'',true),'''')::bigint;' in d)=0 then raise exception 'Revisar diagnostico antes de aplicar';end if;
 d:=replace(d,'count(*) filter(where erro is not null) erros','count(*) filter(where erro is not null and erro<>''Contratação não encontrada na fonte'') erros');
 d:=replace(d,'filter(where concluido and erro is not null) esgotados','filter(where concluido and erro is not null and erro<>''Contratação não encontrada na fonte'') esgotados');
 execute replace(d,'nullif(current_setting(''app.limite_banco_bytes'',true),'''')::bigint;','coalesce(nullif(current_setting(''app.limite_banco_bytes'',true),'''')::bigint,524288000);');
end $$;

-- Reaproveita antes o espaço das linhas atualizadas, para a tabela não voltar a inchar tão rápido.
alter table public.oportunidades_indice set (autovacuum_vacuum_scale_factor=0.05);
commit;
