-- Candidato isolado. Aditivo: nao muda o atendimento ativo, a ponte antiga nem Auth.
begin;
create schema licitaflow_central;
revoke all on schema licitaflow_central from public, anon, authenticated, service_role;

create table licitaflow_central.assistentes(
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null references public.organizations(id),
 empresa_id uuid not null unique references public.empresas(id),
 nome text not null check(length(trim(nome)) between 1 and 80),
 status text not null default 'desativado' check(status in ('desativado','ativo','pausado')),
 personalidade text not null default '' check(length(personalidade)<=500),
 instrucoes text not null default '' check(length(instrucoes)<=2000),
 limite_diario integer not null default 15 check(limite_diario between 1 and 60),
 ferramentas text[] not null default '{}' check(ferramentas <@ array['oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa']),
 proativas boolean not null default false,
 versao integer not null default 1 check(versao>=1),
 criado_em timestamptz not null default now(),
 atualizado_em timestamptz not null default now(),
 unique(id,org_id,empresa_id)
);
create table licitaflow_central.config_auditoria(
 assistente_id uuid not null references licitaflow_central.assistentes(id),
 versao integer not null, ator uuid not null, status text not null,
 em timestamptz not null default now(), primary key(assistente_id,versao)
);
create table licitaflow_central.limite_plano (
 plano text not null check(plano in ('trial','essencial','profissional','assessoria')),
 ferramenta text not null check(ferramenta in ('oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa')),
 primary key(plano,ferramenta)
);
create table licitaflow_central.conectores (
 id uuid primary key default gen_random_uuid(),
 assistente_id uuid not null, org_id uuid not null, empresa_id uuid not null,
 instancia text not null check(instancia ~ '^[A-Za-z0-9_.-]{1,80}$'),
 grupo text not null check(grupo ~ '^[0-9-]{6,50}@g[.]us$'),
 segredo_sha256 bytea not null unique check(octet_length(segredo_sha256)=32),
 expira_em timestamptz not null, revogado_em timestamptz,
 foreign key(assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id)
);
create unique index central_grupo_ativo on licitaflow_central.conectores(instancia,grupo) where revogado_em is null;
create table licitaflow_central.participantes (
 conector_id uuid not null references licitaflow_central.conectores(id),
 user_id uuid not null references auth.users(id),
 identificador_hash text not null check(identificador_hash ~ '^[a-f0-9]{64}$'),
 ferramentas text[] not null default '{}',
 revogado_em timestamptz,
 primary key(conector_id,identificador_hash)
);
create table licitaflow_central.interacoes (
 id uuid primary key default gen_random_uuid(),
 assistente_id uuid not null, org_id uuid not null, empresa_id uuid not null,
 conector_id uuid not null references licitaflow_central.conectores(id),
 evento_entrada text not null check(evento_entrada ~ '^[A-Za-z0-9_-]{4,128}$'),
 ator_hash text not null check(ator_hash ~ '^[a-f0-9]{64}$'),
 ferramenta text not null,
 criado_em timestamptz not null default now(),
 dia_brasilia date not null default (now() at time zone 'America/Sao_Paulo')::date,
 foreign key(assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id),
 unique(conector_id,evento_entrada), unique(id,conector_id)
);
create index central_cota_dia on licitaflow_central.interacoes(assistente_id,dia_brasilia);
create table licitaflow_central.tentativas (
 id uuid primary key default gen_random_uuid(), interacao_id uuid not null, conector_id uuid not null,
 id_externo text check(id_externo ~ '^[A-Za-z0-9_-]{4,128}$'), criado_em timestamptz not null default now(),
 foreign key(interacao_id,conector_id) references licitaflow_central.interacoes(id,conector_id) on delete cascade,
 unique(interacao_id), unique(conector_id,id_externo), unique(id,conector_id)
);
create table licitaflow_central.recibos (
 tentativa_id uuid not null, conector_id uuid not null,
 evento_provedor text not null check(evento_provedor ~ '^[A-Za-z0-9_-]{4,128}$'),
 destinatario_hash text not null check(destinatario_hash ~ '^[a-f0-9]{64}$'),
 tipo text not null check(tipo in ('entrega','leitura')),
 evento_em timestamptz not null, recebido_em timestamptz not null default now(),
 primary key(conector_id,evento_provedor),
 foreign key(tentativa_id,conector_id) references licitaflow_central.tentativas(id,conector_id) on delete cascade
);
create index central_recibos_tentativa on licitaflow_central.recibos(tentativa_id);
create table licitaflow_central.marcos (
 interacao_id uuid not null references licitaflow_central.interacoes(id) on delete cascade,
 fase text not null check(fase in ('processada','consulta_executada','resposta_gerada','envio_solicitado','envio_aceito','falha_processamento','falha_envio')),
 em timestamptz not null default now(), primary key(interacao_id,fase)
);
alter table licitaflow_central.assistentes enable row level security;
alter table licitaflow_central.config_auditoria enable row level security;
alter table licitaflow_central.limite_plano enable row level security;
alter table licitaflow_central.conectores enable row level security;
alter table licitaflow_central.participantes enable row level security;
alter table licitaflow_central.interacoes enable row level security;
alter table licitaflow_central.tentativas enable row level security;
alter table licitaflow_central.recibos enable row level security;
alter table licitaflow_central.marcos enable row level security;
revoke all on all tables in schema licitaflow_central from public, anon, authenticated, service_role;

create function licitaflow_central.ficha(a licitaflow_central.assistentes,n text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'org_id',a.org_id,'empresa_id',a.empresa_id,'empresa_nome',n,
  'nome',a.nome,'status',a.status,'personalidade',a.personalidade,'instrucoes',a.instrucoes,'limite_diario',a.limite_diario,
  'ferramentas',a.ferramentas,'proativas',a.proativas,'versao',a.versao,'runtime_versao',null,
  'atualizado_em',a.atualizado_em)
$$;

create function public.master_central_empresas()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'org_id',e.org_id,'nome',e.razao_social) order by e.razao_social,e.id),'[]'::jsonb)
         from public.empresas e);
end $$;
create function public.master_central_assistentes(p_org uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(licitaflow_central.ficha(a,e.razao_social) order by e.razao_social,e.id),'[]'::jsonb)
 from licitaflow_central.assistentes a join public.empresas e on e.id=a.empresa_id and e.org_id=a.org_id
 where p_org is null or p_org=a.org_id);
end $$;
create function public.master_salvar_assistente(p_empresa uuid,p_config jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.empresas; a licitaflow_central.assistentes; rev integer;
 n text; s text; pe text; ins text; lim integer; fs text[]; pro boolean;
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if jsonb_typeof(p_config) is distinct from 'object'
    or exists(select 1 from jsonb_object_keys(p_config) as k where k not in ('versao','nome','status','personalidade','instrucoes','limite_diario','ferramentas','proativas'))
    or coalesce(p_config->>'versao','') !~ '^[0-9]{1,9}$'
    or coalesce(p_config->>'limite_diario','') !~ '^[0-9]{1,2}$'
    or jsonb_typeof(p_config->'ferramentas') is distinct from 'array'
    or jsonb_typeof(p_config->'proativas') is distinct from 'boolean'
    or exists(select 1 from jsonb_array_elements(p_config->'ferramentas') as item where jsonb_typeof(item)<>'string')
 then raise exception 'configuracao invalida' using errcode='22023'; end if;
 select * into e from public.empresas where id=p_empresa for update;
 if not found then raise exception 'empresa indisponivel' using errcode='22023'; end if;
 rev:=(p_config->>'versao')::int; lim:=(p_config->>'limite_diario')::int;
 n:=trim(p_config->>'nome');s:=p_config->>'status';
 pe:=coalesce(p_config->>'personalidade',''); ins:=coalesce(p_config->>'instrucoes','');
 pro:=(p_config->>'proativas')::boolean;
 select array(select distinct x from jsonb_array_elements_text(p_config->'ferramentas') as x order by x) into fs;
 select * into a from licitaflow_central.assistentes where empresa_id=e.id;
 if a.id is not null and a.org_id<>e.org_id then raise exception 'vinculo alterado' using errcode='42501'; end if;
 if rev<>coalesce(a.versao,0) then raise exception 'versao alterada' using errcode='40001'; end if;
 if a.id is null then
  insert into licitaflow_central.assistentes(org_id,empresa_id,nome,status,personalidade,instrucoes,limite_diario,ferramentas,proativas)
   values(e.org_id,e.id,n,s,pe,ins,lim,fs,pro) returning * into a;
 else
  update licitaflow_central.assistentes set nome=n,status=s,personalidade=pe,instrucoes=ins,limite_diario=lim,ferramentas=fs,proativas=pro,
   versao=versao+1,atualizado_em=clock_timestamp() where id=a.id returning * into a;
 end if;
 insert into licitaflow_central.config_auditoria(assistente_id,versao,ator,status) values(a.id,a.versao,auth.uid(),a.status);
 return licitaflow_central.ficha(a,e.razao_social);
end $$;

revoke all on function public.master_central_empresas(),public.master_central_assistentes(uuid),public.master_salvar_assistente(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.master_central_empresas(),public.master_central_assistentes(uuid),public.master_salvar_assistente(uuid,jsonb) to authenticated;
commit;
