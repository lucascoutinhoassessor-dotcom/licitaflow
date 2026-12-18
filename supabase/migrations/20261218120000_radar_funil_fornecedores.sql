-- Radar integrado ao funil, ações em massa (Radar e Processos) e carteira de fornecedores.
-- Tudo aditivo: nenhuma coluna ou tabela existente é apagada; dados existentes continuam válidos.
--
-- 1. Auditoria das ações individuais e em massa (Radar, Processos, Fornecedores). Só leitura para a equipe.
-- 2. Radar: arquivar e lixeira por cliente (status 'arquivada' e 'excluida'), sem tocar na base global
--    (oportunidades_indice) nem no processo. A linha da sugestão nunca é apagada: é ela que impede a mesma
--    contratação de voltar na próxima busca (unique empresa_id + controle).
-- 3. Radar: modo manual (padrão), semiautomático e automático, compatibilidade mínima, limite por dia e
--    etapa/coluna inicial. O automático só roda com o recurso "recurso-radar-automatico" liberado pelo master e
--    com a autorização registrada pelo cliente; nunca recria processo arquivado ou que está na lixeira.
-- 4. radar_adicionar: cria o processo no banco, de forma idempotente (trava a sugestão, confere o processo da
--    mesma contratação na empresa e usa o índice único processos_pncp_uniq).
-- 5. Processos: quem arquivou, ações em lote numa chamada só (mover, arquivar, desarquivar) e restauração em lote.
-- 6. Carteira de fornecedores (favoritos, carteira, notas) e vínculo com processo/item. O vínculo é filho do
--    processo: vai junto para a lixeira e volta na restauração.

-- 1. Auditoria ---------------------------------------------------------------------------------------------
create table if not exists public.acoes_auditoria (
  id         bigint generated always as identity primary key,
  org_id     uuid not null references public.organizations (id) on delete cascade,
  user_id    uuid references auth.users (id) on delete set null default auth.uid(),
  modulo     text not null check (modulo in ('radar', 'processos', 'fornecedores')),
  acao       text not null check (length(acao) between 1 and 80),
  quantidade integer not null default 0,
  ids        jsonb not null default '[]'::jsonb,
  falhas     jsonb not null default '[]'::jsonb,
  automatica boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists acoes_auditoria_org on public.acoes_auditoria (org_id, created_at desc);
alter table public.acoes_auditoria enable row level security;
drop policy if exists acoes_auditoria_ler on public.acoes_auditoria;
create policy acoes_auditoria_ler on public.acoes_auditoria for select to authenticated using (public.is_member(org_id) or public.is_platform_admin());
revoke all on public.acoes_auditoria from anon, authenticated;
grant select on public.acoes_auditoria to authenticated;

create or replace function public.auditar(p_org uuid, p_modulo text, p_acao text, p_ids jsonb, p_falhas jsonb default '[]'::jsonb, p_auto boolean default false)
returns void language sql security definer set search_path = '' as $$
  insert into public.acoes_auditoria (org_id, user_id, modulo, acao, quantidade, ids, falhas, automatica)
  values (p_org, auth.uid(), p_modulo, p_acao, coalesce(jsonb_array_length(p_ids), 0), coalesce(p_ids, '[]'::jsonb), coalesce(p_falhas, '[]'::jsonb), p_auto)
$$;
revoke execute on function public.auditar(uuid, text, text, jsonb, jsonb, boolean) from public, anon, authenticated;

-- 2. Radar: arquivar e lixeira --------------------------------------------------------------------------------
alter table public.radar_sugestoes drop constraint if exists radar_sugestoes_status_check;
alter table public.radar_sugestoes add constraint radar_sugestoes_status_check
  check (status in ('nova', 'adicionada', 'descartada', 'arquivada', 'excluida'));
alter table public.radar_sugestoes
  add column if not exists status_anterior text check (status_anterior is null or status_anterior in ('nova', 'adicionada', 'descartada', 'arquivada')),
  add column if not exists arquivado_em timestamptz,
  add column if not exists arquivado_por uuid references auth.users (id) on delete set null,
  add column if not exists excluido_em timestamptz,
  add column if not exists excluido_por uuid references auth.users (id) on delete set null,
  add column if not exists recomendada boolean not null default false,
  add column if not exists adicionada_auto boolean not null default false;
create index if not exists radar_sugestoes_visao on public.radar_sugestoes (org_id, status, pontuacao desc, encerramento);
create index if not exists radar_sugestoes_processo on public.radar_sugestoes (processo_id) where processo_id is not null;

-- 3. Radar: modos de adição ao funil ---------------------------------------------------------------------------
alter table public.radar_perfis
  add column if not exists modo text not null default 'manual',
  add column if not exists compat_min integer not null default 60,
  add column if not exists limite_dia integer not null default 5,
  add column if not exists etapa_inicial text not null default 'captacao',
  add column if not exists coluna_inicial uuid references public.processo_colunas (id) on delete set null,
  add column if not exists automacao_autorizada_em timestamptz,
  add column if not exists automacao_autorizada_por uuid references auth.users (id) on delete set null;
alter table public.radar_perfis drop constraint if exists radar_perfis_modo_check;
alter table public.radar_perfis add constraint radar_perfis_modo_check check (modo in ('manual', 'semiautomatico', 'automatico'));
alter table public.radar_perfis drop constraint if exists radar_perfis_compat_check;
alter table public.radar_perfis add constraint radar_perfis_compat_check check (compat_min between 0 and 100);
alter table public.radar_perfis drop constraint if exists radar_perfis_limite_dia_check;
alter table public.radar_perfis add constraint radar_perfis_limite_dia_check check (limite_dia between 1 and 20);
alter table public.radar_perfis drop constraint if exists radar_perfis_etapa_inicial_check;
alter table public.radar_perfis add constraint radar_perfis_etapa_inicial_check
  check (etapa_inicial in ('captacao', 'analise', 'proposta', 'disputa', 'habilitacao', 'recurso'));

-- O modo automático só vale com autorização registrada; trocar de modo limpa ou registra a autorização.
create or replace function licitaflow_radar.perfil_autorizacao() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.modo = 'automatico' and (tg_op = 'INSERT' or old.modo is distinct from 'automatico') then
    new.automacao_autorizada_em := now(); new.automacao_autorizada_por := auth.uid();
  elsif new.modo <> 'automatico' then
    new.automacao_autorizada_em := null; new.automacao_autorizada_por := null;
  end if;
  if new.coluna_inicial is not null and not exists (select 1 from public.processo_colunas c where c.id = new.coluna_inicial and c.org_id = new.org_id) then
    new.coluna_inicial := null;
  end if;
  return new;
end $$;
drop trigger if exists radar_perfis_autorizacao on public.radar_perfis;
create trigger radar_perfis_autorizacao before insert or update of modo, coluna_inicial on public.radar_perfis
  for each row execute function licitaflow_radar.perfil_autorizacao();

-- Processo da contratação na empresa que está na lixeira (o usuário excluiu).
create or replace function licitaflow_radar.na_lixeira(p_empresa uuid, p_controle text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.processos_lixeira l
    where l.empresa_id = p_empresa and l.linhas -> 0 -> 'dados' -> 0 ->> 'pncp_controle' = p_controle)
$$;
revoke execute on function licitaflow_radar.na_lixeira(uuid, text) from public, anon, authenticated;

-- Dados do processo a partir da compra guardada pelo Radar (mesmo mapeamento de dadosProcesso no app).
create or replace function licitaflow_radar.dados_processo(s public.radar_sugestoes) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'modalidade', case (s.compra ->> 'modalidadeId')::int
      when 6 then 'pregao_eletronico' when 7 then 'pregao_presencial' when 4 then 'concorrencia_eletronica'
      when 5 then 'concorrencia' when 8 then 'dispensa' when 9 then 'inexigibilidade'
      when 1 then 'leilao_eletronico' when 2 then 'dialogo_competitivo' when 3 then 'concurso'
      when 10 then 'manifestacao_interesse' when 11 then 'pre_qualificacao' when 12 then 'credenciamento'
      when 13 then 'leilao_presencial' else 'outra' end,
    'numero', s.compra ->> 'numeroCompra',
    'objeto', coalesce(nullif(s.objeto, ''), s.compra ->> 'objetoCompra', 'Contratação ' || s.controle),
    'orgao_nome', coalesce(s.orgao, s.compra -> 'orgaoEntidade' ->> 'razaoSocial'),
    'orgao_cnpj', s.compra -> 'orgaoEntidade' ->> 'cnpj',
    'uf', coalesce(s.uf, s.compra -> 'unidadeOrgao' ->> 'ufSigla'),
    'municipio', s.compra -> 'unidadeOrgao' ->> 'municipioNome',
    'valor_estimado', coalesce(s.valor, (s.compra ->> 'valorTotalEstimado')::numeric),
    'data_publicacao', s.publicacao,
    'data_abertura', s.encerramento,
    'data_limite_proposta', s.encerramento,
    'link_edital', case when s.controle ~ '^\d{14}-1-\d{1,9}/\d{4}$' then
      'https://pncp.gov.br/app/editais/' || split_part(s.controle, '-', 1) || '/' || split_part(s.controle, '/', 2) || '/' ||
      ltrim(split_part(split_part(s.controle, '-', 3), '/', 1), '0') end)
$$;
revoke execute on function licitaflow_radar.dados_processo(public.radar_sugestoes) from public, anon, authenticated;

-- Núcleo da adição ao funil (manual, semiautomática ou automática). Chamado com a sugestão já travada.
-- Devolve {processo_id, ja_existia}. Não confere permissão: quem chama confere.
create or replace function licitaflow_radar.adicionar_nucleo(s public.radar_sugestoes, p_dados jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_proc uuid; v_etapa text; v_coluna uuid; d jsonb; v_mod text;
begin
  select id into v_proc from public.processos where empresa_id = s.empresa_id and pncp_controle = s.controle limit 1;
  if v_proc is not null then
    update public.radar_sugestoes set status = 'adicionada', processo_id = v_proc, decidido_em = coalesce(decidido_em, now()),
      decidido_por = coalesce(decidido_por, auth.uid()) where id = s.id;
    return jsonb_build_object('processo_id', v_proc, 'ja_existia', true);
  end if;
  select coalesce(p.etapa_inicial, 'captacao'), p.coluna_inicial into v_etapa, v_coluna from public.radar_perfis p where p.empresa_id = s.empresa_id;
  v_etapa := coalesce(v_etapa, 'captacao');
  d := licitaflow_radar.dados_processo(s) || coalesce(p_dados, '{}'::jsonb);
  v_mod := d ->> 'modalidade';
  if v_mod is null or v_mod not in ('pregao_eletronico', 'dispensa_eletronica', 'concorrencia_eletronica', 'pregao_presencial', 'dispensa', 'inexigibilidade', 'concorrencia', 'outra',
      'leilao_eletronico', 'leilao_presencial', 'dialogo_competitivo', 'concurso', 'manifestacao_interesse', 'pre_qualificacao', 'credenciamento') then
    v_mod := 'outra';
  end if;
  begin
    insert into public.processos (org_id, empresa_id, etapa, coluna_id, prioridade, modalidade, numero, uasg, objeto, orgao_nome, orgao_cnpj, uf, municipio,
      pncp_controle, portal, link_edital, valor_estimado, data_publicacao, data_abertura, data_limite_proposta)
    values (s.org_id, s.empresa_id, v_etapa, v_coluna, 'media', v_mod, left(d ->> 'numero', 60), left(d ->> 'uasg', 20), left(coalesce(d ->> 'objeto', s.objeto), 4000),
      left(d ->> 'orgao_nome', 300), left(d ->> 'orgao_cnpj', 20), left(d ->> 'uf', 2), left(d ->> 'municipio', 120),
      s.controle, left(d ->> 'portal', 80), left(d ->> 'link_edital', 500), (d ->> 'valor_estimado')::numeric,
      (d ->> 'data_publicacao')::timestamptz, (d ->> 'data_abertura')::timestamptz, (d ->> 'data_limite_proposta')::timestamptz)
    returning id into v_proc;
  exception when unique_violation then
    -- Outro clique (ou a rodada automática) criou o mesmo processo ao mesmo tempo.
    select id into v_proc from public.processos where empresa_id = s.empresa_id and pncp_controle = s.controle limit 1;
    update public.radar_sugestoes set status = 'adicionada', processo_id = v_proc, decidido_em = coalesce(decidido_em, now()) where id = s.id;
    return jsonb_build_object('processo_id', v_proc, 'ja_existia', true);
  end;
  update public.radar_sugestoes set status = 'adicionada', processo_id = v_proc, decidido_em = now(), decidido_por = auth.uid(),
    adicionada_auto = p_auto, status_anterior = null where id = s.id;
  return jsonb_build_object('processo_id', v_proc, 'ja_existia', false, 'etapa', v_etapa, 'coluna_id', v_coluna);
end $$;
revoke execute on function licitaflow_radar.adicionar_nucleo(public.radar_sugestoes, jsonb, boolean) from public, anon, authenticated;

-- App: adiciona uma sugestão ao funil. p_dados (opcional) = campos montados no app a partir do PNCP atualizado.
create or replace function public.radar_adicionar(p_id bigint, p_dados jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.radar_sugestoes; r jsonb;
begin
  select * into s from public.radar_sugestoes where id = p_id for update;
  if not found or not public.can_write(s.org_id) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if s.status = 'excluida' then raise exception 'Esta oportunidade está na lixeira. Restaure antes de adicionar ao funil.'; end if;
  if p_dados is not null and jsonb_typeof(p_dados) <> 'object' then p_dados := null; end if;
  r := licitaflow_radar.adicionar_nucleo(s, p_dados, false);
  perform public.auditar(s.org_id, 'radar', 'adicionar_funil', jsonb_build_array(p_id));
  return r;
end $$;
revoke execute on function public.radar_adicionar(bigint, jsonb) from public, anon;
grant execute on function public.radar_adicionar(bigint, jsonb) to authenticated;

-- App: arquivar, excluir (lixeira), restaurar, descartar ou voltar para avaliar várias sugestões de uma vez.
-- Nunca mexe no processo nem na base global. Devolve {processados, falhas: [{id, motivo}]}.
create or replace function public.radar_acao(p_ids bigint[], p_acao text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.radar_sugestoes; ok jsonb := '[]'::jsonb; falhas jsonb := '[]'::jsonb; v_org uuid; v_novo text;
begin
  if p_acao not in ('arquivar', 'excluir', 'restaurar', 'descartar', 'reavaliar') then raise exception 'Ação inválida'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then return jsonb_build_object('processados', 0, 'falhas', '[]'::jsonb); end if;
  if cardinality(p_ids) > 5000 then raise exception 'No máximo 5.000 oportunidades por vez.'; end if;
  for s in select * from public.radar_sugestoes where id = any (p_ids) order by id for update loop
    if not public.can_write(s.org_id) then
      falhas := falhas || jsonb_build_object('id', s.id, 'motivo', case when public.is_member(s.org_id) then 'Sem permissão' else 'Não encontrada' end); continue;
    end if;
    v_org := s.org_id;
    v_novo := case p_acao
      when 'arquivar' then case when s.status in ('arquivada', 'excluida') then null else 'arquivada' end
      when 'excluir' then case when s.status = 'excluida' then null else 'excluida' end
      when 'restaurar' then case when s.status in ('arquivada', 'excluida', 'descartada') then
          case when s.status = 'excluida' and s.status_anterior = 'arquivada' then 'nova'
               when s.status = 'descartada' then 'nova'
               else coalesce(nullif(s.status_anterior, 'arquivada'), case when s.processo_id is not null then 'adicionada' else 'nova' end) end end
      when 'descartar' then case when s.status = 'nova' then 'arquivada' end
      when 'reavaliar' then case when s.status in ('descartada', 'arquivada') then 'nova' end
    end;
    if v_novo is null then
      falhas := falhas || jsonb_build_object('id', s.id, 'motivo', case p_acao when 'restaurar' then 'Não está arquivada nem na lixeira'
        when 'excluir' then 'Já está na lixeira' when 'arquivar' then 'Já está arquivada ou na lixeira' else 'Situação não permite' end);
      continue;
    end if;
    -- "adicionada" só volta se o processo ainda existir; senão volta para avaliação.
    if v_novo = 'adicionada' and not exists (select 1 from public.processos p where p.id = s.processo_id) then v_novo := 'nova'; end if;
    update public.radar_sugestoes set
      status = v_novo,
      status_anterior = case when v_novo in ('arquivada', 'excluida') then case when s.status in ('arquivada', 'excluida') then coalesce(s.status_anterior, 'nova') else s.status end else null end,
      arquivado_em = case when v_novo = 'arquivada' then now() when v_novo = 'excluida' then arquivado_em else null end,
      arquivado_por = case when v_novo = 'arquivada' then auth.uid() when v_novo = 'excluida' then arquivado_por else null end,
      excluido_em = case when v_novo = 'excluida' then now() else null end,
      excluido_por = case when v_novo = 'excluida' then auth.uid() else null end,
      decidido_em = case when v_novo = 'nova' then null else now() end,
      decidido_por = case when v_novo = 'nova' then null else auth.uid() end
    where id = s.id;
    ok := ok || to_jsonb(s.id);
  end loop;
  -- Ids que não existem ou não são visíveis contam como falha (sem revelar se existem em outra organização).
  falhas := falhas || coalesce((select jsonb_agg(jsonb_build_object('id', x, 'motivo', 'Não encontrada'))
    from unnest(p_ids) x where not exists (select 1 from public.radar_sugestoes s2 where s2.id = x)), '[]'::jsonb);
  if v_org is not null then perform public.auditar(v_org, 'radar', p_acao, ok, falhas); end if;
  return jsonb_build_object('processados', jsonb_array_length(ok), 'falhas', falhas);
end $$;
revoke execute on function public.radar_acao(bigint[], text) from public, anon;
grant execute on function public.radar_acao(bigint[], text) to authenticated;

-- Filtro das visões do Radar (a mesma regra da tela, para "selecionar todos os resultados filtrados").
create or replace function public.radar_ids_da_visao(p_org uuid, p_visao text, p_empresa uuid default null) returns bigint[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(p_org) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return array(select s.id from public.radar_sugestoes s
    left join public.radar_perfis p on p.empresa_id = s.empresa_id
    where s.org_id = p_org and (p_empresa is null or s.empresa_id = p_empresa)
      and case p_visao
        when 'todas' then s.status <> 'excluida'
        when 'nova' then s.status = 'nova' and (s.encerramento is null or s.encerramento > now())
        when 'recomendada' then s.status = 'nova' and (s.encerramento is null or s.encerramento > now()) and s.pontuacao >= coalesce(p.compat_min, 60)
        when 'adicionada' then s.status = 'adicionada'
        when 'arquivada' then s.status in ('arquivada', 'descartada')
        when 'excluida' then s.status = 'excluida'
        else false end
    order by s.id limit 5000);
end $$;
revoke execute on function public.radar_ids_da_visao(uuid, text, uuid) from public, anon;
grant execute on function public.radar_ids_da_visao(uuid, text, uuid) to authenticated;

-- Compatibilidade com o app antigo: radar_decidir aceita também arquivar/excluir.
create or replace function public.radar_decidir(p_id bigint, p_status text, p_processo uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.radar_sugestoes;
begin
  select * into s from public.radar_sugestoes where id = p_id;
  if not found or not public.can_write(s.org_id) then raise exception 'Acesso negado'; end if;
  if p_status not in ('nova', 'adicionada', 'descartada', 'arquivada', 'excluida') then raise exception 'Situação inválida'; end if;
  if p_processo is not null and not exists (select 1 from public.processos where id = p_processo and org_id = s.org_id) then raise exception 'Processo inválido'; end if;
  update public.radar_sugestoes set status = p_status, processo_id = coalesce(p_processo, processo_id),
    status_anterior = case when p_status in ('arquivada', 'excluida', 'descartada') and s.status not in ('arquivada', 'excluida', 'descartada') then s.status else status_anterior end,
    excluido_em = case when p_status = 'excluida' then now() else null end,
    arquivado_em = case when p_status = 'arquivada' then now() when p_status = 'excluida' then arquivado_em else null end,
    decidido_em = case when p_status = 'nova' then null else now() end, decidido_por = auth.uid()
  where id = p_id;
end $$;

-- Rodada: depois da busca, marca as recomendadas e, no modo automático, leva ao funil dentro do limite do dia.
create or replace function licitaflow_radar.automatizar(p_empresa uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  p public.radar_perfis; s public.radar_sugestoes; feitos integer := 0; hoje integer; ids jsonb := '[]'::jsonb; r jsonb;
begin
  select * into p from public.radar_perfis where empresa_id = p_empresa;
  if not found then return 0; end if;
  update public.radar_sugestoes set recomendada = (pontuacao >= p.compat_min)
    where empresa_id = p_empresa and status = 'nova' and recomendada is distinct from (pontuacao >= p.compat_min);
  if p.modo <> 'automatico' or p.automacao_autorizada_em is null or not coalesce(p.ativo, true)
     or not public.modulo_liberado(p.org_id, 'recurso-radar-automatico') then
    return 0;
  end if;
  select count(*) into hoje from public.radar_sugestoes
    where empresa_id = p_empresa and adicionada_auto and decidido_em >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  for s in select * from public.radar_sugestoes
      where empresa_id = p_empresa and status = 'nova' and recomendada and (encerramento is null or encerramento > now() + interval '24 hours')
      order by pontuacao desc, encerramento limit 200 for update skip locked loop
    exit when feitos >= p.limite_dia - hoje;
    -- Nunca recria o que o usuário excluiu; processo arquivado já existe e só é vinculado.
    if licitaflow_radar.na_lixeira(p_empresa, s.controle) then continue; end if;
    r := licitaflow_radar.adicionar_nucleo(s, null, true);
    if not (r ->> 'ja_existia')::boolean then feitos := feitos + 1; ids := ids || to_jsonb(s.id); end if;
  end loop;
  if feitos > 0 then perform public.auditar(p.org_id, 'radar', 'adicionar_funil_auto', ids, '[]'::jsonb, true); end if;
  return feitos;
end $$;
revoke execute on function licitaflow_radar.automatizar(uuid) from public, anon, authenticated;

-- A busca original vira buscar_base; buscar() = busca + automação. Quem chama buscar() (rodada e "Buscar agora")
-- passa a automatizar sem mudar.
do $$ begin
  if to_regprocedure('licitaflow_radar.buscar_base(uuid)') is null then
    alter function licitaflow_radar.buscar(uuid) rename to buscar_base;
  end if;
end $$;
create or replace function licitaflow_radar.buscar(p_empresa uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  n := licitaflow_radar.buscar_base(p_empresa);
  perform licitaflow_radar.automatizar(p_empresa);
  return n;
end $$;
revoke execute on function licitaflow_radar.buscar(uuid), licitaflow_radar.buscar_base(uuid) from public, anon, authenticated;

-- Contagem por visão para as abas do Radar (só a organização do usuário).
create or replace function public.radar_contagens(p_org uuid, p_empresa uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(p_org) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return (select jsonb_build_object(
      'todas', count(*) filter (where s.status <> 'excluida'),
      'nova', count(*) filter (where s.status = 'nova' and (s.encerramento is null or s.encerramento > now())),
      'recomendada', count(*) filter (where s.status = 'nova' and (s.encerramento is null or s.encerramento > now()) and s.pontuacao >= coalesce(p.compat_min, 60)),
      'adicionada', count(*) filter (where s.status = 'adicionada'),
      'arquivada', count(*) filter (where s.status in ('arquivada', 'descartada')),
      'excluida', count(*) filter (where s.status = 'excluida'))
    from public.radar_sugestoes s left join public.radar_perfis p on p.empresa_id = s.empresa_id
    where s.org_id = p_org and (p_empresa is null or s.empresa_id = p_empresa));
end $$;
revoke execute on function public.radar_contagens(uuid, uuid) from public, anon;
grant execute on function public.radar_contagens(uuid, uuid) to authenticated;

-- 5. Processos: lote numa chamada, com auditoria -------------------------------------------------------------
alter table public.processos add column if not exists arquivado_por uuid references auth.users (id) on delete set null;

-- p_acao: 'mover' (p_destino = etapa ou 'c:<coluna>'), 'arquivar', 'desarquivar'. Devolve {processados, falhas}.
create or replace function public.processos_lote(p_ids uuid[], p_acao text, p_destino text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.processos; ok jsonb := '[]'::jsonb; falhas jsonb := '[]'::jsonb; v_org uuid; v_coluna uuid;
begin
  if p_acao not in ('mover', 'arquivar', 'desarquivar') then raise exception 'Ação inválida'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then return jsonb_build_object('processados', 0, 'falhas', '[]'::jsonb); end if;
  if cardinality(p_ids) > 2000 then raise exception 'No máximo 2.000 processos por vez.'; end if;
  if p_acao = 'mover' then
    if p_destino like 'c:%' then
      begin v_coluna := substr(p_destino, 3)::uuid; exception when others then raise exception 'Coluna inválida'; end;
    elsif p_destino is null or p_destino not in ('captacao', 'analise', 'proposta', 'disputa', 'habilitacao', 'recurso', 'homologado', 'concluido', 'perdido', 'desistencia') then
      raise exception 'Etapa inválida';
    end if;
  end if;
  for p in select * from public.processos where id = any (p_ids) order by id for update loop
    if not public.can_write(p.org_id) then
      falhas := falhas || jsonb_build_object('id', p.id, 'motivo', case when public.is_member(p.org_id) then 'Sem permissão' else 'Não encontrado' end); continue;
    end if;
    if v_coluna is not null and not exists (select 1 from public.processo_colunas c where c.id = v_coluna and c.org_id = p.org_id) then
      falhas := falhas || jsonb_build_object('id', p.id, 'motivo', 'Coluna não existe mais'); continue;
    end if;
    v_org := p.org_id;
    if p_acao = 'arquivar' then
      if p.arquivado_em is not null then falhas := falhas || jsonb_build_object('id', p.id, 'motivo', 'Já arquivado'); continue; end if;
      update public.processos set arquivado_em = now(), arquivado_por = auth.uid() where id = p.id;
    elsif p_acao = 'desarquivar' then
      if p.arquivado_em is null then falhas := falhas || jsonb_build_object('id', p.id, 'motivo', 'Não está arquivado'); continue; end if;
      -- Volta para a mesma etapa/coluna; se a coluna do cliente foi apagada, o processo já caiu na etapa dele.
      update public.processos set arquivado_em = null, arquivado_por = null where id = p.id;
    elsif v_coluna is not null then
      update public.processos set coluna_id = v_coluna where id = p.id;
    else
      update public.processos set etapa = p_destino, coluna_id = null where id = p.id;
    end if;
    ok := ok || to_jsonb(p.id);
  end loop;
  falhas := falhas || coalesce((select jsonb_agg(jsonb_build_object('id', x, 'motivo', 'Não encontrado'))
    from unnest(p_ids) x where not exists (select 1 from public.processos p2 where p2.id = x)), '[]'::jsonb);
  if v_org is not null then perform public.auditar(v_org, 'processos', p_acao || coalesce(':' || p_destino, ''), ok, falhas); end if;
  return jsonb_build_object('processados', jsonb_array_length(ok), 'falhas', falhas);
end $$;
revoke execute on function public.processos_lote(uuid[], text, text) from public, anon;
grant execute on function public.processos_lote(uuid[], text, text) to authenticated;

-- Restaura vários processos da lixeira; cada um é independente (um conflito não desfaz os outros).
create or replace function public.processos_restaurar_lote(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x uuid; ok jsonb := '[]'::jsonb; falhas jsonb := '[]'::jsonb; v_org uuid;
begin
  if coalesce(cardinality(p_ids), 0) > 500 then raise exception 'No máximo 500 processos por vez.'; end if;
  foreach x in array coalesce(p_ids, '{}') loop
    select org_id into v_org from public.processos_lixeira where id = x;
    begin
      perform public.processo_restaurar(x);
      ok := ok || to_jsonb(x);
    exception when others then
      falhas := falhas || jsonb_build_object('id', x, 'motivo', sqlerrm);
    end;
  end loop;
  if v_org is not null and public.is_member(v_org) then perform public.auditar(v_org, 'processos', 'restaurar', ok, falhas); end if;
  return jsonb_build_object('processados', jsonb_array_length(ok), 'falhas', falhas);
end $$;
revoke execute on function public.processos_restaurar_lote(uuid[]) from public, anon;
grant execute on function public.processos_restaurar_lote(uuid[]) to authenticated;

-- 6. Carteira de fornecedores -----------------------------------------------------------------------------
create table if not exists public.fornecedores_carteira (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  -- Identificador estável: "cnpj:<14 dígitos>" ou "site:<domínio>" ou "nome:<nome normalizado>|<país>".
  chave       text not null check (chave ~ '^(cnpj:\d{14}|site:[a-z0-9.-]{3,200}|nome:.{2,240})$'),
  nome        text not null check (length(nome) between 1 and 240),
  pais        text check (pais is null or length(pais) <= 60),
  tipo        text check (tipo is null or length(tipo) <= 40),
  dados       jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 20000),
  favorito    boolean not null default false,
  na_carteira boolean not null default true,
  notas       text not null default '' check (length(notas) <= 4000),
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, chave)
);
create index if not exists fornecedores_carteira_org on public.fornecedores_carteira (org_id, updated_at desc);
alter table public.fornecedores_carteira enable row level security;
drop policy if exists fornecedores_carteira_ler on public.fornecedores_carteira;
drop policy if exists fornecedores_carteira_criar on public.fornecedores_carteira;
drop policy if exists fornecedores_carteira_editar on public.fornecedores_carteira;
drop policy if exists fornecedores_carteira_apagar on public.fornecedores_carteira;
create policy fornecedores_carteira_ler on public.fornecedores_carteira for select to authenticated using (public.is_member(org_id));
create policy fornecedores_carteira_criar on public.fornecedores_carteira for insert to authenticated with check (public.can_write(org_id));
create policy fornecedores_carteira_editar on public.fornecedores_carteira for update to authenticated using (public.can_write(org_id)) with check (public.can_write(org_id));
create policy fornecedores_carteira_apagar on public.fornecedores_carteira for delete to authenticated using (public.can_write(org_id));
revoke all on public.fornecedores_carteira from anon;
grant select, insert, update, delete on public.fornecedores_carteira to authenticated;

create table if not exists public.fornecedores_vinculos (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  carteira_id uuid not null references public.fornecedores_carteira (id) on delete cascade,
  processo_id uuid not null references public.processos (id) on delete cascade,
  item        text not null default '' check (length(item) <= 300),
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (carteira_id, processo_id, item)
);
create index if not exists fornecedores_vinculos_processo on public.fornecedores_vinculos (processo_id);
create index if not exists fornecedores_vinculos_org on public.fornecedores_vinculos (org_id);
alter table public.fornecedores_vinculos enable row level security;
drop policy if exists fornecedores_vinculos_ler on public.fornecedores_vinculos;
drop policy if exists fornecedores_vinculos_criar on public.fornecedores_vinculos;
drop policy if exists fornecedores_vinculos_apagar on public.fornecedores_vinculos;
create policy fornecedores_vinculos_ler on public.fornecedores_vinculos for select to authenticated using (public.is_member(org_id));
-- O processo e o fornecedor precisam ser da mesma organização do vínculo.
create policy fornecedores_vinculos_criar on public.fornecedores_vinculos for insert to authenticated with check (
  public.can_write(org_id)
  and exists (select 1 from public.processos p where p.id = processo_id and p.org_id = fornecedores_vinculos.org_id)
  and exists (select 1 from public.fornecedores_carteira c where c.id = carteira_id and c.org_id = fornecedores_vinculos.org_id));
create policy fornecedores_vinculos_apagar on public.fornecedores_vinculos for delete to authenticated using (public.can_write(org_id));
revoke all on public.fornecedores_vinculos from anon;
grant select, insert, delete on public.fornecedores_vinculos to authenticated;

-- Buscas de fornecedores: modo e texto livre (a busca por texto não exige item com código do catálogo).
alter table public.ia_fornecedores_buscas add column if not exists modo text not null default 'governo';

-- Página de uma visão do Radar (mesma regra de radar_ids_da_visao e radar_contagens), paginada no banco.
create or replace function public.radar_pagina(p_org uuid, p_visao text, p_empresa uuid default null, p_offset integer default 0, p_limite integer default 20, p_id bigint default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_total integer; v_linhas jsonb;
begin
  if not public.is_member(p_org) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  p_limite := least(greatest(coalesce(p_limite, 20), 1), 100);
  with base as (
    select s.*, coalesce(p.compat_min, 60) as compat_min from public.radar_sugestoes s
    left join public.radar_perfis p on p.empresa_id = s.empresa_id
    where s.org_id = p_org and (p_empresa is null or s.empresa_id = p_empresa)
      and (case when p_id is not null then s.id = p_id else case p_visao
        when 'todas' then s.status <> 'excluida'
        when 'nova' then s.status = 'nova' and (s.encerramento is null or s.encerramento > now())
        when 'recomendada' then s.status = 'nova' and (s.encerramento is null or s.encerramento > now()) and s.pontuacao >= coalesce(p.compat_min, 60)
        when 'adicionada' then s.status = 'adicionada'
        when 'arquivada' then s.status in ('arquivada', 'descartada')
        when 'excluida' then s.status = 'excluida'
        else false end end)
  )
  select (select count(*) from base),
         coalesce((select jsonb_agg(to_jsonb(b) order by
            case when p_visao in ('nova', 'recomendada', 'todas') then -b.pontuacao end, case when p_visao in ('nova', 'recomendada', 'todas') then b.encerramento end,
            coalesce(b.excluido_em, b.arquivado_em, b.decidido_em, b.created_at) desc, b.id desc)
           from (select * from base order by
            case when p_visao in ('nova', 'recomendada', 'todas') then -pontuacao end, case when p_visao in ('nova', 'recomendada', 'todas') then encerramento end,
            coalesce(excluido_em, arquivado_em, decidido_em, created_at) desc, id desc offset greatest(coalesce(p_offset, 0), 0) limit p_limite) b), '[]'::jsonb)
    into v_total, v_linhas;
  return jsonb_build_object('total', v_total, 'lista', v_linhas);
end $$;
revoke execute on function public.radar_pagina(uuid, text, uuid, integer, integer, bigint) from public, anon;
grant execute on function public.radar_pagina(uuid, text, uuid, integer, integer, bigint) to authenticated;

-- Adiciona várias sugestões ao funil numa chamada (até 100). Cada uma é independente.
create or replace function public.radar_adicionar_lote(p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.radar_sugestoes; r jsonb; ok jsonb := '[]'::jsonb; ja jsonb := '[]'::jsonb; falhas jsonb := '[]'::jsonb; v_org uuid;
begin
  if coalesce(cardinality(p_ids), 0) > 100 then raise exception 'No máximo 100 oportunidades por vez no funil.'; end if;
  for s in select * from public.radar_sugestoes where id = any (coalesce(p_ids, '{}')) order by pontuacao desc, id for update loop
    if not public.can_write(s.org_id) then falhas := falhas || jsonb_build_object('id', s.id, 'motivo', case when public.is_member(s.org_id) then 'Sem permissão' else 'Não encontrada' end); continue; end if;
    v_org := s.org_id;
    if s.status = 'excluida' then falhas := falhas || jsonb_build_object('id', s.id, 'motivo', 'Está na lixeira'); continue; end if;
    begin
      r := licitaflow_radar.adicionar_nucleo(s, null, false);
      if (r ->> 'ja_existia')::boolean then ja := ja || jsonb_build_object('id', s.id, 'processo_id', r ->> 'processo_id');
      else ok := ok || jsonb_build_object('id', s.id, 'processo_id', r ->> 'processo_id'); end if;
    exception when others then
      falhas := falhas || jsonb_build_object('id', s.id, 'motivo', sqlerrm);
    end;
  end loop;
  falhas := falhas || coalesce((select jsonb_agg(jsonb_build_object('id', x, 'motivo', 'Não encontrada'))
    from unnest(coalesce(p_ids, '{}')) x where not exists (select 1 from public.radar_sugestoes s2 where s2.id = x)), '[]'::jsonb);
  if v_org is not null then perform public.auditar(v_org, 'radar', 'adicionar_funil_lote', (select coalesce(jsonb_agg(e -> 'id'), '[]'::jsonb) from jsonb_array_elements(ok || ja) e), falhas); end if;
  return jsonb_build_object('adicionadas', ok, 'ja_existiam', ja, 'falhas', falhas);
end $$;
revoke execute on function public.radar_adicionar_lote(bigint[]) from public, anon;
grant execute on function public.radar_adicionar_lote(bigint[]) to authenticated;
