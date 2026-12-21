begin;
create table licitaflow_central.credencial_gratuita (
 id boolean primary key default true check(id),
 projeto_ref text not null check(projeto_ref ~ '^[a-z][a-z0-9-]{10,61}[a-z0-9]$'),
 cifra text not null check(cifra like 'v1:%' and length(cifra) between 40 and 800),
 verificado_ate timestamptz not null
);
alter table licitaflow_central.credencial_gratuita enable row level security;
revoke all on licitaflow_central.credencial_gratuita from public,anon,authenticated,service_role;
create function public.central_credencial_gratuita_ler(p_interna boolean)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('configurada',true,'projeto_ref',c.projeto_ref,'verificado_ate',c.verificado_ate)
 || case when p_interna is true and c.verificado_ate>clock_timestamp()
 then jsonb_build_object('cifra',c.cifra) else '{}'::jsonb end
 from licitaflow_central.credencial_gratuita c where c.id;
$$;
create function public.central_credencial_gratuita_administrar(p_projeto text,p_acao text,p_cifra text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_projeto is null or p_projeto !~ '^[a-z][a-z0-9-]{10,61}[a-z0-9]$' then return false; end if;
 if p_acao='bloquear' then
  update licitaflow_central.credencial_gratuita set verificado_ate=clock_timestamp()
  where id and projeto_ref=p_projeto;
  return true;
 end if;
 -- Uma configuração preexistente da cota para outro projeto não pode ser sobrescrita.
 if exists(select from licitaflow_central.cota_gratuita_projeto p where p.projeto_ref<>p_projeto) then return false; end if;
 if p_acao='salvar' and p_cifra like 'v1:%' and length(p_cifra) between 40 and 800 then
  insert into licitaflow_central.credencial_gratuita(id,projeto_ref,cifra,verificado_ate)
   values(true,p_projeto,p_cifra,clock_timestamp()+interval '168 hours')
   on conflict (id) do update set cifra=excluded.cifra,verificado_ate=excluded.verificado_ate
   where credencial_gratuita.projeto_ref=excluded.projeto_ref;
  return found;
 end if;
 if p_acao='renovar' then
  update licitaflow_central.credencial_gratuita set verificado_ate=clock_timestamp()+interval '168 hours'
  where id and projeto_ref=p_projeto;
  return found;
 end if;
 return false;
end;
$$;
revoke all on function public.central_credencial_gratuita_ler(boolean),public.central_credencial_gratuita_administrar(text,text,text) from public,anon,authenticated;
grant execute on function public.central_credencial_gratuita_ler(boolean),public.central_credencial_gratuita_administrar(text,text,text) to service_role;
commit;
