-- Candidato: protocolo de pareamento individual pronto para testes isolados.
-- Não habilita o transporte do WhatsApp nem consulta dados empresariais.
begin;
create table licitaflow_central.dm_permissoes (
 assistente_id uuid not null references licitaflow_central.assistentes(id),
 participante uuid not null references auth.users(id),
 ferramenta text not null check(ferramenta in ('certidoes','agenda','processos')),
 ativo boolean not null, atualizado_em timestamptz not null default now(),
 primary key(assistente_id,participante,ferramenta)
);
create table licitaflow_central.dm_auditoria (
 id bigint generated always as identity primary key,
 assistente_id uuid not null references licitaflow_central.assistentes(id),
 participante uuid not null, ferramenta text, operador uuid not null, acao text not null
  check(acao in ('autorizar','revogar','parear','desparear')),
 em timestamptz not null default now()
);
create table licitaflow_central.dm_pareamentos (
 id uuid primary key default gen_random_uuid(),
 conector_id uuid not null references licitaflow_central.conectores(id),
 org_id uuid not null, empresa_id uuid not null, assistente_id uuid not null,
 participante uuid not null references auth.users(id), sessao_id uuid not null,
 criado_em timestamptz not null default now(), expira_em timestamptz not null,
 desafio_hash bytea not null unique, prova_hash bytea,
 id_remetente_hash text check(id_remetente_hash ~ '^[a-f0-9]{64}$'),
 evento text, confirmado_em timestamptz, autorizado_ate timestamptz, revogado_em timestamptz,
 unique(conector_id,evento),
 foreign key(assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id)
);
create unique index central_dm_remetente_ativo on licitaflow_central.dm_pareamentos(conector_id,id_remetente_hash)
 where confirmado_em is not null and revogado_em is null;
create index central_dm_pareamentos_tempo on licitaflow_central.dm_pareamentos(assistente_id,participante,criado_em);
alter table licitaflow_central.dm_permissoes enable row level security;
alter table licitaflow_central.dm_auditoria enable row level security;
alter table licitaflow_central.dm_pareamentos enable row level security;
revoke all on licitaflow_central.dm_permissoes,licitaflow_central.dm_auditoria,licitaflow_central.dm_pareamentos from public,anon,authenticated,service_role;

create function licitaflow_central.dm_ferramentas(a uuid,u uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select array(select p.ferramenta from licitaflow_central.dm_permissoes p
  join licitaflow_central.assistentes x on x.id=p.assistente_id and x.status='ativo'
  join licitaflow_central.leituras_privadas l on l.assistente_id=x.id and l.org_id=x.org_id and l.empresa_id=x.empresa_id and l.user_id=u
  join public.memberships m on m.org_id=x.org_id and m.user_id=u
  join public.organizations o on o.id=x.org_id and not o.suspensa and o.plano<>'cancelado'
  join public.empresas e on e.id=x.empresa_id and e.org_id=x.org_id and e.ativa
  join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta=p.ferramenta
  where p.assistente_id=a and p.participante=u and p.ativo and not public.teste_encerrado(o.id)
   and l.autorizado and l.ferramenta=p.ferramenta and p.ferramenta=any(x.ferramentas)
   and public.modulo_liberado(o.id,case p.ferramenta when 'certidoes' then 'documentos' when 'agenda' then 'prazos' else 'processos' end)
   and (p.ferramenta<>'agenda' or public.modulo_liberado(o.id,'recurso-agenda-semanal'))
  order by p.ferramenta)
$$;

create function public.master_central_dm_permitir(p_empresa uuid,p_usuario uuid,p_ferramenta text,p_ativo boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; admin uuid:=auth.uid();
begin
 if admin is null or not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if p_ativo is null or p_ferramenta is null or p_ferramenta not in ('certidoes','agenda','processos') then return false; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false; end if;
 insert into licitaflow_central.dm_permissoes as l(assistente_id,participante,ferramenta,ativo) values(a.id,p_usuario,p_ferramenta,p_ativo)
 on conflict(assistente_id,participante,ferramenta) do update set ativo=excluded.ativo,atualizado_em=now() where l.ativo is distinct from excluded.ativo;
 if found then insert into licitaflow_central.dm_auditoria(assistente_id,participante,ferramenta,operador,acao)
 values(a.id,p_usuario,p_ferramenta,admin,case when p_ativo then 'autorizar' else 'revogar' end); end if;
 return true;
end $$;

create function public.master_central_dm_permissoes(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('usuario',m.user_id,'nome',coalesce(nullif(trim(p.nome),''),'Participante sem nome'),
  'ferramenta',f.id,'autorizado',coalesce(x.ativo,false),'painel_autorizado',coalesce(l.autorizado,false))
  order by p.nome,m.user_id,f.id),'[]'::jsonb)
  from licitaflow_central.assistentes a join public.memberships m on m.org_id=a.org_id join public.profiles p on p.id=m.user_id
  cross join (values('certidoes'),('agenda'),('processos')) f(id)
  left join licitaflow_central.dm_permissoes x on x.assistente_id=a.id and x.participante=m.user_id and x.ferramenta=f.id
  left join licitaflow_central.leituras_privadas l on l.assistente_id=a.id and l.user_id=m.user_id and l.ferramenta=f.id
  where a.empresa_id=p_empresa);
end $$;

create function licitaflow_central.dm_sessao_painel()
returns uuid language sql stable set search_path='' as $$
 select case when s ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   then s::uuid else null end from (select auth.jwt()->>'session_id' s) t
$$;
create function public.central_dm_iniciar(p_empresa uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); sess uuid:=licitaflow_central.dm_sessao_painel(); c uuid; idem uuid; codigo uuid:=gen_random_uuid(); ate timestamptz:=now()+interval '4 minutes';
begin
 if u is null or sess is null then return null; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or cardinality(licitaflow_central.dm_ferramentas(a.id,u))=0 then return null; end if;
 select (array_agg(id))[1] into c from licitaflow_central.conectores where assistente_id=a.id and org_id=a.org_id and empresa_id=a.empresa_id
  and revogado_em is null and expira_em>now() having count(*)=1;
 if c is null or (select count(*) from licitaflow_central.dm_pareamentos pp where pp.assistente_id=a.id and pp.participante=u and pp.criado_em>now()-interval '24 hours')>=8 then return null; end if;
 update licitaflow_central.dm_pareamentos set revogado_em=now() where conector_id=c and participante=u and confirmado_em is null and revogado_em is null;
 insert into licitaflow_central.dm_pareamentos(conector_id,org_id,empresa_id,assistente_id,participante,sessao_id,desafio_hash,expira_em)
 values(c,a.org_id,a.empresa_id,a.id,u,sess,sha256(convert_to(codigo::text,'UTF8')),ate) returning id into idem;
 return jsonb_build_object('id',idem,'codigo',codigo,'expira_em',ate);
end $$;

-- O chamador é o conector pareado, nunca o cliente enviando identificador arbitrário pela UI.
-- Somente um webhook previamente verificado poderá invocar esta etapa.
create function public.central_dm_observar(p_token text,p_codigo uuid,p_remetente_hash text,p_evento text,p_tipo_canal text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; d licitaflow_central.dm_pareamentos; prova uuid:=gen_random_uuid();
begin
 if p_tipo_canal is distinct from 'individual' or coalesce(p_remetente_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_evento,'') !~ '^[A-Za-z0-9_-]{4,128}$' then return null; end if;
 select * into c from licitaflow_central.conector(p_token);
 select * into d from licitaflow_central.dm_pareamentos
  where conector_id=c.id and assistente_id=c.assistente_id and org_id=c.org_id and empresa_id=c.empresa_id
   and desafio_hash=sha256(convert_to(p_codigo::text,'UTF8')) and revogado_em is null and expira_em>now() and prova_hash is null
  for update;
 if d.id is null or cardinality(licitaflow_central.dm_ferramentas(d.assistente_id,d.participante))=0 then return null; end if;
 update licitaflow_central.dm_pareamentos set prova_hash=sha256(convert_to(prova::text,'UTF8')),id_remetente_hash=p_remetente_hash,evento=p_evento where id=d.id;
 return prova; -- só para o transporte confiável enviar ao mesmo remetente 1:1
exception when unique_violation then return null;
end $$;

create function public.central_dm_confirmar(p_id uuid,p_prova uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare d licitaflow_central.dm_pareamentos; u uuid:=auth.uid(); sess uuid:=licitaflow_central.dm_sessao_painel();
begin
 if u is null or sess is null or p_prova is null then return false; end if;
 select * into d from licitaflow_central.dm_pareamentos where id=p_id and participante=u and sessao_id=sess
  and revogado_em is null and confirmado_em is null and expira_em>now() and prova_hash=sha256(convert_to(p_prova::text,'UTF8')) for update;
 if d.id is null or cardinality(licitaflow_central.dm_ferramentas(d.assistente_id,u))=0
  or not exists(select 1 from licitaflow_central.conectores c where c.id=d.conector_id and c.revogado_em is null and c.expira_em>now())
 then return false; end if;
 -- Nunca realoca automaticamente um remetente ativo para outro cliente.
 update licitaflow_central.dm_pareamentos set revogado_em=now()
  where conector_id=d.conector_id and confirmado_em is not null and revogado_em is null
   and (participante=u or autorizado_ate<=now());
 update licitaflow_central.dm_pareamentos set confirmado_em=now(),autorizado_ate=now()+interval '7 days',prova_hash=null where id=d.id;
 insert into licitaflow_central.dm_auditoria(assistente_id,participante,operador,acao) values(d.assistente_id,u,u,'parear');
 return true;
exception when unique_violation then return false;
end $$;

create function public.central_dm_desparear(p_empresa uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then return false; end if;
 with d as (update licitaflow_central.dm_pareamentos set revogado_em=now() where empresa_id=p_empresa and participante=auth.uid() and revogado_em is null returning assistente_id,participante)
 insert into licitaflow_central.dm_auditoria(assistente_id,participante,operador,acao) select assistente_id,participante,auth.uid(),'desparear' from d;
 return found;
end $$;

-- Só é condição necessária de resumo privado. Sem prova do remetente/destinatário
-- no transporte ou para conteúdo confidencial, o aplicativo mantém destino painel.
create function public.central_dm_autorizar_resumo(p_token text,p_remetente_hash text,p_ferramenta text,p_classe text,p_tipo_canal text)
returns boolean language sql stable security definer set search_path='' as $$
 select p_tipo_canal is not distinct from 'individual' and p_classe is not distinct from 'empresarial_resumo'
  and exists(select 1 from licitaflow_central.conector(p_token) c
   join licitaflow_central.dm_pareamentos d on d.conector_id=c.id and d.assistente_id=c.assistente_id and d.org_id=c.org_id and d.empresa_id=c.empresa_id
   where d.revogado_em is null and d.confirmado_em is not null and d.autorizado_ate>now() and d.id_remetente_hash=p_remetente_hash
    and p_ferramenta=any(licitaflow_central.dm_ferramentas(d.assistente_id,d.participante))
    and exists(select 1 from licitaflow_central.dm_permissoes p
      join licitaflow_central.leituras_privadas l on l.assistente_id=p.assistente_id and l.user_id=p.participante and l.ferramenta=p.ferramenta
      where p.assistente_id=d.assistente_id and p.participante=d.participante and p.ferramenta=p_ferramenta
        and greatest(p.atualizado_em,l.atualizado_em)<=d.confirmado_em))

$$;
revoke all on function licitaflow_central.dm_sessao_painel(),licitaflow_central.dm_ferramentas(uuid,uuid),public.master_central_dm_permitir(uuid,uuid,text,boolean),public.master_central_dm_permissoes(uuid),
 public.central_dm_iniciar(uuid),public.central_dm_observar(text,uuid,text,text,text),public.central_dm_confirmar(uuid,uuid),
 public.central_dm_desparear(uuid),public.central_dm_autorizar_resumo(text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.master_central_dm_permitir(uuid,uuid,text,boolean),public.master_central_dm_permissoes(uuid),public.central_dm_iniciar(uuid),
 public.central_dm_confirmar(uuid,uuid),public.central_dm_desparear(uuid) to authenticated;
grant execute on function public.central_dm_observar(text,uuid,text,text,text),public.central_dm_autorizar_resumo(text,text,text,text,text) to anon;
commit;
