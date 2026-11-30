begin;
-- Mensagens dirigidas à organização têm leitura individual por pessoa.
create table public.notificacao_leituras (
 notificacao_id uuid not null references public.notificacoes(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 lida_em timestamptz not null default now(),
 primary key(notificacao_id,user_id)
);
alter table public.notificacao_leituras enable row level security;
revoke all on public.notificacao_leituras from public,anon,authenticated;
grant select,insert on public.notificacao_leituras to authenticated;
create policy notificacao_leitura_propria on public.notificacao_leituras for select to authenticated using(user_id=(select auth.uid()));
create policy notificacao_leitura_inserir on public.notificacao_leituras for insert to authenticated with check(
 user_id=(select auth.uid()) and exists(select 1 from public.notificacoes n where n.id=notificacao_id and public.is_member(n.org_id) and (n.user_id is null or n.user_id=(select auth.uid())))
);
drop policy notif_upd on public.notificacoes;
create policy notif_upd on public.notificacoes for update to authenticated
 using(public.is_member(org_id) and user_id=(select auth.uid()))
 with check(public.is_member(org_id) and user_id=(select auth.uid()));

-- A mesma seleção alimenta o sino, o contador e a tela de histórico. RLS permanece aplicada.
create function public.notificacoes_visiveis(p_org uuid)
returns table(tipo text,id uuid,titulo text,texto text,data timestamptz,link text,ia boolean,lida boolean)
language sql stable security invoker set search_path='' as $$
 select 'aviso'::text,a.id,a.titulo,a.texto,a.publicar_em,null::text,false,
  exists(select 1 from public.aviso_leituras l where l.aviso_id=a.id and l.user_id=(select auth.uid()))
 from public.plataforma_avisos a
 where public.is_member(p_org) and a.ativo and a.publicar_em<=now() and (a.expira_em is null or a.expira_em>now())
  and ((a.org_id is null and coalesce(cardinality(a.org_ids),0)=0) or a.org_id=p_org or p_org=any(a.org_ids))
  and exists(select 1 from public.memberships m where m.org_id=p_org and m.user_id=(select auth.uid()) and m.created_at<=a.publicar_em)
 union all
 select 'mensagem'::text,n.id,n.titulo,coalesce(n.mensagem,''),n.created_at,n.link,n.tipo in('ia','agentes','radar'),
  case when n.user_id is null then exists(select 1 from public.notificacao_leituras l where l.notificacao_id=n.id and l.user_id=(select auth.uid())) else n.lida_em is not null end
 from public.notificacoes n where n.org_id=p_org and public.is_member(p_org) and (n.user_id=(select auth.uid()) or n.user_id is null);
$$;
create function public.central_notificacoes(p_org uuid,p_pagina integer default 1,p_so_nao_lidas boolean default false) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
begin
 if auth.uid() is null or not public.is_member(p_org) then raise exception 'Organização não autorizada';end if;
 if p_pagina is null or p_pagina<1 or p_pagina>100000 then raise exception 'Página inválida';end if;
 return(with base as materialized(select * from public.notificacoes_visiveis(p_org)),
 filtradas as(select * from base where not coalesce(p_so_nao_lidas,false) or not lida),
 pagina as(select * from filtradas order by data desc,tipo,id limit 20 offset (p_pagina-1)*20)
 select jsonb_build_object('total',(select count(*) from filtradas),'naoLidas',(select count(*) from base where not lida),
 'itens',coalesce((select jsonb_agg(to_jsonb(p) order by p.data desc,p.tipo,p.id) from pagina p),'[]'::jsonb)));
end $$;
create function public.central_notificacoes_ler(p_org uuid,p_itens jsonb default '[]',p_todas boolean default false) returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer:=0;k integer;
begin
 if auth.uid() is null or not public.is_member(p_org) then raise exception 'Organização não autorizada';end if;
 if p_itens is null or jsonb_typeof(p_itens)<>'array' or jsonb_array_length(p_itens)>100 then raise exception 'Lista inválida';end if;
 with alvos as(select v.* from public.notificacoes_visiveis(p_org) v where not v.lida and (coalesce(p_todas,false) or exists(select 1 from jsonb_array_elements(p_itens) x where x->>'tipo'=v.tipo and x->>'id'=v.id::text)))
 insert into public.aviso_leituras(aviso_id,user_id) select id,auth.uid() from alvos where tipo='aviso' on conflict do nothing;
 get diagnostics k=row_count;n:=n+k;
 with alvos as(select v.* from public.notificacoes_visiveis(p_org) v where not v.lida and v.tipo='mensagem' and (coalesce(p_todas,false) or exists(select 1 from jsonb_array_elements(p_itens) x where x->>'tipo'=v.tipo and x->>'id'=v.id::text)))
 insert into public.notificacao_leituras(notificacao_id,user_id) select a.id,auth.uid() from alvos a join public.notificacoes m on m.id=a.id where m.user_id is null on conflict do nothing;
 get diagnostics k=row_count;n:=n+k;
 with alvos as(select v.* from public.notificacoes_visiveis(p_org) v where not v.lida and v.tipo='mensagem' and (coalesce(p_todas,false) or exists(select 1 from jsonb_array_elements(p_itens) x where x->>'tipo'=v.tipo and x->>'id'=v.id::text)))
 update public.notificacoes m set lida_em=now() from alvos a where m.id=a.id and m.user_id=auth.uid() and m.org_id=p_org;
 get diagnostics k=row_count;return n+k;
end $$;
revoke all on function public.notificacoes_visiveis(uuid),public.central_notificacoes(uuid,integer,boolean),public.central_notificacoes_ler(uuid,jsonb,boolean) from public,anon;
grant execute on function public.notificacoes_visiveis(uuid),public.central_notificacoes(uuid,integer,boolean),public.central_notificacoes_ler(uuid,jsonb,boolean) to authenticated;
commit;
