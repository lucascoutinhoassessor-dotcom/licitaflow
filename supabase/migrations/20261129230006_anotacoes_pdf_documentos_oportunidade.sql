begin;
create function public.pdf_retangulos_validos(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare r jsonb; v jsonb;
begin
 if jsonb_typeof(p)<>'array' or jsonb_array_length(p)>100 then return false; end if;
 for r in select value from jsonb_array_elements(p) loop
  if jsonb_typeof(r)<>'array' or jsonb_array_length(r)<>4 then return false; end if;
  for v in select value from jsonb_array_elements(r) loop
   if jsonb_typeof(v)<>'number' then return false; end if;
   if abs(v::text::numeric)>1000000 then return false; end if;
  end loop;
  if (r->>2)::numeric<=(r->>0)::numeric or (r->>3)::numeric<=(r->>1)::numeric then return false; end if;
 end loop;
 return true;
end; $$;
create table public.documento_anotacoes (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
 usuario_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 documento_chave text not null check(documento_chave ~ '^[0-9a-f]{64}$'), pagina integer not null check(pagina between 1 and 50000),
 tipo text not null check(tipo in('grifo','area','nota')), cor text not null default '#facc15' check(cor in('#facc15','#4ade80','#fb7185','#38bdf8')),
 texto text not null default '' check(length(texto)<=5000), nota text not null default '' check(length(nota)<=5000),
 retangulos jsonb not null default '[]' check(public.pdf_retangulos_validos(retangulos)),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(tipo='nota' or jsonb_array_length(retangulos)>0)
);
create index documento_anotacoes_leitura on public.documento_anotacoes(org_id,usuario_id,documento_chave,pagina,created_at);
create table public.documento_leituras (
 org_id uuid not null references public.organizations(id) on delete cascade,
 usuario_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 documento_chave text not null check(documento_chave ~ '^[0-9a-f]{64}$'), pagina integer not null default 1 check(pagina between 1 and 50000),
 escala numeric not null default 1 check(escala between 0.25 and 4), ajustar_largura boolean not null default true,
 rotacao integer not null default 0 check(rotacao in(0,90,180,270)), updated_at timestamptz not null default now(),
 primary key(org_id,usuario_id,documento_chave)
);
create index documento_anotacoes_usuario on public.documento_anotacoes(usuario_id);
create index documento_leituras_usuario on public.documento_leituras(usuario_id);
alter table public.documento_anotacoes enable row level security;
alter table public.documento_leituras enable row level security;
revoke all on public.documento_anotacoes,public.documento_leituras from anon;
grant select,insert,update,delete on public.documento_anotacoes,public.documento_leituras to authenticated;
create policy pdf_anotacoes_ler on public.documento_anotacoes for select to authenticated using(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_anotacoes_criar on public.documento_anotacoes for insert to authenticated with check(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_anotacoes_editar on public.documento_anotacoes for update to authenticated using(usuario_id=(select auth.uid()) and public.is_member(org_id)) with check(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_anotacoes_excluir on public.documento_anotacoes for delete to authenticated using(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_leituras_ler on public.documento_leituras for select to authenticated using(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_leituras_criar on public.documento_leituras for insert to authenticated with check(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_leituras_editar on public.documento_leituras for update to authenticated using(usuario_id=(select auth.uid()) and public.is_member(org_id)) with check(usuario_id=(select auth.uid()) and public.is_member(org_id));
create policy pdf_leituras_excluir on public.documento_leituras for delete to authenticated using(usuario_id=(select auth.uid()) and public.is_member(org_id));

alter table public.documentos add column oportunidade_chave text check(length(oportunidade_chave) between 3 and 500);
create index documentos_oportunidade on public.documentos(org_id,oportunidade_chave) where oportunidade_chave is not null;
alter table public.processos drop constraint processos_modalidade_check;
alter table public.processos add constraint processos_modalidade_check check(modalidade in(
 'pregao_eletronico','dispensa_eletronica','concorrencia_eletronica','pregao_presencial','dispensa','inexigibilidade','concorrencia','outra',
 'leilao_eletronico','leilao_presencial','dialogo_competitivo','concurso','manifestacao_interesse','pre_qualificacao','credenciamento'
));
commit;
