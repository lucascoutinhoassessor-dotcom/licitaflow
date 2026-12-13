-- Lixeira de processos: excluir guarda uma cópia do processo e de tudo que dependia dele (itens, linha do tempo,
-- prazos, tarefas, documentos e o que mais apontar para o processo) por 30 dias. Restaurar devolve tudo como era,
-- inclusive os vínculos que o banco tinha soltado (contratos, empenhos, salas do Pregão ao Vivo, sugestões do Radar).
-- Depois de 30 dias a cópia é apagada de vez.

create table if not exists public.processos_lixeira (
  id          uuid primary key,
  org_id      uuid not null references public.organizations (id) on delete cascade,
  empresa_id  uuid,
  numero      text,
  objeto      text,
  orgao_nome  text,
  etapa       text,
  excluido_por uuid references auth.users (id) on delete set null,
  excluido_em timestamptz not null default now(),
  linhas      jsonb not null default '[]'::jsonb,
  vinculos    jsonb not null default '[]'::jsonb
);
create index if not exists processos_lixeira_org on public.processos_lixeira (org_id, excluido_em desc);

alter table public.processos_lixeira enable row level security;
drop policy if exists processos_lixeira_sel on public.processos_lixeira;
create policy processos_lixeira_sel on public.processos_lixeira for select to authenticated using (public.is_member(org_id));
revoke insert, update, delete on public.processos_lixeira from authenticated, anon;
grant select on public.processos_lixeira to authenticated;

-- Coleta, a partir de linhas de uma tabela, o que o banco apagaria junto (on delete cascade) e o que ele soltaria
-- (on delete set null). Segue a cadeia: um item do processo apagado leva junto o que dependia do item.
create or replace function public.lixeira_coletar(p_tabela regclass, p_ids uuid[], p_linhas jsonb, p_vinculos jsonb, p_nivel int default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  fk record;
  filhos jsonb;
  ids_filhos uuid[];
  tem_id boolean;
  par jsonb;
begin
  if p_nivel > 6 or coalesce(array_length(p_ids, 1), 0) = 0 then
    return jsonb_build_object('linhas', p_linhas, 'vinculos', p_vinculos);
  end if;
  for fk in
    select c.conrelid::regclass as filho, a.attname::text as coluna, c.confdeltype as regra
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_attribute ap on ap.attrelid = c.confrelid and ap.attnum = c.confkey[1]
    where c.contype = 'f' and c.confrelid = p_tabela and array_length(c.conkey, 1) = 1 and ap.attname = 'id'
      and c.confdeltype in ('c', 'n')
    order by c.conrelid::regclass::text, a.attname
  loop
    select exists (select 1 from pg_attribute where attrelid = fk.filho and attname = 'id' and not attisdropped) into tem_id;
    if fk.regra = 'c' then
      execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from %s t where t.%I = any ($1)', fk.filho, fk.coluna)
        into filhos using p_ids;
      if jsonb_array_length(filhos) > 0 then
        p_linhas := p_linhas || jsonb_build_array(jsonb_build_object('tabela', fk.filho::text, 'dados', filhos));
        if tem_id then
          select array_agg((x ->> 'id')::uuid) into ids_filhos from jsonb_array_elements(filhos) x where x ->> 'id' ~ '^[0-9a-f-]{36}$';
          par := public.lixeira_coletar(fk.filho, ids_filhos, p_linhas, p_vinculos, p_nivel + 1);
          p_linhas := par -> 'linhas';
          p_vinculos := par -> 'vinculos';
        end if;
      end if;
    elsif tem_id then
      execute format('select coalesce(jsonb_agg(jsonb_build_array(t.id, t.%I)), ''[]''::jsonb) from %s t where t.%I = any ($1)', fk.coluna, fk.filho, fk.coluna)
        into filhos using p_ids;
      if jsonb_array_length(filhos) > 0 then
        p_vinculos := p_vinculos || jsonb_build_array(jsonb_build_object('tabela', fk.filho::text, 'coluna', fk.coluna, 'pares', filhos));
      end if;
    end if;
  end loop;
  return jsonb_build_object('linhas', p_linhas, 'vinculos', p_vinculos);
end;
$$;
revoke execute on function public.lixeira_coletar(regclass, uuid[], jsonb, jsonb, int) from public, anon, authenticated;

create or replace function public.lixeira_limpar()
returns int
language sql
security definer
set search_path = ''
as $$
  with apagados as (delete from public.processos_lixeira where excluido_em < now() - interval '30 days' returning 1)
  select count(*)::int from apagados;
$$;
revoke execute on function public.lixeira_limpar() from public, anon;
grant execute on function public.lixeira_limpar() to authenticated;

-- Manda um ou mais processos para a lixeira. Só quem pode editar na organização.
create or replace function public.processos_para_lixeira(p_ids uuid[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.processos;
  coleta jsonb;
  n int := 0;
begin
  perform public.lixeira_limpar();
  for p in select * from public.processos where id = any (p_ids) for update loop
    if not public.can_write(p.org_id) then
      raise exception 'Sem permissão para excluir este processo.' using errcode = '42501';
    end if;
    coleta := public.lixeira_coletar('public.processos'::regclass, array[p.id], '[]'::jsonb, '[]'::jsonb);
    insert into public.processos_lixeira (id, org_id, empresa_id, numero, objeto, orgao_nome, etapa, excluido_por, linhas, vinculos)
    values (p.id, p.org_id, p.empresa_id, p.numero, p.objeto, p.orgao_nome, p.etapa, auth.uid(),
            jsonb_build_array(jsonb_build_object('tabela', 'public.processos', 'dados', jsonb_build_array(to_jsonb(p)))) || (coleta -> 'linhas'),
            coleta -> 'vinculos')
    on conflict (id) do update set linhas = excluded.linhas, vinculos = excluded.vinculos, excluido_em = now(), excluido_por = excluded.excluido_por;
    delete from public.processos where id = p.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.processos_para_lixeira(uuid[]) from public, anon;
grant execute on function public.processos_para_lixeira(uuid[]) to authenticated;

-- Devolve o processo e tudo que foi junto. Linhas que já voltaram por outro caminho são ignoradas.
create or replace function public.processo_restaurar(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.processos_lixeira;
  bloco jsonb;
  linha jsonb;
  par jsonb;
  colunas text;
  inseridas int;
begin
  select * into l from public.processos_lixeira where id = p_id for update;
  if not found then
    raise exception 'Este processo não está mais na lixeira.' using errcode = 'P0002';
  end if;
  if not public.can_write(l.org_id) then
    raise exception 'Sem permissão para restaurar este processo.' using errcode = '42501';
  end if;
  if exists (select 1 from public.processos where id = p_id) then
    raise exception 'Este processo já existe.' using errcode = '23505';
  end if;
  for bloco in select value from jsonb_array_elements(l.linhas) loop
    if to_regclass(bloco ->> 'tabela') is null then continue; end if;
    select string_agg(quote_ident(attname), ', ' order by attnum) into colunas
    from pg_attribute
    where attrelid = (bloco ->> 'tabela')::regclass and attnum > 0 and not attisdropped and attgenerated = ''
      and bloco -> 'dados' -> 0 ? attname;
    for linha in select value from jsonb_array_elements(bloco -> 'dados') loop
      begin
        execute format('insert into %s (%s) overriding system value select %s from jsonb_populate_record(null::%s, $1) on conflict do nothing',
                       bloco ->> 'tabela', colunas, colunas, bloco ->> 'tabela') using linha;
        get diagnostics inseridas = row_count;
        if bloco ->> 'tabela' = 'public.processos' and inseridas = 0 then
          raise exception 'Já existe um processo com o mesmo edital nesta empresa. Exclua ou arquive o outro antes de restaurar.' using errcode = '23505';
        end if;
      exception when foreign_key_violation or check_violation then
        -- O que dependia de algo que já não existe (ex.: empresa excluída) não volta; o resto continua.
        if bloco ->> 'tabela' = 'public.processos' then raise; end if;
      end;
    end loop;
  end loop;
  for bloco in select value from jsonb_array_elements(l.vinculos) loop
    if to_regclass(bloco ->> 'tabela') is null then continue; end if;
    for par in select value from jsonb_array_elements(bloco -> 'pares') loop
      begin
        execute format('update %s set %I = $1 where id = $2 and %I is null', bloco ->> 'tabela', bloco ->> 'coluna', bloco ->> 'coluna')
          using (par ->> 1)::uuid, (par ->> 0)::uuid;
      exception when foreign_key_violation then null;
      end;
    end loop;
  end loop;
  delete from public.processos_lixeira where id = p_id;
end;
$$;
revoke execute on function public.processo_restaurar(uuid) from public, anon;
grant execute on function public.processo_restaurar(uuid) to authenticated;

create or replace function public.processo_excluir_definitivo(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.processos_lixeira where id = p_id;
  if v_org is null then return; end if;
  if not public.can_write(v_org) then
    raise exception 'Sem permissão para excluir este processo.' using errcode = '42501';
  end if;
  delete from public.processos_lixeira where id = p_id;
end;
$$;
revoke execute on function public.processo_excluir_definitivo(uuid) from public, anon;
grant execute on function public.processo_excluir_definitivo(uuid) to authenticated;
