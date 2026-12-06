-- 1. Cotador: composição do preço por processo (impostos, despesas, frete e margem padrão, em %). O preço mínimo de
--    cada item é custo com frete ÷ (1 − impostos − despesas − margem).
-- 2. Fornecedores com IA: procura fornecedores com aderência aos itens de um processo, de uma oportunidade ou de um
--    pedido livre, a partir de quem já vendeu esses itens ao governo (Painel de Preços) e dos dados públicos do CNPJ.
--    Uso limitado por plano (chave "fornecedores-ia" em limites_ia): buscas por mês. As buscas ficam guardadas.

create or replace function public.cotacao_valida(p jsonb) returns boolean language sql immutable set search_path='' as $$
 select p is null or (jsonb_typeof(p)='object' and not exists(
  select 1 from jsonb_each(p) e
  where e.key not in('impostos_pct','despesas_pct','frete_pct','margem_pct')
     or not(jsonb_typeof(e.value)='null' or (jsonb_typeof(e.value)='number' and (e.value::text)::numeric>=0 and (e.value::text)::numeric<90))))
$$;
alter table public.processos add column if not exists cotacao jsonb constraint processos_cotacao_check check(public.cotacao_valida(cotacao));

-- Limite por plano: nenhum plano fica sem limite.
update public.plataforma_planos set limites_ia = limites_ia || jsonb_build_object('fornecedores-ia',
  case id when 'trial' then 2 when 'essencial' then 10 when 'profissional' then 30 when 'assessoria' then 80 else 0 end);

create table if not exists public.ia_fornecedores_buscas (
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null references public.organizations(id) on delete cascade,
 processo_id uuid references public.processos(id) on delete set null,
 controle text check(controle is null or controle ~ '^\d{14}-1-\d{1,9}/\d{4}$'),
 titulo text not null check(length(titulo) between 1 and 300),
 pedido text not null default '' check(length(pedido)<=1000),
 uf text check(uf is null or uf ~ '^[A-Z]{2}$'),
 itens jsonb not null default '[]' check(jsonb_typeof(itens)='array' and jsonb_array_length(itens)<=15),
 resultado jsonb not null check(jsonb_typeof(resultado)='object' and length(resultado::text)<=400000),
 modelo text,
 created_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now()
);
create index if not exists ia_fornecedores_buscas_org on public.ia_fornecedores_buscas(org_id, created_at desc);
create index if not exists ia_fornecedores_buscas_processo on public.ia_fornecedores_buscas(processo_id) where processo_id is not null;
create index if not exists ia_fornecedores_buscas_autor on public.ia_fornecedores_buscas(created_by);
alter table public.ia_fornecedores_buscas enable row level security;
revoke all on public.ia_fornecedores_buscas from anon, authenticated;
-- O servidor grava (chave de serviço, depois de conferir o limite); a equipe lê e pode apagar.
grant select, delete on public.ia_fornecedores_buscas to authenticated;
grant all on public.ia_fornecedores_buscas to service_role;
drop policy if exists ia_forn_ler on public.ia_fornecedores_buscas;
create policy ia_forn_ler on public.ia_fornecedores_buscas for select to authenticated using(public.is_member(org_id));
drop policy if exists ia_forn_apagar on public.ia_fornecedores_buscas;
create policy ia_forn_apagar on public.ia_fornecedores_buscas for delete to authenticated using(public.can_write(org_id));
