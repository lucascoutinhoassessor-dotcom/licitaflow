alter table public.landing_campanhas
  add column publicar_em timestamptz,
  add column encerrar_em timestamptz,
  add column arquivada boolean not null default false,
  add constraint campanhas_janela_valida check (publicar_em is null or encerrar_em is null or encerrar_em > publicar_em),
  add constraint campanhas_arquivo_rascunho check (not publicada or not arquivada);

alter policy campanha_publica on public.landing_campanhas
  using (publicada and (publicar_em is null or publicar_em <= now()) and (encerrar_em is null or encerrar_em > now()));

create table public.marketing_versoes (
  id bigint generated always as identity primary key,
  slug text not null,
  conteudo jsonb not null,
  autor uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default now()
);
create index marketing_versoes_slug on public.marketing_versoes (slug, id desc);
alter table public.marketing_versoes enable row level security;
revoke all on public.marketing_versoes from public, anon, authenticated;
grant select on public.marketing_versoes to authenticated;
create policy marketing_versoes_master on public.marketing_versoes for select to authenticated
  using ((select public.is_platform_admin()));
insert into public.marketing_versoes (slug, conteudo)
  select slug, conteudo from public.landing_campanhas where publicada;

create schema if not exists licitaflow_marketing;
revoke all on schema licitaflow_marketing from public, anon, authenticated;

create function licitaflow_marketing.registrar_versao()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not new.publicada then return new; end if;
  if not exists (select 1 from public.landing_campanhas where slug = new.slug and not publicada and not arquivada) then
    raise exception 'Campanha arquivada ou sem rascunho' using errcode = '23514';
  end if;
  if auth.uid() is not null then
    insert into public.admin_audit (ator, acao, alvo, dados)
      values (auth.uid(), 'marketing.publicar', 'landing_campanhas',
        jsonb_build_object('slug', new.slug, 'publicar_em', new.publicar_em, 'encerrar_em', new.encerrar_em));
  end if;
  if tg_op = 'UPDATE' and old.conteudo = new.conteudo then return new; end if;

  insert into public.marketing_versoes(slug, conteudo, autor)
    values (new.slug, new.conteudo, auth.uid());
  delete from public.marketing_versoes where slug = new.slug and id in (
    select id from public.marketing_versoes where slug = new.slug order by id desc offset 10
  );
  return new;
end;
$$;

create trigger registrar_marketing_versao
  after insert or update on public.landing_campanhas
  for each row execute function licitaflow_marketing.registrar_versao();

create function licitaflow_marketing.remover_versoes()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not old.publicada then
    delete from public.marketing_versoes where slug = old.slug;
    if auth.uid() is not null then
      insert into public.admin_audit (ator, acao, alvo, dados)
        values (auth.uid(), 'marketing.excluir_campanha', 'landing_campanhas', jsonb_build_object('slug', old.slug));
    end if;
  elsif auth.uid() is not null and exists (
    select 1 from public.landing_campanhas where slug = old.slug and not publicada
  ) then
    insert into public.admin_audit (ator, acao, alvo, dados)
      values (auth.uid(), 'marketing.despublicar', 'landing_campanhas', jsonb_build_object('slug', old.slug));
  end if;
  return old;
end;
$$;

create trigger remover_marketing_versoes
  after delete on public.landing_campanhas
  for each row execute function licitaflow_marketing.remover_versoes();

create function licitaflow_marketing.auditar_lead()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null then
    insert into public.admin_audit (ator, acao, alvo, dados)
      values (auth.uid(), 'marketing.excluir_lead', 'marketing_leads', jsonb_build_object('lead_id', old.id));
  end if;
  return old;
end;
$$;

create trigger auditar_marketing_lead
  after delete on public.marketing_leads
  for each row execute function licitaflow_marketing.auditar_lead();

create function public.marketing_arquivar_campanha(p_slug text, p_arquivada boolean)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  if not public.is_platform_admin() then raise exception 'Acesso restrito' using errcode = '42501'; end if;
  update public.landing_campanhas set arquivada = p_arquivada where slug = p_slug and not publicada;
  if not found then return false; end if;
  if p_arquivada then delete from public.landing_campanhas where slug = p_slug and publicada; end if;
  return true;
end;
$$;

revoke all on function public.marketing_arquivar_campanha(text,boolean) from public, anon;
grant execute on function public.marketing_arquivar_campanha(text,boolean) to authenticated;

create or replace function public.marketing_registrar_lead(
  p_campanha text, p_formulario jsonb, p_email text, p_respostas jsonb, p_origem jsonb, p_promocional boolean
)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.landing_campanhas
    where slug = p_campanha and publicada and conteudo->'formulario' = p_formulario
      and (publicar_em is null or publicar_em <= now()) and (encerrar_em is null or encerrar_em > now())
    for share
  ) then return false; end if;

  insert into public.marketing_leads (campanha, email, respostas, origem, finalidade, promocional)
  values (p_campanha, p_email, p_respostas, p_origem, p_formulario->>'finalidade', p_promocional)
  on conflict (campanha, email) do nothing;
  return true;
end;
$$;
