-- Ingress gate only. No private content, model, outbound or bridge activation.
begin;
create table licitaflow_central.dm_mensagens (
 id uuid primary key default gen_random_uuid(),
 conector_id uuid not null references licitaflow_central.conectores(id),
 par_id uuid not null references licitaflow_central.dm_pareamentos(id),
 evento text not null,
 ferramenta text not null check(ferramenta in ('certidoes','agenda','processos')),
 criado_em timestamptz not null default now(),
 unique(conector_id,evento)
);
alter table licitaflow_central.dm_mensagens enable row level security;
revoke all on licitaflow_central.dm_mensagens from public,anon,authenticated,service_role;

create function public.central_dm_reservar_mensagem(p_token text,p_evento text,p_remetente_hash text,p_ferramenta text,p_instancia text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; d licitaflow_central.dm_pareamentos; r uuid; a licitaflow_central.assistentes; v_dia date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if coalesce(p_evento,'') !~ '^[A-Za-z0-9_-]{4,128}$' or coalesce(p_remetente_hash,'') !~ '^[a-f0-9]{64}$'
  or coalesce(p_ferramenta,'') not in ('certidoes','agenda','processos') then return null; end if;
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or c.instancia is distinct from p_instancia
  or not public.central_dm_autorizar_resumo(p_token,p_remetente_hash,p_ferramenta,'empresarial_resumo','individual') then return null; end if;
 select * into a from licitaflow_central.assistentes where id=c.assistente_id and status='ativo' for update;
 if a.id is null or (select count(*) from licitaflow_central.leituras_privadas_uso x where x.assistente_id=a.id and x.dia=v_dia)
   +(select count(*) from licitaflow_central.interacoes x where x.assistente_id=a.id and x.dia_brasilia=v_dia)>=a.limite_diario then return null; end if;
 select * into d from licitaflow_central.dm_pareamentos x
  where x.conector_id=c.id and x.assistente_id=c.assistente_id and x.org_id=c.org_id and x.empresa_id=c.empresa_id
   and x.id_remetente_hash=p_remetente_hash and x.revogado_em is null and x.confirmado_em is not null and x.autorizado_ate>now()
  for update;
 if d.id is null or d.evento is not distinct from p_evento
  or not public.central_dm_autorizar_resumo(p_token,p_remetente_hash,p_ferramenta,'empresarial_resumo','individual') then return null; end if;
 insert into licitaflow_central.dm_mensagens(conector_id,par_id,evento,ferramenta)
  values(c.id,d.id,p_evento,p_ferramenta) on conflict(conector_id,evento) do nothing returning id into r;
 if r is not null then
   insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia) values(a.id,d.participante,r,v_dia);
 end if;
 return r;
end $$;

create function public.central_dm_revalidar_mensagem(p_token text,p_interacao uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from licitaflow_central.conector(p_token) c
  join licitaflow_central.dm_mensagens m on m.conector_id=c.id
  join licitaflow_central.dm_pareamentos d on d.id=m.par_id and d.conector_id=c.id and d.assistente_id=c.assistente_id and d.org_id=c.org_id and d.empresa_id=c.empresa_id
  where m.id=p_interacao and m.criado_em>now()-interval '5 minutes'
   and d.revogado_em is null and d.confirmado_em is not null and d.autorizado_ate>now()
   and public.central_dm_autorizar_resumo(p_token,d.id_remetente_hash,m.ferramenta,'empresarial_resumo','individual'))
$$;
revoke all on function public.central_dm_reservar_mensagem(text,text,text,text,text),public.central_dm_revalidar_mensagem(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_dm_reservar_mensagem(text,text,text,text,text),public.central_dm_revalidar_mensagem(text,uuid) to anon;
commit;