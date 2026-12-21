-- Metadados técnicos da geração, nunca prompt, resposta, chave ou cobrança.
begin;
create table licitaflow_central.modelos_observados(
 interacao_id uuid primary key references licitaflow_central.interacoes(id),
 modelo text not null check(modelo ~ '^[A-Za-z0-9._:/@-]{2,120}$'),
 entrada int check(entrada between 0 and 1000000),
 saida int check(saida between 0 and 1000000),
 em timestamptz not null default now()
);
alter table licitaflow_central.modelos_observados enable row level security;
revoke all on licitaflow_central.modelos_observados from public,anon,authenticated,service_role;

create function public.central_modelo_utilizado(p_token text,p_interacao uuid,p_modelo text,p_entrada int,p_saida int)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_modelo,'') !~ '^[A-Za-z0-9._:/@-]{2,120}$'
    or coalesce(p_entrada,0) not between 0 and 1000000 or coalesce(p_saida,0) not between 0 and 1000000 then return false; end if;
 insert into licitaflow_central.modelos_observados(interacao_id,modelo,entrada,saida)
 select i.id,p_modelo,p_entrada,p_saida from licitaflow_central.conector(p_token) c
 join licitaflow_central.interacoes i on i.id=p_interacao and i.conector_id=c.id and i.org_id=c.org_id and i.empresa_id=c.empresa_id
 join licitaflow_central.turnos_motor t on t.interacao_id=i.id
 join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='processada'
 where i.criado_em>now()-interval '2 minutes' and licitaflow_central.pode(c,i.ator_hash,i.ferramenta)
 on conflict do nothing;
 return found;
end $$;
revoke all on function public.central_modelo_utilizado(text,uuid,text,int,int) from public,anon,authenticated,service_role;
grant execute on function public.central_modelo_utilizado(text,uuid,text,int,int) to anon;
create or replace function public.master_central_operacao(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.criado_em desc),'[]'::jsonb) from (
   select i.id,i.criado_em,i.ferramenta,
    (select jsonb_strip_nulls(jsonb_build_object('modelo',mo.modelo,'entrada',mo.entrada,'saida',mo.saida,'em',mo.em))
      from licitaflow_central.modelos_observados mo where mo.interacao_id=i.id) as uso_informado,
    coalesce((select jsonb_object_agg(m.fase,m.em) from licitaflow_central.marcos m where m.interacao_id=i.id),'{}'::jsonb) as marcos,
    (select min(r.evento_em) from licitaflow_central.recibos r join licitaflow_central.tentativas t on t.id=r.tentativa_id
      where t.interacao_id=i.id and r.tipo in ('entrega','leitura')) as entrega_solicitante_em,
    (select min(r.evento_em) from licitaflow_central.recibos r join licitaflow_central.tentativas t on t.id=r.tentativa_id
      where t.interacao_id=i.id and r.tipo='leitura') as leitura_solicitante_em
   from licitaflow_central.interacoes i join public.empresas e on e.id=i.empresa_id and e.org_id=i.org_id
   where i.empresa_id=p_empresa and i.criado_em>=now()-interval '30 days' order by i.criado_em desc,i.id limit 30
 ) x);
end $$;

commit;
