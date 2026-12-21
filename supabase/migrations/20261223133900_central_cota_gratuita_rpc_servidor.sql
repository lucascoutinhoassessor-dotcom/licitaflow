-- Chamadas de cota da Central partem do servidor, nunca do navegador.
-- As três funções continuam exigindo token do vínculo + interação + organização autorizada.
begin;
revoke execute on function public.central_modelos_gratuitos(text,uuid,text),
 public.central_reservar_cota_gratuita(text,uuid,text,text,int,int),
 public.central_finalizar_cota_gratuita(text,uuid,uuid,int,int) from public,anon,authenticated;
grant execute on function public.central_modelos_gratuitos(text,uuid,text),
 public.central_reservar_cota_gratuita(text,uuid,text,text,int,int),
 public.central_finalizar_cota_gratuita(text,uuid,uuid,int,int) to service_role;
-- O catálogo reutiliza a autorização do turno da Central e as regras do plano.
-- Não aceita empresa ou organização do chamador e não depende da Consultora.
create function public.central_portais_catalogo(p_token text, p_interacao uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_object_agg(m.id, case when m.estado = 'teste' then
      case when public.modulo_liberado(i.org_id, m.id) then 'liberado' else 'oculto' end
    else m.estado end)
    from public.plataforma_modulos m where m.id like 'portal-oportunidades-%'
  ), '{}'::jsonb)
  from licitaflow_central.interacoes i
  where i.id = p_interacao
    and public.central_revalidar_leitura(p_token, i.id, 'oportunidades', 'leitura')
$$;
revoke all on function public.central_portais_catalogo(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.central_portais_catalogo(text, uuid) to service_role;

create function public.central_painel_disponivel(p_empresa uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from licitaflow_central.assistentes a
    join public.empresas e on e.id = a.empresa_id and e.org_id = a.org_id and e.ativa
    join public.organizations o on o.id = a.org_id and not o.suspensa and o.plano <> 'cancelado'
    join public.memberships m on m.org_id = o.id and m.user_id = auth.uid()
    join licitaflow_central.leituras_privadas p on p.assistente_id = a.id and p.user_id = m.user_id and p.autorizado
    join licitaflow_central.limite_plano l on l.plano = o.plano and l.ferramenta = p.ferramenta
    where a.empresa_id = p_empresa and a.status = 'ativo' and p.ferramenta = any(a.ferramentas)
      and not public.teste_encerrado(o.id)
  )
$$;
revoke all on function public.central_painel_disponivel(uuid) from public, anon, authenticated, service_role;
grant execute on function public.central_painel_disponivel(uuid) to authenticated;

commit;
