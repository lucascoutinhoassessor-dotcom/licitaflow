-- Cota mensal do candidato: reusa o limite salvo em IA dos agentes, por
-- organização/provedor. Não afirma consolidar o consumo dos agentes legados.
begin;
create table licitaflow_central.cota_modelo(
 interacao_id uuid primary key references licitaflow_central.interacoes(id),
 org_id uuid not null, provedor text not null,
 mes date not null, criado_em timestamptz not null default now()
);
alter table licitaflow_central.cota_modelo enable row level security;
revoke all on licitaflow_central.cota_modelo from public,anon,authenticated,service_role;
create index central_cota_modelo_mes on licitaflow_central.cota_modelo(org_id,provedor,mes);

create function public.central_reservar_modelo(p_token text,p_interacao uuid,p_provedor text,p_modelo text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; limite int; v_mes date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
begin
 if p_provedor is null or p_modelo is null then return false; end if;
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or not exists(
  select 1 from licitaflow_central.interacoes i join licitaflow_central.turnos_motor t on t.interacao_id=i.id
   join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='processada'
  where i.id=p_interacao and i.conector_id=c.id and i.org_id=c.org_id and i.empresa_id=c.empresa_id
    and i.criado_em>now()-interval '2 minutes' and licitaflow_central.pode(c,i.ator_hash,i.ferramenta)
 ) then return false; end if;
 if p_provedor='google' and not public.ia_gemini_liberado(c.org_id,'agentes') then return false; end if;
 -- Serializa reservas e mudanças na configuração do provedor sem ler a coluna da chave.
 select limite_mensal into limite from public.ia_chaves_agentes
 where provedor=p_provedor and ativa and (p_modelo=any(modelos) or (p_provedor='fila' and p_modelo='fila'))
 for update;
 if limite is null or (select count(*) from licitaflow_central.cota_modelo m where m.org_id=c.org_id and m.provedor=p_provedor and m.mes=v_mes)>=limite
 then return false; end if;
 insert into licitaflow_central.cota_modelo(interacao_id,org_id,provedor,mes)
 values(p_interacao,c.org_id,p_provedor,v_mes) on conflict do nothing;
 return found;
end $$;
revoke all on function public.central_reservar_modelo(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.central_reservar_modelo(text,uuid,text,text) to anon;
commit;
