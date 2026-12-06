-- Leitor do edital com as ferramentas do celular (como nos leitores de PDF): além de grifo, área e nota,
-- agora texto livre na página, caneta (traços) e imagem. E um caderno de anotações por oportunidade/processo,
-- que a IA usa nas análises (Planejar com IA, Acompanhar e o chat da Minha IA).

-- 1. Novos tipos de anotação no PDF.
create or replace function public.pdf_tracos_validos(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare t jsonb; v jsonb;
begin
 if jsonb_typeof(p)<>'array' or jsonb_array_length(p)>20 then return false; end if;
 for t in select value from jsonb_array_elements(p) loop
  if jsonb_typeof(t)<>'array' or jsonb_array_length(t)<4 or jsonb_array_length(t)>3000 or jsonb_array_length(t)%2<>0 then return false; end if;
  for v in select value from jsonb_array_elements(t) loop
   if jsonb_typeof(v)<>'number' or abs(v::text::numeric)>1000000 then return false; end if;
  end loop;
 end loop;
 return true;
end $$;

alter table public.documento_anotacoes drop constraint if exists documento_anotacoes_tipo_check;
alter table public.documento_anotacoes add constraint documento_anotacoes_tipo_check check(tipo in('grifo','area','nota','texto','desenho','imagem'));
alter table public.documento_anotacoes drop constraint if exists documento_anotacoes_cor_check;
alter table public.documento_anotacoes add constraint documento_anotacoes_cor_check check(cor in('#facc15','#4ade80','#fb7185','#38bdf8','#ef4444','#111827','#2563eb'));
alter table public.documento_anotacoes add column if not exists tracos jsonb not null default '[]' constraint documento_anotacoes_tracos_check check(public.pdf_tracos_validos(tracos));
alter table public.documento_anotacoes add column if not exists imagem text constraint documento_anotacoes_imagem_check check(imagem is null or (length(imagem)<=400000 and imagem ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$'));
alter table public.documento_anotacoes add constraint documento_anotacoes_imagem_coerente check((tipo='imagem')=(imagem is not null));
alter table public.documento_anotacoes add constraint documento_anotacoes_desenho_coerente check(tipo<>'desenho' or jsonb_array_length(tracos)>0);

-- 2. Anotações da equipe por oportunidade (pncp:<controle>) ou por processo sem edital do PNCP (processo:<id>).
-- A mesma chave é usada na página da oportunidade e no processo criado a partir dela.
create table public.oportunidade_anotacoes (
 org_id uuid not null references public.organizations(id) on delete cascade,
 chave text not null check(chave ~ '^(pncp:[0-9]{14}-[0-9]{1,2}-[0-9]{1,6}/[0-9]{4}|processo:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'),
 conteudo text not null default '' check(length(conteudo)<=600000),
 texto text not null default '' check(length(texto)<=20000),
 updated_by uuid default auth.uid() references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(org_id,chave)
);
create index oportunidade_anotacoes_autor on public.oportunidade_anotacoes(updated_by);
alter table public.oportunidade_anotacoes enable row level security;
revoke all on public.oportunidade_anotacoes from anon;
grant select,insert,update,delete on public.oportunidade_anotacoes to authenticated;
grant select on public.oportunidade_anotacoes to service_role;
create policy oport_anot_ler on public.oportunidade_anotacoes for select to authenticated using(public.is_member(org_id));
create policy oport_anot_criar on public.oportunidade_anotacoes for insert to authenticated with check(public.can_write(org_id));
create policy oport_anot_editar on public.oportunidade_anotacoes for update to authenticated using(public.can_write(org_id)) with check(public.can_write(org_id));
create policy oport_anot_excluir on public.oportunidade_anotacoes for delete to authenticated using(public.can_write(org_id));

-- Quem salvou por último e quando (não dá para forjar pelo cliente).
create function public.oportunidade_anotacoes_carimbo() returns trigger language plpgsql set search_path='' as $$
begin
 new.updated_at := now();
 if auth.uid() is not null then new.updated_by := auth.uid(); end if;
 if tg_op='UPDATE' then new.created_at := old.created_at; end if;
 return new;
end $$;
create trigger oportunidade_anotacoes_carimbo before insert or update on public.oportunidade_anotacoes for each row execute function public.oportunidade_anotacoes_carimbo();
