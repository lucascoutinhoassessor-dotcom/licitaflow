-- Processos incluídos pela Consultora do WhatsApp nasciam com a modalidade "outra".
-- Passa a valer a do catálogo (mesmo mapeamento do Radar e do app), e os que já entraram são corrigidos.
do $$
declare v text; f regprocedure := to_regprocedure('public.central_whatsapp_acao(text,uuid,text,jsonb)');
begin
  if f is null then return; end if; -- a Consultora do WhatsApp não está instalada neste banco

  execute $f$create or replace function licitaflow_central.modalidade_do_catalogo(p_controle text) returns text
    language sql stable security definer set search_path='' as $x$
    select coalesce((select case i.modalidade when 1 then 'leilao_eletronico' when 2 then 'dialogo_competitivo' when 3 then 'concurso'
      when 4 then 'concorrencia_eletronica' when 5 then 'concorrencia' when 6 then 'pregao_eletronico' when 7 then 'pregao_presencial'
      when 8 then 'dispensa' when 9 then 'inexigibilidade' when 10 then 'manifestacao_interesse' when 11 then 'pre_qualificacao'
      when 12 then 'credenciamento' when 13 then 'leilao_presencial' end
      from public.oportunidades_indice i where i.controle=p_controle limit 1),'outra') $x$ $f$;
  revoke all on function licitaflow_central.modalidade_do_catalogo(text) from public,anon,authenticated;

  v := pg_get_functiondef(f);
  if position('modalidade_do_catalogo' in v)=0 then
    if position('''outra'',g.usuario' in v)=0 then raise exception 'central_whatsapp_acao mudou: confira antes de aplicar'; end if;
    execute replace(v,'''outra'',g.usuario','licitaflow_central.modalidade_do_catalogo(v_controle),g.usuario');
  end if;

  update public.processos p set modalidade=licitaflow_central.modalidade_do_catalogo(p.pncp_controle)
   where p.modalidade='outra' and licitaflow_central.modalidade_do_catalogo(p.pncp_controle)<>'outra'
     and exists(select from public.processo_eventos e where e.processo_id=p.id and e.origem='agente' and e.titulo='Incluído pelo assistente do WhatsApp');
end $$;
