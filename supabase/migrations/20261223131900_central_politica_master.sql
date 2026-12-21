begin;
alter table licitaflow_central.leituras_privadas drop constraint leituras_privadas_ferramenta_check;
alter table licitaflow_central.leituras_privadas add constraint leituras_privadas_ferramenta_check
 check(ferramenta in ('certidoes','agenda','processos','documentos','projecoes','radar'));
create table licitaflow_central.politica_log (
 em timestamptz not null default now(), administrador uuid not null, empresa uuid not null,
 plano text not null, usuario uuid, ferramenta text not null, autorizado boolean not null
);
alter table licitaflow_central.politica_log enable row level security;
revoke all on licitaflow_central.politica_log from public,anon,authenticated,service_role;

-- null em p_usuario altera apenas a disponibilidade comercial. Não concede acesso a uma pessoa.
create function public.master_central_politica(p_empresa uuid,p_plano text,p_ferramenta text,p_usuario uuid,p_ativa boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes;
begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'Acesso negado' using errcode='42501';end if;
 select a0.* into a from licitaflow_central.assistentes a0 join public.organizations o on a0.org_id=o.id and o.plano=p_plano
 where a0.empresa_id=p_empresa for update of a0;
 if not found or p_ativa is null or p_ferramenta is null or p_ferramenta not in
 ('radar','projecoes','oportunidades','precos','pca','certidoes','agenda','processos','documentos','adicionar_funil','tarefa') then return false;end if;
 if p_usuario is null then
   if p_ferramenta='tarefa' then
     if p_ativa then insert into licitaflow_central.tarefa_escrita_plano values(p_plano) on conflict do nothing;
     else delete from licitaflow_central.tarefa_escrita_plano where plano=p_plano; end if;
   elsif p_ativa then insert into licitaflow_central.limite_plano values(p_plano,p_ferramenta) on conflict do nothing;
   else delete from licitaflow_central.limite_plano where plano=p_plano and ferramenta=p_ferramenta; end if;
 elsif not exists(select 1 from public.memberships where org_id=a.org_id and user_id=p_usuario) then return false;
 elsif p_ferramenta in ('projecoes','radar') then
   insert into licitaflow_central.leituras_privadas(assistente_id,org_id,empresa_id,user_id,ferramenta,autorizado)
    values(a.id,a.org_id,p_empresa,p_usuario,p_ferramenta,p_ativa)
   on conflict(assistente_id,user_id,ferramenta) do update set autorizado=excluded.autorizado,atualizado_em=now();
 elsif p_ferramenta='tarefa' then
   insert into licitaflow_central.tarefa_escrita_pessoa values(a.id,a.org_id,p_empresa,p_usuario,p_ativa)
   on conflict(assistente_id,user_id) do update set autorizado=excluded.autorizado;
 elsif p_ferramenta='adicionar_funil' then
   insert into licitaflow_central.funil_escrita_pessoa values(a.id,a.org_id,p_empresa,p_usuario,p_ativa)
   on conflict(assistente_id,user_id) do update set autorizado=excluded.autorizado;
 else return false;end if;
 insert into licitaflow_central.politica_log(administrador,empresa,plano,usuario,ferramenta,autorizado)
 values(auth.uid(),p_empresa,p_plano,p_usuario,p_ferramenta,p_ativa);
 return true;
end $$;
revoke all on function public.master_central_politica(uuid,text,text,uuid,boolean) from public,anon,service_role;
grant execute on function public.master_central_politica(uuid,text,text,uuid,boolean) to authenticated;

-- Remover um membro encerra os vínculos mesmo se o mesmo usuário voltar mais tarde.
create function licitaflow_central.desligar_membro() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update licitaflow_central.participantes p set revogado_em=now() from licitaflow_central.conectores c
 where p.conector_id=c.id and c.org_id=old.org_id and p.user_id=old.user_id and p.revogado_em is null;
 update licitaflow_central.leituras_privadas set autorizado=false where org_id=old.org_id and user_id=old.user_id;
 update licitaflow_central.tarefa_escrita_pessoa set autorizado=false where org_id=old.org_id and user_id=old.user_id;
 update licitaflow_central.funil_escrita_pessoa set autorizado=false where org_id=old.org_id and user_id=old.user_id;
 return null;
end $$;
create trigger central_desligar_membro after delete or update of org_id,user_id on public.memberships
 for each row execute function licitaflow_central.desligar_membro();
commit;
