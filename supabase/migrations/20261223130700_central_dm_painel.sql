-- Em isolamento: não habilita nenhum conector. Destino oficial só após vínculo
-- explícito com um transporte verificado, nunca obtido de números de usuários.
begin;
create table licitaflow_central.dm_transportes_verificados (
 conector_id uuid primary key references licitaflow_central.conectores(id),
 numero_oficial text not null check(numero_oficial ~ '^[1-9][0-9]{7,14}$'),
 verificado_em timestamptz not null,
 expira_em timestamptz not null check(expira_em>verificado_em and expira_em<=verificado_em+interval '24 hours'),
 revogado_em timestamptz
);
alter table licitaflow_central.dm_transportes_verificados enable row level security;
revoke all on licitaflow_central.dm_transportes_verificados from public,anon,authenticated,service_role;
alter table licitaflow_central.dm_pareamentos add column tentativas_confirmacao smallint not null default 0 check(tentativas_confirmacao between 0 and 5);

create function licitaflow_central.dm_transporte_pronto(p_conector uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from licitaflow_central.dm_transportes_verificados t
  join licitaflow_central.conectores c on c.id=t.conector_id
  join public.whatsapp_grupos g on g.org_id=c.org_id and g.grupo_jid=c.grupo and g.status='criado'
  where t.conector_id=p_conector and t.verificado_em<=now() and t.expira_em>now() and t.revogado_em is null
    and c.revogado_em is null and c.expira_em>now())
$$;
revoke all on function licitaflow_central.dm_transporte_pronto(uuid) from public,anon,authenticated,service_role;

create function public.central_dm_status(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); c uuid; ate timestamptz; tel text; habilitado boolean;
begin
 if u is null then return null; end if;
 select a0.* into a from licitaflow_central.assistentes a0
  join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
  join public.memberships m on m.org_id=a0.org_id and m.user_id=u where a0.empresa_id=p_empresa;
 if a.id is null then return null; end if;
 select (array_agg(id))[1] into c from licitaflow_central.conectores where assistente_id=a.id and org_id=a.org_id and empresa_id=a.empresa_id
 and licitaflow_central.dm_transporte_pronto(id) having count(*)=1;
 habilitado := c is not null and licitaflow_central.dm_sessao_painel() is not null and cardinality(licitaflow_central.dm_ferramentas(a.id,u))>0;
 if habilitado then select numero_oficial into tel from licitaflow_central.dm_transportes_verificados where conector_id=c; end if;
 select max(d.autorizado_ate) into ate from licitaflow_central.dm_pareamentos d where d.assistente_id=a.id and d.participante=u
 and d.confirmado_em is not null and d.revogado_em is null and d.autorizado_ate>now();
 return jsonb_build_object('estado',case when ate is null then 'nao_vinculado' else 'vinculado' end,'autorizado_ate',ate,
  'habilitado',habilitado,'central_dm_pareamento_disponivel',habilitado,'whatsapp_href',case when tel is not null then 'https://wa.me/'||tel end);
end $$;

create function public.master_central_dm_historico(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.em desc,x.id desc),'[]'::jsonb)
 from (
  select h.id::text id,h.participante as usuario,coalesce(nullif(trim(p.nome),''),'Participante sem nome') nome,
   h.acao,h.ferramenta,h.em
  from licitaflow_central.dm_auditoria h join licitaflow_central.assistentes a on a.id=h.assistente_id
  left join public.profiles p on p.id=h.participante where a.empresa_id=p_empresa and h.em>now()-interval '30 days'
  order by h.em desc,h.id desc limit 35
 ) x);
end $$;

create function public.master_central_dm_revogar_vinculo(p_empresa uuid,p_usuario uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 with d as (update licitaflow_central.dm_pareamentos set revogado_em=now()
  where empresa_id=p_empresa and participante=p_usuario and revogado_em is null
   and (autorizado_ate>now() or (confirmado_em is null and expira_em>now()))
  returning assistente_id,participante)
 insert into licitaflow_central.dm_auditoria(assistente_id,participante,operador,acao)
 select distinct assistente_id,participante,u,'desparear' from d;
 return found;
end $$;
revoke all on function public.central_dm_status(uuid),public.master_central_dm_historico(uuid),
 public.master_central_dm_revogar_vinculo(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_dm_status(uuid),public.master_central_dm_historico(uuid),
 public.master_central_dm_revogar_vinculo(uuid,uuid) to authenticated;
create or replace function public.central_dm_iniciar(p_empresa uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; u uuid:=auth.uid(); sess uuid:=licitaflow_central.dm_sessao_painel(); c uuid; idem uuid; codigo uuid:=gen_random_uuid(); ate timestamptz:=now()+interval '4 minutes';
begin
 if u is null or sess is null then return null; end if;
 select * into a from licitaflow_central.assistentes where empresa_id=p_empresa for update;
 if a.id is null or cardinality(licitaflow_central.dm_ferramentas(a.id,u))=0 then return null; end if;
 select (array_agg(id))[1] into c from licitaflow_central.conectores where assistente_id=a.id and org_id=a.org_id and empresa_id=a.empresa_id
  and licitaflow_central.dm_transporte_pronto(id) having count(*)=1;
 if c is null or (select count(*) from licitaflow_central.dm_pareamentos pp where pp.assistente_id=a.id and pp.participante=u and pp.criado_em>now()-interval '24 hours')>=8 then return null; end if;
 update licitaflow_central.dm_pareamentos set revogado_em=now() where conector_id=c and participante=u and confirmado_em is null and revogado_em is null;
 insert into licitaflow_central.dm_pareamentos(conector_id,org_id,empresa_id,assistente_id,participante,sessao_id,desafio_hash,expira_em)
 values(c,a.org_id,a.empresa_id,a.id,u,sess,sha256(convert_to(codigo::text,'UTF8')),ate) returning id into idem;
 return jsonb_build_object('id',idem,'codigo',codigo,'expira_em',ate);
end $$;

-- O chamador é o conector pareado, nunca o cliente enviando identificador arbitrário pela UI.
-- Somente um webhook previamente verificado poderá invocar esta etapa.
create or replace function public.central_dm_observar(p_token text,p_codigo uuid,p_remetente_hash text,p_evento text,p_tipo_canal text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; d licitaflow_central.dm_pareamentos; prova uuid:=gen_random_uuid();
begin
 if p_tipo_canal is distinct from 'individual' or coalesce(p_remetente_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_evento,'') !~ '^[A-Za-z0-9_-]{4,128}$' then return null; end if;
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or not licitaflow_central.dm_transporte_pronto(c.id) then return null; end if;
 select * into d from licitaflow_central.dm_pareamentos
  where conector_id=c.id and assistente_id=c.assistente_id and org_id=c.org_id and empresa_id=c.empresa_id
   and desafio_hash=sha256(convert_to(p_codigo::text,'UTF8')) and revogado_em is null and expira_em>now() and prova_hash is null
  for update;
 if d.id is null or cardinality(licitaflow_central.dm_ferramentas(d.assistente_id,d.participante))=0 then return null; end if;
 update licitaflow_central.dm_pareamentos set prova_hash=sha256(convert_to(prova::text,'UTF8')),id_remetente_hash=p_remetente_hash,evento=p_evento where id=d.id;
 return prova; -- só para o transporte confiável enviar ao mesmo remetente 1:1
exception when unique_violation then return null;
end $$;

create or replace function public.central_dm_confirmar(p_id uuid,p_prova uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare d licitaflow_central.dm_pareamentos; u uuid:=auth.uid(); sess uuid:=licitaflow_central.dm_sessao_painel();
begin
 if u is null or sess is null or p_prova is null then return false; end if;
 select * into d from licitaflow_central.dm_pareamentos where id=p_id and participante=u and sessao_id=sess
  and revogado_em is null and confirmado_em is null and expira_em>now() and prova_hash is not null and tentativas_confirmacao<5 for update;
 if d.id is null or cardinality(licitaflow_central.dm_ferramentas(d.assistente_id,u))=0
  or not licitaflow_central.dm_transporte_pronto(d.conector_id)
 then return false; end if;
 if d.prova_hash<>sha256(convert_to(p_prova::text,'UTF8')) then
  update licitaflow_central.dm_pareamentos set tentativas_confirmacao=d.tentativas_confirmacao+1,
    revogado_em=case when d.tentativas_confirmacao>=4 then now() else revogado_em end where id=d.id;
  return false;
 end if;
 -- Nunca realoca automaticamente um remetente ativo para outro cliente.
 update licitaflow_central.dm_pareamentos set revogado_em=now()
  where conector_id=d.conector_id and confirmado_em is not null and revogado_em is null
   and (participante=u or autorizado_ate<=now());
 update licitaflow_central.dm_pareamentos set confirmado_em=now(),autorizado_ate=now()+interval '7 days',prova_hash=null where id=d.id;
 insert into licitaflow_central.dm_auditoria(assistente_id,participante,operador,acao) values(d.assistente_id,u,u,'parear');
 return true;
exception when unique_violation then return false;
end $$;

create or replace function public.central_dm_autorizar_resumo(p_token text,p_remetente_hash text,p_ferramenta text,p_classe text,p_tipo_canal text)
returns boolean language sql stable security definer set search_path='' as $$
 select p_tipo_canal is not distinct from 'individual' and p_classe is not distinct from 'empresarial_resumo'
  and exists(select 1 from licitaflow_central.conector(p_token) c
   join licitaflow_central.dm_pareamentos d on d.conector_id=c.id and d.assistente_id=c.assistente_id and d.org_id=c.org_id and d.empresa_id=c.empresa_id
   where licitaflow_central.dm_transporte_pronto(c.id) and d.revogado_em is null and d.confirmado_em is not null and d.autorizado_ate>now() and d.id_remetente_hash=p_remetente_hash
    and p_ferramenta=any(licitaflow_central.dm_ferramentas(d.assistente_id,d.participante))
    and exists(select 1 from licitaflow_central.dm_permissoes p
      join licitaflow_central.leituras_privadas l on l.assistente_id=p.assistente_id and l.user_id=p.participante and l.ferramenta=p.ferramenta
      where p.assistente_id=d.assistente_id and p.participante=d.participante and p.ferramenta=p_ferramenta
        and greatest(p.atualizado_em,l.atualizado_em)<=d.confirmado_em))

$$;
create or replace function public.central_dm_desparear(p_empresa uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then return false; end if;
 with d as (update licitaflow_central.dm_pareamentos set revogado_em=now() where empresa_id=p_empresa and participante=auth.uid() and revogado_em is null and (autorizado_ate>now() or (confirmado_em is null and expira_em>now())) returning assistente_id,participante)
 insert into licitaflow_central.dm_auditoria(assistente_id,participante,operador,acao) select assistente_id,participante,auth.uid(),'desparear' from d;
 return found;
end $$;

commit;
