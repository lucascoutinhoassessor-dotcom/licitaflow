-- Candidato: orçamentos e histórico imutável da aba Planilhas.
-- Não contém dados de produção, backfill ou alteração de grants existentes.
begin;
create schema licitaflow_planilhas;
revoke all on schema licitaflow_planilhas from public, anon, authenticated, service_role;

create table licitaflow_planilhas.acessos (
  org_id uuid not null,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  usuario_id uuid not null,
  concedido_por uuid references auth.users(id) on delete set null,
  primary key (org_id, empresa_id, usuario_id),
  foreign key (org_id, usuario_id) references public.memberships(org_id,user_id) on delete cascade
);
create table licitaflow_planilhas.orcamentos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  titulo text not null check (char_length(titulo) between 1 and 140),
  revisao int not null check (revisao between 1 and 12),
  criado_por uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default statement_timestamp(),
  alterado_em timestamptz not null default statement_timestamp(),
  unique(org_id,empresa_id,id)
);
create index planilhas_orcamentos_lista on licitaflow_planilhas.orcamentos(org_id,empresa_id,alterado_em desc,id);
create table licitaflow_planilhas.versoes (
  org_id uuid not null,
  empresa_id uuid not null,
  orcamento_id uuid not null,
  revisao int not null check (revisao between 1 and 12),
  operacao uuid not null,
  dados jsonb not null,
  bytes int generated always as (octet_length(dados::text)) stored,
  restaurada_de int,
  criado_por uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default statement_timestamp(),
  primary key (org_id,empresa_id,orcamento_id,revisao),
  unique(org_id,empresa_id,operacao),
  foreign key (org_id,empresa_id,orcamento_id) references licitaflow_planilhas.orcamentos(org_id,empresa_id,id) on delete cascade,
  check (octet_length(dados::text) <= 65536),
  check (restaurada_de is null or restaurada_de between 1 and revisao-1)
);
alter table licitaflow_planilhas.acessos enable row level security;
alter table licitaflow_planilhas.orcamentos enable row level security;
alter table licitaflow_planilhas.versoes enable row level security;
revoke all on all tables in schema licitaflow_planilhas from public, anon, authenticated, service_role;

-- A empresa ativa deve pertencer à organização indicada, independentemente do filtro do cliente.
create function licitaflow_planilhas.papel(p_org uuid,p_empresa uuid)
returns text language plpgsql stable security invoker set search_path = '' as $$
declare v_papel text;
begin
  if auth.uid() is not null and p_org is not null and p_empresa is not null and public.can_write(p_org)
    and public.modulo_liberado(p_org,'planilhas')
    and public.modulo_liberado(p_org,'recurso-planilhas-engenharia')
  then
    select m.papel into v_papel from public.memberships m
      join public.organizations o on o.id=m.org_id and not o.suspensa and o.plano <> 'cancelado'
      join public.empresas e on e.id=p_empresa and e.org_id=m.org_id and e.ativa
      where m.org_id=p_org and m.user_id=auth.uid();
  end if;
  return v_papel;
end $$;
revoke all on function licitaflow_planilhas.papel(uuid,uuid) from public,anon,authenticated,service_role;

-- Owner/admin podem conceder/revogar apenas a membros da própria organização e para a empresa indicada.
create function public.planilhas_engenharia_acesso(p_org uuid,p_empresa uuid,p_usuario uuid,p_autorizar boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(licitaflow_planilhas.papel(p_org,p_empresa),'') not in ('owner','admin')
    then raise exception 'Acesso negado' using errcode='42501'; end if;
  if p_usuario is null or p_autorizar is null then raise exception 'Acesso incompleto' using errcode='22023'; end if;
  -- Compartilha o lock de mutações do orçamento, por organização.
  perform 1 from public.organizations where id=p_org for no key update;
  perform 1 from public.empresas where id=p_empresa and org_id=p_org and ativa for share;
  if coalesce(licitaflow_planilhas.papel(p_org,p_empresa),'') not in ('owner','admin')
    then raise exception 'Acesso negado' using errcode='42501'; end if;
  if p_autorizar then
    if not exists(select 1 from public.memberships where org_id=p_org and user_id=p_usuario and papel='membro')
      then raise exception 'Participante não elegível' using errcode='42501'; end if;
    insert into licitaflow_planilhas.acessos(org_id,empresa_id,usuario_id,concedido_por)
      values (p_org,p_empresa,p_usuario,auth.uid()) on conflict do nothing;
  else
    delete from licitaflow_planilhas.acessos where org_id=p_org and empresa_id=p_empresa and usuario_id=p_usuario;
  end if;
  return true;
end $$;
revoke all on function public.planilhas_engenharia_acesso(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.planilhas_engenharia_acesso(uuid,uuid,uuid,boolean) to authenticated;

-- Uma versão é um documento completo reabrível, não um arquivo binário nem um cálculo histórico refeito.
create function licitaflow_planilhas.validar(p_dados jsonb)
returns void language plpgsql immutable security invoker set search_path = '' as $$
declare v_itens jsonb;
declare v_titulo text;
begin
  if p_dados is null or jsonb_typeof(p_dados) is distinct from 'object' or octet_length(p_dados::text)>65536
    then raise exception 'Orçamento inválido ou acima de 64 KiB' using errcode='22023'; end if;
  if not (p_dados ?& array['formato','titulo','itens','bdi'])
     or exists(select 1 from jsonb_object_keys(p_dados) k where k not in ('formato','titulo','itens','bdi','referencias','processo'))
     or p_dados->'formato' <> '1'::jsonb or jsonb_typeof(p_dados->'titulo') <> 'string'
     or (p_dados ? 'processo' and (jsonb_typeof(p_dados->'processo')<>'string' or char_length(p_dados->>'processo')>100))
     or jsonb_typeof(p_dados->'itens') <> 'array' or jsonb_typeof(p_dados->'bdi') <> 'object'
     or (p_dados ? 'referencias' and jsonb_typeof(p_dados->'referencias') <> 'array')
    then raise exception 'Formato de orçamento inválido' using errcode='22023'; end if;
  v_itens := p_dados->'itens'; v_titulo := trim(p_dados->>'titulo');
  if char_length(v_titulo) not between 1 and 140 or jsonb_array_length(v_itens) not between 1 and 60
     or exists (select 1 from jsonb_array_elements(v_itens) i where jsonb_typeof(i)<>'object')
    then raise exception 'Título ou itens inválidos' using errcode='22023'; end if;
end $$;
revoke all on function licitaflow_planilhas.validar(jsonb) from public,anon,authenticated,service_role;

create function public.planilhas_engenharia_orcamentos(
  p_acao text,p_org uuid,p_empresa uuid,p_orcamento uuid default null,p_revisao int default null,
  p_operacao uuid default null,p_dados jsonb default null,p_restaurar int default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_papel text;
declare v_orc licitaflow_planilhas.orcamentos;
declare v_ver licitaflow_planilhas.versoes;
declare v_dados jsonb;
declare v_revisao int;
declare v_id uuid;
declare v_mesma boolean;
begin
  v_papel := licitaflow_planilhas.papel(p_org,p_empresa);
  if coalesce(v_papel,'') not in ('owner','admin','membro') or
    (v_papel='membro' and not exists(select 1 from licitaflow_planilhas.acessos a
      where a.org_id=p_org and a.empresa_id=p_empresa and a.usuario_id=auth.uid()))
    then raise exception 'Acesso negado' using errcode='42501'; end if;

  if p_acao='listar' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'titulo',o.titulo,'revisao',o.revisao,'alteradoEm',o.alterado_em)
      order by o.alterado_em desc,o.id),'[]') from licitaflow_planilhas.orcamentos o where o.org_id=p_org and o.empresa_id=p_empresa);
  end if;

  if p_acao='historico' then
    return (select coalesce(jsonb_agg(jsonb_build_object('revisao',v.revisao,'titulo',v.dados->>'titulo','criadoEm',v.criado_em,
      'restauradaDe',v.restaurada_de) order by v.revisao desc),'[]') from licitaflow_planilhas.versoes v
      where v.org_id=p_org and v.empresa_id=p_empresa and v.orcamento_id=p_orcamento);
  end if;

  if p_acao='ler' then
    return (select jsonb_build_object('id',o.id,'revisao',v.revisao,'revisaoAtual',o.revisao,'dados',v.dados)
      from licitaflow_planilhas.orcamentos o join licitaflow_planilhas.versoes v
      on v.org_id=o.org_id and v.empresa_id=o.empresa_id and v.orcamento_id=o.id and v.revisao=coalesce(p_revisao,o.revisao)
      where o.org_id=p_org and o.empresa_id=p_empresa and o.id=p_orcamento);
  end if;

  if p_acao is distinct from 'salvar' or p_operacao is null or p_revisao is null or p_revisao not between 0 and 12
    or (p_restaurar is not null and p_restaurar not between 1 and 12)
    or (p_orcamento is null and (p_revisao<>0 or p_restaurar is not null))
    or (p_orcamento is not null and p_revisao<1) or (p_restaurar is not null and p_dados is not null)
    then raise exception 'Operação inválida' using errcode='22023'; end if;

  -- Serializa quota total da organização, concorrência de versões e revogação por empresa.
  perform 1 from public.organizations where id=p_org for no key update;
  perform 1 from public.empresas where id=p_empresa and org_id=p_org and ativa for share;
  v_papel := licitaflow_planilhas.papel(p_org,p_empresa);
  if coalesce(v_papel,'') not in ('owner','admin','membro') or
    (v_papel='membro' and not exists(select 1 from licitaflow_planilhas.acessos a
      where a.org_id=p_org and a.empresa_id=p_empresa and a.usuario_id=auth.uid()))
    then raise exception 'Acesso negado' using errcode='42501'; end if;

  if p_orcamento is not null then
    select o.* into v_orc from licitaflow_planilhas.orcamentos o
      where o.org_id=p_org and o.empresa_id=p_empresa and o.id=p_orcamento;
    if not found then raise exception 'Orçamento indisponível' using errcode='42501'; end if;
  end if;

  if p_restaurar is not null then
    select v.dados into v_dados from licitaflow_planilhas.versoes v
      where v.org_id=p_org and v.empresa_id=p_empresa and v.orcamento_id=p_orcamento and v.revisao=p_restaurar;
    if not found then raise exception 'Versão indisponível' using errcode='42501'; end if;
  else
    v_dados := p_dados;
  end if;
  perform licitaflow_planilhas.validar(v_dados);

  select v.* into v_ver from licitaflow_planilhas.versoes v
    where v.org_id=p_org and v.empresa_id=p_empresa and v.operacao=p_operacao;
  if found then
    if v_ver.criado_por is distinct from auth.uid() or v_ver.dados is distinct from v_dados
      or v_ver.restaurada_de is distinct from p_restaurar
      or v_ver.revisao<>p_revisao+1 or (p_orcamento is not null and v_ver.orcamento_id<>p_orcamento)
      then raise exception 'Operação já usada' using errcode='23505'; end if;
    return jsonb_build_object('id',v_ver.orcamento_id,'revisao',v_ver.revisao,'alterado',false);
  end if;

  if p_orcamento is not null then
    if p_revisao<>v_orc.revisao then raise exception 'O orçamento mudou; reabra a versão atual' using errcode='40001'; end if;
    select v.dados=v_dados into v_mesma from licitaflow_planilhas.versoes v
      where v.org_id=p_org and v.empresa_id=p_empresa and v.orcamento_id=p_orcamento and v.revisao=v_orc.revisao;
    if v_mesma then return jsonb_build_object('id',p_orcamento,'revisao',v_orc.revisao,'alterado',false); end if;
    if v_orc.revisao>=12 then raise exception 'Limite de versões; as anteriores foram preservadas' using errcode='54000'; end if;
    v_id := p_orcamento; v_revisao := v_orc.revisao+1;
  else
    if (select count(*) from licitaflow_planilhas.orcamentos o where o.org_id=p_org)>=30
      then raise exception 'Limite de orçamentos; os anteriores foram preservados' using errcode='54000'; end if;
    v_id := gen_random_uuid(); v_revisao := 1;
  end if;

  if coalesce((select sum(v.bytes) from licitaflow_planilhas.versoes v where v.org_id=p_org),0)+octet_length(v_dados::text)>1048576
    then raise exception 'Limite de armazenamento; os dados anteriores foram preservados' using errcode='54000'; end if;

  if v_revisao=1 then
    insert into licitaflow_planilhas.orcamentos(id,org_id,empresa_id,titulo,revisao,criado_por)
      values(v_id,p_org,p_empresa,trim(v_dados->>'titulo'),v_revisao,auth.uid());
  else
    update licitaflow_planilhas.orcamentos set titulo=trim(v_dados->>'titulo'),revisao=v_revisao,alterado_em=statement_timestamp()
      where org_id=p_org and empresa_id=p_empresa and id=v_id;
  end if;
  insert into licitaflow_planilhas.versoes(org_id,empresa_id,orcamento_id,revisao,operacao,dados,restaurada_de,criado_por)
    values(p_org,p_empresa,v_id,v_revisao,p_operacao,v_dados,p_restaurar,auth.uid());
  return jsonb_build_object('id',v_id,'revisao',v_revisao,'alterado',true);
end $$;
revoke all on function public.planilhas_engenharia_orcamentos(text,uuid,uuid,uuid,int,uuid,jsonb,int)
  from public,anon,authenticated,service_role;
grant execute on function public.planilhas_engenharia_orcamentos(text,uuid,uuid,uuid,int,uuid,jsonb,int) to authenticated;
commit;
