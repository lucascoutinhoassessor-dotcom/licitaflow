create table public.marketing_leads (
  id uuid primary key default gen_random_uuid(),
  campanha text not null,
  email text not null check (length(email) <= 254),
  respostas jsonb not null check (jsonb_typeof(respostas) = 'object' and octet_length(respostas::text) <= 10000),
  origem jsonb not null default '{}' check (jsonb_typeof(origem) = 'object' and octet_length(origem::text) <= 2400),
  finalidade text not null check (length(finalidade) between 5 and 500),
  promocional boolean not null default false,
  criado_em timestamptz not null default now(),
  etapa text not null default 'novo' check (etapa in ('novo','contatado','qualificado','arquivado')),
  unique (campanha, email)
);

create index marketing_leads_criado on public.marketing_leads (criado_em desc, id);
alter table public.marketing_leads enable row level security;
revoke all on public.marketing_leads from public, anon, authenticated;
grant select, delete on public.marketing_leads to authenticated;
grant update(etapa) on public.marketing_leads to authenticated;
grant all on public.marketing_leads to service_role;
grant select, update on public.landing_campanhas to service_role;

create policy leads_master on public.marketing_leads for all to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));

create table public.marketing_config (
  id boolean primary key default true check (id),
  retencao_leads_dias smallint not null default 180 check (retencao_leads_dias between 30 and 730)
);
insert into public.marketing_config default values;
alter table public.marketing_config enable row level security;
revoke all on public.marketing_config from public, anon, authenticated;
grant select, update (retencao_leads_dias) on public.marketing_config to authenticated;
create policy marketing_config_master on public.marketing_config for all to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('licitaforce-retencao-marketing-leads', '47 5 * * *', $job$
      delete from public.marketing_leads where id in (
        select id from public.marketing_leads
        where criado_em < now() - make_interval(days => (select retencao_leads_dias from public.marketing_config where id))
        order by criado_em, id limit 1000
      )
    $job$);
  end if;
end
$$;

create function public.marketing_registrar_lead(
  p_campanha text, p_formulario jsonb, p_email text, p_respostas jsonb, p_origem jsonb, p_promocional boolean
)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.landing_campanhas
    where slug = p_campanha and publicada and conteudo->'formulario' = p_formulario
    for share
  ) then return false; end if;

  insert into public.marketing_leads (campanha, email, respostas, origem, finalidade, promocional)
  values (p_campanha, p_email, p_respostas, p_origem, p_formulario->>'finalidade', p_promocional)
  on conflict (campanha, email) do nothing;
  return true;
end;
$$;

revoke all on function public.marketing_registrar_lead(text,jsonb,text,jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.marketing_registrar_lead(text,jsonb,text,jsonb,jsonb,boolean) to service_role;
