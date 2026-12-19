-- LicitaForce · Atas do PNCP já lidas nas oportunidades, para a ficha de cada empresa.
--
-- Ao abrir uma oportunidade, o servidor lê a ata/termo de julgamento no PNCP e acha quem foi desclassificado,
-- inabilitado e os motivos. Essa leitura ficava só no cache em memória: a Análise de empresa só relia as atas das
-- compras que a empresa VENCEU (até 15), então as desclassificações e inabilitações (que acontecem justamente nas
-- compras que ela perdeu) não apareciam. Aqui fica a leitura (não o PDF), por compra, para a busca por CNPJ.
-- Escrita só pelo servidor (service role); leitura para quem está logado, como em atas_enviadas.
BEGIN;

create table if not exists public.atas_lidas_pncp (
  controle      text primary key check (controle ~ '^\d{14}-1-\d+/\d{4}$'),
  resultado     jsonb not null,
  atualizado_em timestamptz not null default now()
);

alter table public.atas_lidas_pncp enable row level security;
drop policy if exists atas_lidas_pncp_sel on public.atas_lidas_pncp;
create policy atas_lidas_pncp_sel on public.atas_lidas_pncp for select to authenticated using (true);
grant select on public.atas_lidas_pncp to authenticated;

-- A ficha procura o CNPJ por contenção (resultado @> ...): sem índice, cada busca varre a tabela inteira.
create index if not exists atas_lidas_pncp_resultado_idx on public.atas_lidas_pncp using gin (resultado jsonb_path_ops);
create index if not exists atas_enviadas_resultado_idx on public.atas_enviadas using gin (resultado jsonb_path_ops);

COMMIT;
