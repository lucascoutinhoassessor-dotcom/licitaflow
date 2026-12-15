# Otimização candidata: paginar sem reenfileirar páginas existentes

Documento para revisão; nenhum SQL deste arquivo é executado por deploy. Sem alteração de tabelas, índices, agenda, fonte, permissões ou retenção.

## Evidência e escopo

A coleta de Oportunidades é o primeiro alvo: 26.142 chamadas e 63.954 segundos acumulados no momento da medição, com estatísticas desde 27/11/2026. Isso não prova causa da pane de login. Na rotina atual, cada página recebida tenta reinserir todas as outras páginas do ciclo; PostgreSQL descarta colisões, mas só depois de processar as tentativas. O índice de unicidade existente é (tipo, ciclo, modalidade, controle, pagina), com controle padrão vazio. O gatilho existente só descarta inserções do tipo itens, que não passam neste bloco. Preservamos a descoberta de páginas em qualquer resposta, inclusive quando o total aumenta, e mantemos ON CONFLICT para concorrência. Nenhuma linha existente é alterada por este ajuste.

## Testes em PostgreSQL embarcado (PGlite)

Oito cenários passaram comparando estado final antigo/novo: sem páginas; primeiro lote; repetição; expansão; redução; 0/1 páginas; limite de 10 mil; e página ausente. Inclui isolamento de modalidade, ciclo e controle. Com 2.499 páginas já existentes e 12 repetições, passaram de 29.988 para 0 tentativas de inserção. Seis rodadas alternando a ordem: 212–223 ms antes e 31–38 ms depois **somente no trecho isolado**, não no Supabase nem na coleta inteira.

## Candidato, não executar em produção sem revisão

Primeiro validar o trecho no fluxo de coleta completo de homologação, incluindo crescimento/páginas ausentes, falha/retry e visibilidade de novo edital. Verificar novamente se o bloco, a identidade do índice, o valor padrão e os gatilhos continuam iguais. Produção: exigir janela combinada, backup restaurável e validação após mudança. Comparar páginas processadas, falhas e tempo acumulado por chamada antes/depois; reverter se houver perda de cobertura ou aumento de falhas. Não executar coleta manual em produção para benchmark.

```sql
do $revisao$
declare
  ddl text := pg_get_functiondef('licitaflow_coleta.tick()'::regprocedure);
  atual constant text := '      select j.tipo,j.ciclo,j.modalidade,p,j.inicio,j.fim from generate_series(2,(d->>''totalPaginas'')::integer) p on conflict do nothing;';
  novo constant text := '      select j.tipo,j.ciclo,j.modalidade,p.pagina,j.inicio,j.fim
       from (
        select generate_series(2,(d->>''totalPaginas'')::integer) as pagina
        except
        select existente.pagina from licitaflow_coleta.jobs existente
         where existente.tipo=j.tipo and existente.ciclo=j.ciclo and existente.modalidade=j.modalidade
           and existente.controle='''' and existente.pagina between 2 and (d->>''totalPaginas'')::integer
       ) p
       order by p.pagina
       on conflict do nothing;';
begin
  if ddl is null or (length(ddl)-length(replace(ddl,atual,''))) <> length(atual) then
    raise exception 'Definição diferente da revisada; não aplicar';
  end if;
  execute replace(ddl,atual,novo);
end
$revisao$;
```

## Reversão

```sql
do $revisao$
declare
  ddl text := pg_get_functiondef('licitaflow_coleta.tick()'::regprocedure);
  atual constant text := '      select j.tipo,j.ciclo,j.modalidade,p.pagina,j.inicio,j.fim
       from (
        select generate_series(2,(d->>''totalPaginas'')::integer) as pagina
        except
        select existente.pagina from licitaflow_coleta.jobs existente
         where existente.tipo=j.tipo and existente.ciclo=j.ciclo and existente.modalidade=j.modalidade
           and existente.controle='''' and existente.pagina between 2 and (d->>''totalPaginas'')::integer
       ) p
       order by p.pagina
       on conflict do nothing;';
  novo constant text := '      select j.tipo,j.ciclo,j.modalidade,p,j.inicio,j.fim from generate_series(2,(d->>''totalPaginas'')::integer) p on conflict do nothing;';
begin
  if ddl is null or (length(ddl)-length(replace(ddl,atual,''))) <> length(atual) then
    raise exception 'Definição diferente da revisada; não aplicar';
  end if;
  execute replace(ddl,atual,novo);
end
$revisao$;
```

## Teste reproduzível

Executar em ambiente isolado com a versão de PGlite aprovada e já instalada. Não usa dados, credenciais ou conexões de produção.

```js
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();
const a="      select 'abertas','c1',6,p,null::date,null::date from generate_series(2,$1) p on conflict do nothing;";
const b="      select 'abertas','c1',6,p.pagina,null::date,null::date\n       from (\n        select generate_series(2,$1) as pagina\n        except\n        select existente.pagina from licitaflow_coleta.jobs existente\n         where existente.tipo='abertas' and existente.ciclo='c1' and existente.modalidade=6\n           and existente.controle='' and existente.pagina between 2 and $1\n       ) p\n       order by p.pagina\n       on conflict do nothing;";
const prefix="insert into licitaflow_coleta.jobs(tipo,ciclo,modalidade,pagina,inicio,fim) ";
await db.exec(`create schema licitaflow_coleta;
create table licitaflow_coleta.jobs(id bigserial primary key, tipo text not null,ciclo text not null,modalidade integer not null default 0,controle text not null default '',pagina integer not null,inicio date,fim date,concluido bool default false,unique(tipo,ciclo,modalidade,controle,pagina));
create function licitaflow_coleta.bloquear() returns trigger language plpgsql as $$begin if new.tipo='itens' and not new.concluido then return null; end if; return new; end;$$;
create trigger teste before insert on licitaflow_coleta.jobs for each row execute function licitaflow_coleta.bloquear();`);
const snap=async()=> (await db.query("select tipo,ciclo,modalidade,controle,pagina,concluido from licitaflow_coleta.jobs order by 1,2,3,4,5")).rows;
for(const setup of [[],[100],[100,100],[10,100],[100,10],[0,1],[10000,10000],[100,100,'gap']]){
 const out=[];
 for(const version of [a,b]){
  await db.exec("truncate licitaflow_coleta.jobs restart identity; insert into licitaflow_coleta.jobs(tipo,ciclo,modalidade,controle,pagina) values ('abertas','c1',5,'',2),('abertas','c1',6,'other',2),('abertas','c0',6,'',2)");
  for(const lim of setup) {
   if(lim==='gap'){await db.exec("delete from licitaflow_coleta.jobs where tipo='abertas' and ciclo='c1' and modalidade=6 and controle='' and pagina=42");await db.query(prefix+version,[100]);}
   else await db.query(prefix+version,[lim]);
  }
  out.push(await snap());
 }
 if(JSON.stringify(out[0])!==JSON.stringify(out[1])) throw Error('regressão '+setup);
}
let vals=[];
for(let i=0;i<6;i++) for(const [name,version] of (i%2?[['novo',b],['atual',a]]:[['atual',a],['novo',b]])){
 await db.exec("truncate licitaflow_coleta.jobs restart identity");
 await db.query(prefix+a,[2500]);
 const t=performance.now();for(let r=0;r<12;r++)await db.query(prefix+version,[2500]);
 const ms=performance.now()-t;
 const ids=(await db.query("select last_value from licitaflow_coleta.jobs_id_seq")).rows[0].last_value;
 vals.push({name,ms:Math.round(ms),tentativas:Number(ids)-2499});
}
console.log(JSON.stringify({cenarios:8,resultados:vals}));await db.close();
```
