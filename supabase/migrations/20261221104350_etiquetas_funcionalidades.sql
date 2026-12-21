begin;
set local lock_timeout = '1s';
set local statement_timeout = '10s';
alter table public.plataforma_modulos
  add column etiqueta text check (etiqueta in ('beta', 'novo'));

create or replace function public.admin_modulos() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  return coalesce((select jsonb_object_agg(m.id, jsonb_build_object('estado', m.estado,
    'orgs_teste', m.orgs_teste, 'planos', m.planos, 'updated_at', m.updated_at, 'etiqueta', m.etiqueta))
    from public.plataforma_modulos m), '{}'::jsonb);
end; $$;

create function public.admin_salvar_etiqueta_funcionalidade(p_id text, p_etiqueta text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  if p_etiqueta is not null and p_etiqueta not in ('beta', 'novo') then raise exception 'Etiqueta inválida'; end if;
  -- Nunca inicializa liberação/faz upsert e não toca nos campos de acesso. RLS/políticas/trigger mantidos.
  update public.plataforma_modulos
     set etiqueta = p_etiqueta, updated_at = now()
   where id = p_id and estado in ('liberado', 'teste');
  if not found then raise exception 'Salve a liberação antes de editar a etiqueta'; end if;
end; $$;

create function public.etiquetas_funcionalidades_da_org(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare estados jsonb;
begin
  if p_org is null or auth.uid() is null then raise exception 'Acesso negado'; end if;
  -- Reutiliza a mesma verificação de associação e resolução efetiva por plano/cliente.
  estados := public.modulos_da_org(p_org);
  return coalesce((
    select jsonb_object_agg(m.id,m.etiqueta) from public.plataforma_modulos m
    where m.etiqueta is not null and estados->>m.id = 'liberado'
      and case
      when m.id like 'recurso-%' then exists (
        select 1 from (values
      ('recurso-abrir-documento', array['documentos']),
      ('recurso-abrir-edital-portal', array['oportunidades','processos']),
      ('recurso-acompanhar-preparacao', array['processos']),
      ('recurso-agenda-semanal', array['prazos']),
      ('recurso-agente-cotador', array['agentes']),
      ('recurso-agente-juridico', array['agentes']),
      ('recurso-agente-leitor', array['agentes']),
      ('recurso-agente-radar', array['agentes']),
      ('recurso-agente-sentinela', array['agentes']),
      ('recurso-agente-termometro', array['agentes']),
      ('recurso-analise-contratos-pncp', array['analise-empresas']),
      ('recurso-analise-detalhes-empresa', array['analise-empresas']),
      ('recurso-analise-participacoes-empresa', array['analise-empresas']),
      ('recurso-anexos-processo', array['processos']),
      ('recurso-anotacoes', array['oportunidades','processos']),
      ('recurso-arquivos-edital', array['oportunidades','processos']),
      ('recurso-cadastrar-documento', array['documentos']),
      ('recurso-codigo-comprasnet', array['oportunidades']),
      ('recurso-concorrentes-edital', array['oportunidades']),
      ('recurso-contratacoes-futuras', array['analise-mercado']),
      ('recurso-criar-contrato', array['contratos']),
      ('recurso-editar-contrato', array['contratos']),
      ('recurso-editar-documento', array['documentos']),
      ('recurso-editar-empenho', array['contratos']),
      ('recurso-editar-fatura', array['contratos']),
      ('recurso-excluir-contrato', array['contratos']),
      ('recurso-excluir-documento', array['documentos']),
      ('recurso-excluir-empenho', array['contratos']),
      ('recurso-exportar-contrato-pdf', array['contratos']),
      ('recurso-exportar-contratos-pdf', array['contratos']),
      ('recurso-exportar-csv', array['relatorios']),
      ('recurso-exportar-financeiro-pdf', array['financeiro']),
      ('recurso-fornecedores-exportar', array['agentes']),
      ('recurso-fornecedores-ia', array['agentes']),
      ('recurso-fornecedores-importacao', array['agentes']),
      ('recurso-fornecedores-internacional', array['agentes']),
      ('recurso-fornecedores-web', array['agentes']),
      ('recurso-gerar-propostas-declaracoes', array['documentos','oportunidades','processos']),
      ('recurso-historico-detalhes-compra', array['historico-precos']),
      ('recurso-importar-oportunidade', array['oportunidades']),
      ('recurso-inverter-ordem', array['oportunidades','processos']),
      ('recurso-juridico-contrarrazoes', array['juridico']),
      ('recurso-juridico-esclarecimento', array['juridico']),
      ('recurso-juridico-impugnacao', array['juridico']),
      ('recurso-juridico-intencao-recurso', array['juridico']),
      ('recurso-juridico-minuta', array['juridico']),
      ('recurso-juridico-modelos', array['juridico']),
      ('recurso-juridico-recurso', array['juridico']),
      ('recurso-localizar-edital', array['oportunidades']),
      ('recurso-marcar-fatura-paga', array['financeiro']),
      ('recurso-modelo-proposta', array['documentos']),
      ('recurso-modelos-declaracao', array['documentos']),
      ('recurso-monitorar-processo', array['processos']),
      ('recurso-oportunidade-potenciais-empresa', array['oportunidades']),
      ('recurso-pav-portal-bll', array['pregao-ao-vivo']),
      ('recurso-pav-portal-bnc', array['pregao-ao-vivo']),
      ('recurso-pav-portal-comprasgov', array['pregao-ao-vivo']),
      ('recurso-pav-portal-licitanet', array['pregao-ao-vivo']),
      ('recurso-pav-portal-pcp', array['pregao-ao-vivo']),
      ('recurso-planilhas-engenharia', array['planilhas']),
      ('recurso-prazo-concluir', array['prazos']),
      ('recurso-prazo-editar', array['prazos']),
      ('recurso-prazo-excluir', array['prazos']),
      ('recurso-prazo-novo', array['prazos']),
      ('recurso-pregao-instalador', array['pregao-ao-vivo']),
      ('recurso-proximas-disputas', array['oportunidades']),
      ('recurso-puxar-dados-edital', array['processos']),
      ('recurso-radar-automatico', array['agentes']),
      ('recurso-registrar-empenho', array['contratos']),
      ('recurso-registrar-entrega', array['contratos']),
      ('recurso-registrar-fatura', array['contratos']),
      ('recurso-sem-propostas', array['oportunidades']),
      ('recurso-sem-vencedor', array['oportunidades']),
      ('recurso-sem-vencedor-portal', array['oportunidades']),
      ('recurso-tarefas', array['processos']),
      ('recurso-ver-itens-edital', array['oportunidades'])
        ) as r(id, pais) where r.id=m.id
          and exists (select 1 from unnest(r.pais) as p(id) where estados->>p.id='liberado'))
      when m.id like 'filtro-%' or m.id like 'modalidade-%' or m.id like 'portal-oportunidades-%' then estados->>'oportunidades'='liberado'
      when m.id like 'mercado-%' then coalesce(estados->>'mercados','liberado')='liberado'
      else true end
      and (m.id <> 'recurso-sem-propostas' or coalesce(estados->>'portal-oportunidades-pcp','liberado') = 'liberado')
  ), '{}'::jsonb);
end; $$;

revoke execute on function public.admin_salvar_etiqueta_funcionalidade(text,text), public.etiquetas_funcionalidades_da_org(uuid) from public, anon;
grant execute on function public.admin_salvar_etiqueta_funcionalidade(text,text), public.etiquetas_funcionalidades_da_org(uuid) to authenticated;
commit;
