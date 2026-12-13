-- IA de engajamento: os rascunhos levam o cliente (org_id) para o servidor usar a IA cadastrada em
-- Master → IA dos agentes, que confere se o Gemini está liberado para aquele cliente.
BEGIN;
create or replace function public.engajamento_rascunhos(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'org_id', m.org_id, 'cliente', o.nome, 'turno', m.turno, 'gatilho', m.gatilho,
      'titulo', m.titulo, 'texto', m.texto, 'link', m.link, 'sinais', m.sinais, 'tom', c.tom,
      'orientacao_geral', c.orientacao, 'orientacao_cliente', x.orientacao) order by m.created_at)
    from (select * from public.engajamento_mensagens where status = 'rascunho' and created_at > now() - interval '20 minutes' order by created_at limit 30) m
    join public.organizations o on o.id = m.org_id
    cross join public.engajamento_config c
    left join public.engajamento_clientes x on x.org_id = m.org_id), '[]');
end $$;
revoke all on function public.engajamento_rascunhos(text) from public, anon, authenticated;
grant execute on function public.engajamento_rascunhos(text) to service_role;
COMMIT;
