-- LicitaForce · Saúde do sistema (master).
-- Guarda a chave de acesso do Supabase que o master informa no painel (cifrada no servidor), a opção de
-- correção automática e o resultado da última verificação/correção. Só o servidor lê e grava (chave de serviço).
-- Pode rodar mais de uma vez: o próprio painel aplica este arquivo antes de guardar a chave, se ele faltar.

create table if not exists public.plataforma_saude (
  id              boolean primary key default true check (id),
  token_cifrado   text,
  token_final     text check (token_final is null or length(token_final) <= 8),
  autocorrecao    boolean not null default false,
  verificacao     jsonb,
  verificado_em   timestamptz,
  correcao        jsonb,
  corrigido_em    timestamptz,
  faltas          jsonb not null default '[]'::jsonb,
  atualizado_por  uuid references auth.users (id) on delete set null,
  updated_at      timestamptz not null default now()
);
alter table public.plataforma_saude enable row level security;
revoke all on public.plataforma_saude from anon, authenticated;
grant select, insert, update on public.plataforma_saude to service_role;
insert into public.plataforma_saude (id) values (true) on conflict (id) do nothing;

-- Anotações por oportunidade/processo e o agente Fornecedores com IA passam a ser recursos que o master libera
-- em Funcionalidades. Nascem liberados para não sumir de quem já usa.
insert into public.plataforma_modulos (id, estado) values ('recurso-anotacoes', 'liberado'), ('recurso-fornecedores-ia', 'liberado')
on conflict (id) do nothing;
