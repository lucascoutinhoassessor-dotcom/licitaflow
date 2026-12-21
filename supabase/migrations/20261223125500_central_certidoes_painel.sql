-- Primeira leitura privada do assistente: somente sessão cliente no painel.
-- Não dá permissões ao WhatsApp, service_role ou a outra empresa da organização.
begin;
create table licitaflow_central.leituras_privadas (
 assistente_id uuid not null, org_id uuid not null, empresa_id uuid not null,
 user_id uuid not null references auth.users(id),
 ferramenta text not null check(ferramenta='certidoes'),
 autorizado boolean not null, atualizado_em timestamptz not null default now(),
 primary key(assistente_id,user_id,ferramenta),
 foreign key(assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id)
);
create table licitaflow_central.leituras_privadas_auditoria (
 id bigint generated always as identity primary key,
 assistente_id uuid not null references licitaflow_central.assistentes(id),
 participante uuid not null, administrador uuid not null, autorizado boolean not null, em timestamptz not null default now()
);
create table licitaflow_central.leituras_privadas_uso (
 assistente_id uuid not null references licitaflow_central.assistentes(id),
 participante uuid not null, evento uuid not null, dia date not null, em timestamptz not null default now(),
 primary key(assistente_id,participante,evento)
);
create index central_privada_dia on licitaflow_central.leituras_privadas_uso(assistente_id,dia);
alter table licitaflow_central.leituras_privadas enable row level security;
alter table licitaflow_central.leituras_privadas_auditoria enable row level security;
alter table licitaflow_central.leituras_privadas_uso enable row level security;
revoke all on licitaflow_central.leituras_privadas,licitaflow_central.leituras_privadas_auditoria,licitaflow_central.leituras_privadas_uso from public,anon,authenticated,service_role;

create function public.master_central_certidoes_permissoes(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('usuario',m.user_id,'nome',coalesce(nullif(trim(p.nome),''),'Participante sem nome'),
      'papel',m.papel,'autorizado',coalesce(l.autorizado,false)) order by p.nome,m.user_id),'[]'::jsonb)
   from licitaflow_central.assistentes a join public.memberships m on m.org_id=a.org_id
   join public.profiles p on p.id=m.user_id
   left join licitaflow_central.leituras_privadas l on l.assistente_id=a.id and l.user_id=m.user_id and l.ferramenta='certidoes'
   where a.empresa_id=p_empresa);
end $$;

create function public.master_central_certidoes_permitir(p_empresa uuid,p_usuario uuid,p_autorizado boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes;
begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 if p_autorizado is null then return false; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false; end if;
 insert into licitaflow_central.leituras_privadas as l(assistente_id,org_id,empresa_id,user_id,ferramenta,autorizado)
 values(a.id,a.org_id,a.empresa_id,p_usuario,'certidoes',p_autorizado)
 on conflict(assistente_id,user_id,ferramenta) do update set autorizado=excluded.autorizado,atualizado_em=now()
 where l.autorizado is distinct from excluded.autorizado;
 if found then insert into licitaflow_central.leituras_privadas_auditoria(assistente_id,participante,administrador,autorizado)
 values(a.id,p_usuario,auth.uid(),p_autorizado); end if;
 return true;
end $$;

create function public.central_certidoes_painel(p_empresa uuid,p_filtro text,p_evento uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); v_dia date:=(now() at time zone 'America/Sao_Paulo')::date; lista jsonb;
begin
 if u is null or p_evento is null or p_filtro is null or p_filtro not in ('todas','vencidas','a_vencer','sem_validade') then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
   join licitaflow_central.leituras_privadas l on l.assistente_id=a0.id and l.org_id=a0.org_id and l.empresa_id=a0.empresa_id
   join public.memberships m on m.user_id=u and m.org_id=a0.org_id
   join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
   join public.organizations o on o.id=a0.org_id and not o.suspensa and o.plano<>'cancelado'
   join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta='certidoes'
   where a0.empresa_id=p_empresa and a0.status='ativo' and 'certidoes'=any(a0.ferramentas)
     and l.user_id=u and l.autorizado and l.ferramenta='certidoes'
     and public.modulo_liberado(a0.org_id,'documentos') and not public.teste_encerrado(o.id)
   for update of a0;
 if a.id is null then return null; end if;
 if (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
    +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario
 then return jsonb_build_object('estado','limite'); end if;
 insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
 values(a.id,u,p_evento,v_dia) on conflict do nothing;
 if not found then return jsonb_build_object('estado','repetido'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('nome',x.nome,'validade',x.validade) order by x.validade nulls last,x.id),'[]'::jsonb)
 into lista from (
  select d.id,left(d.nome,120) as nome,d.validade from public.documentos d
  where d.org_id=a.org_id and d.empresa_id=a.empresa_id and d.categoria='certidao'
    and d.processo_id is null and coalesce(d.tipo,'') not in ('modelo_padronizado','identidade_proposta')
    and (p_filtro='todas' or (p_filtro='vencidas' and d.validade<v_dia)
       or (p_filtro='a_vencer' and d.validade between v_dia and v_dia+15)
       or (p_filtro='sem_validade' and d.validade is null))
  order by d.validade nulls last,d.id limit 21
 ) x;
 return jsonb_build_object('estado','consultado','hoje',v_dia,'parcial',jsonb_array_length(lista)>20,'lista',lista-20);
end $$;

revoke all on function public.master_central_certidoes_permissoes(uuid),
 public.master_central_certidoes_permitir(uuid,uuid,boolean),public.central_certidoes_painel(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.master_central_certidoes_permissoes(uuid),
 public.master_central_certidoes_permitir(uuid,uuid,boolean),public.central_certidoes_painel(uuid,text,uuid) to authenticated;
create or replace function public.central_reservar_interacao(p_token text,p_evento text,p_ator text,p_ferramenta text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; a licitaflow_central.assistentes; k uuid; v_dia date;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or p_evento is null or p_evento !~ '^[A-Za-z0-9_-]{4,128}$'
  or p_ator is null or p_ator !~ '^[a-f0-9]{64}$' then return null; end if;
 -- Serializa reservas/limite e faz a pausa aprovada no Master prevalecer.
 select * into a from licitaflow_central.assistentes where id=c.assistente_id for update;
 if not found or (select id from licitaflow_central.conector(p_token)) is distinct from c.id
  or not licitaflow_central.pode(c,p_ator,p_ferramenta) then return null; end if;
 v_dia:=(now() at time zone 'America/Sao_Paulo')::date;
 if (select count(*) from licitaflow_central.interacoes i where i.assistente_id=a.id and i.dia_brasilia=v_dia)
   +(select count(*) from licitaflow_central.leituras_privadas_uso cp where cp.assistente_id=a.id and cp.dia=v_dia)>=a.limite_diario then return null; end if;
 insert into licitaflow_central.interacoes(assistente_id,org_id,empresa_id,conector_id,evento_entrada,ator_hash,ferramenta,dia_brasilia)
 values(a.id,c.org_id,c.empresa_id,c.id,p_evento,p_ator,p_ferramenta,v_dia)
 on conflict(conector_id,evento_entrada) do nothing returning id into k;
 return k;
end $$;
commit;
