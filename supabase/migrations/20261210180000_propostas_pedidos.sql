-- Concorrentes por item sem extensão: o site deixa um pedido quando alguém abre uma compra do
-- Compras.gov.br, e o app Pregão ao Vivo da mesma empresa abre a página pública da compra e guarda as
-- propostas em atas_enviadas (visível para todos os clientes). Um pedido por empresa e compra.
create table if not exists public.propostas_pedidos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  id_compra text not null check (id_compra ~ '^\d{15,20}$'),
  itens int[] not null default '{}' check (cardinality(itens) <= 200),
  pedido_por uuid default auth.uid() references auth.users(id) on delete set null,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'coletando', 'concluido', 'erro')),
  computador_id uuid references public.pav_computadores(id) on delete set null,
  itens_coletados int,
  erro text check (char_length(erro) <= 400),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (org_id, id_compra)
);

create index if not exists propostas_pedidos_fila on public.propostas_pedidos (org_id, situacao, atualizado_em);

alter table public.propostas_pedidos enable row level security;
drop policy if exists propostas_pedidos_sel on public.propostas_pedidos;
create policy propostas_pedidos_sel on public.propostas_pedidos for select to authenticated using (public.is_member(org_id));
drop policy if exists propostas_pedidos_ins on public.propostas_pedidos;
create policy propostas_pedidos_ins on public.propostas_pedidos for insert to authenticated with check (public.is_member(org_id));
drop policy if exists propostas_pedidos_upd on public.propostas_pedidos;
create policy propostas_pedidos_upd on public.propostas_pedidos for update to authenticated using (public.is_member(org_id)) with check (public.is_member(org_id));

grant select, insert, update on public.propostas_pedidos to authenticated;
