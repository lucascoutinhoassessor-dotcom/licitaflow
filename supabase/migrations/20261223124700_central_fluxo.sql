-- Segunda etapa aditiva: fronteira de acesso do runtime candidato, sem ligacao
-- com o webhook antigo. Token aleatorio de conector, separado de usuario/Master.
begin;
create function licitaflow_central.conector(p_token text)
returns licitaflow_central.conectores language sql stable security definer set search_path='' as $$
 select c from licitaflow_central.conectores c
 join licitaflow_central.assistentes a on a.id=c.assistente_id and a.org_id=c.org_id and a.empresa_id=c.empresa_id
 join public.empresas e on e.id=c.empresa_id and e.org_id=c.org_id
 join public.organizations o on o.id=c.org_id
 join public.whatsapp_grupos g on g.org_id=c.org_id and g.grupo_jid=c.grupo
 where p_token ~ '^[a-f0-9]{64}$' and c.segredo_sha256=sha256(convert_to(p_token,'UTF8'))
 and c.revogado_em is null and c.expira_em>now()
 and a.status='ativo' and e.ativa and not o.suspensa and o.plano<>'cancelado'
 and not public.teste_encerrado(o.id) and g.status='criado'
$$;
create function licitaflow_central.pode(c licitaflow_central.conectores,p_ator text,p_ferr text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from licitaflow_central.participantes p
  join public.memberships m on m.org_id=c.org_id and m.user_id=p.user_id
  join public.organizations o on o.id=m.org_id
  join licitaflow_central.limite_plano l on l.plano=o.plano and l.ferramenta=p_ferr
  join licitaflow_central.assistentes a on a.id=c.assistente_id and a.org_id=c.org_id and a.empresa_id=c.empresa_id
  where p.conector_id=c.id and p.identificador_hash=p_ator and p.revogado_em is null
    and p_ferr=any(p.ferramentas) and p_ferr=any(a.ferramentas)
    -- Somente consulta publica neste primeiro runtime: acao de escrita ou
    -- uma consulta restrita ainda exige validacao de todo o publico do grupo.
    and p_ferr in ('oportunidades','precos')
 )
$$;
create function public.central_reservar_interacao(p_token text,p_evento text,p_ator text,p_ferramenta text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; a licitaflow_central.assistentes; k uuid; dia date;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or p_evento is null or p_evento !~ '^[A-Za-z0-9_-]{4,128}$'
  or p_ator is null or p_ator !~ '^[a-f0-9]{64}$' then return null; end if;
 -- Serializa reservas/limite e faz a pausa aprovada no Master prevalecer.
 select * into a from licitaflow_central.assistentes where id=c.assistente_id for update;
 if not found or (select id from licitaflow_central.conector(p_token)) is distinct from c.id
  or not licitaflow_central.pode(c,p_ator,p_ferramenta) then return null; end if;
 dia:=(now() at time zone 'America/Sao_Paulo')::date;
 if (select count(*) from licitaflow_central.interacoes i where i.assistente_id=a.id and i.dia_brasilia=dia)>=a.limite_diario then return null; end if;
 insert into licitaflow_central.interacoes(assistente_id,org_id,empresa_id,conector_id,evento_entrada,ator_hash,ferramenta,dia_brasilia)
 values(a.id,c.org_id,c.empresa_id,c.id,p_evento,p_ator,p_ferramenta,dia)
 on conflict(conector_id,evento_entrada) do nothing returning id into k;
 return k;
end $$;
create function public.central_revalidar_interacao(p_token text,p_interacao uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from licitaflow_central.conector(p_token) c join licitaflow_central.interacoes i
  on i.id=p_interacao and i.conector_id=c.id and i.assistente_id=c.assistente_id and i.org_id=c.org_id and i.empresa_id=c.empresa_id
  where licitaflow_central.pode(c,i.ator_hash,i.ferramenta) and i.criado_em>now()-interval '10 minutes')
$$;
create function public.central_marco_interacao(p_token text,p_interacao uuid,p_fase text,p_externo text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; t licitaflow_central.tentativas;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or not public.central_revalidar_interacao(p_token,p_interacao) then return false; end if;
 -- Bloqueio por interacao: arbitra as tentativas concorrentes de envio.
 perform id from licitaflow_central.interacoes where id=p_interacao and conector_id=c.id for update;
 if not found or not public.central_revalidar_interacao(p_token,p_interacao) then return false; end if;
 if p_fase is null or p_fase not in ('processada','consulta_executada','resposta_gerada','envio_solicitado','envio_aceito','falha_processamento','falha_envio') then return false; end if;
 if exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase=p_fase) then return false; end if;
 if p_fase<>'envio_aceito' and p_externo is not null then return false; end if;
 if p_fase='consulta_executada' and not exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase='processada') then return false; end if;
 if p_fase='resposta_gerada' and not exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase='consulta_executada') then return false; end if;
 if p_fase='envio_solicitado' then
  if not exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase='resposta_gerada') then return false; end if;
  insert into licitaflow_central.tentativas(interacao_id,conector_id) values(p_interacao,c.id);
 elsif p_fase in ('envio_aceito','falha_envio') then
  select * into t from licitaflow_central.tentativas where interacao_id=p_interacao and conector_id=c.id for update;
  if not found then return false; end if;
  if p_fase='envio_aceito' then
   if p_externo is null or p_externo !~ '^[A-Za-z0-9_-]{4,128}$' or t.id_externo is not null then return false; end if;
   update licitaflow_central.tentativas set id_externo=p_externo where id=t.id;
  end if;
 end if;
 insert into licitaflow_central.marcos(interacao_id,fase) values(p_interacao,p_fase);
 return true;
end $$;

create function public.central_registrar_recibo(p_token text,p_externo text,p_evento text,p_destino text,p_tipo text,p_em timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; t licitaflow_central.tentativas;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or p_externo is null or p_evento is null or p_evento !~ '^[A-Za-z0-9_-]{4,128}$' or p_destino is null or p_destino !~ '^[a-f0-9]{64}$'
    or p_tipo is null or p_tipo not in ('entrega','leitura') or p_em is null or p_em>now()+interval '5 minutes' then return false; end if;
 select * into t from licitaflow_central.tentativas where conector_id=c.id and id_externo=p_externo;
 if not found or p_em<t.criado_em-interval '5 seconds' then return false; end if;
 -- Primeiro contrato correlaciona somente o solicitante. Nao infere o
 -- publico inteiro de um grupo nem registra um destinatario arbitrario.
 if not exists(select from licitaflow_central.interacoes i where i.id=t.interacao_id and i.conector_id=c.id and i.ator_hash=p_destino) then return false; end if;
 insert into licitaflow_central.recibos(tentativa_id,conector_id,evento_provedor,destinatario_hash,tipo,evento_em)
 values(t.id,c.id,p_evento,p_destino,p_tipo,p_em) on conflict(conector_id,evento_provedor) do nothing;
 return found;
end $$;
create function public.master_central_operacao(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_platform_admin() then raise exception 'acesso restrito ao Master' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.criado_em desc),'[]'::jsonb) from (
   select i.id,i.criado_em,i.ferramenta,
    coalesce((select jsonb_object_agg(m.fase,m.em) from licitaflow_central.marcos m where m.interacao_id=i.id),'{}'::jsonb) as marcos,
    (select min(r.evento_em) from licitaflow_central.recibos r join licitaflow_central.tentativas t on t.id=r.tentativa_id
      where t.interacao_id=i.id and r.tipo in ('entrega','leitura')) as entrega_solicitante_em,
    (select min(r.evento_em) from licitaflow_central.recibos r join licitaflow_central.tentativas t on t.id=r.tentativa_id
      where t.interacao_id=i.id and r.tipo='leitura') as leitura_solicitante_em
   from licitaflow_central.interacoes i join public.empresas e on e.id=i.empresa_id and e.org_id=i.org_id
   where i.empresa_id=p_empresa and i.criado_em>=now()-interval '30 days' order by i.criado_em desc,i.id limit 30
 ) x);
end $$;

revoke all on function public.central_reservar_interacao(text,text,text,text),public.central_revalidar_interacao(text,uuid),public.central_marco_interacao(text,uuid,text,text),public.central_registrar_recibo(text,text,text,text,text,timestamptz),public.master_central_operacao(uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_reservar_interacao(text,text,text,text),public.central_revalidar_interacao(text,uuid),public.central_marco_interacao(text,uuid,text,text),public.central_registrar_recibo(text,text,text,text,text,timestamptz) to anon;
grant execute on function public.master_central_operacao(uuid) to authenticated;
commit;
