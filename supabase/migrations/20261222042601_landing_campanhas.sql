create table public.landing_campanhas (
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 64),
  publicada boolean not null,
  conteudo jsonb not null check (jsonb_typeof(conteudo) = 'object' and octet_length(conteudo::text) <= 24000),
  primary key (slug, publicada)
);

alter table public.landing_campanhas enable row level security;
revoke all on public.landing_campanhas from public, anon, authenticated;
grant select on public.landing_campanhas to anon, authenticated;
grant insert, update, delete on public.landing_campanhas to authenticated;

create policy campanha_publica on public.landing_campanhas for select to anon, authenticated
  using (publicada);
create policy campanha_master on public.landing_campanhas for all to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));
