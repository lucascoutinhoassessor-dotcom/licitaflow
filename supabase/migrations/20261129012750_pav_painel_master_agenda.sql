-- LicitaForce · Master: quem está usando o Pregão ao Vivo agora.
-- O programa manda, junto com o sinal de vida de cada minuto, o estado da máquina de lances (modo simulação,
-- itens ligados com o lance mínimo, portal logado). O master vê computadores conectados, sessões acompanhadas e
-- lances da máquina hoje, para saber se é seguro publicar uma mudança sem atrapalhar uma disputa.
BEGIN;

create or replace function public.admin_pregao_ao_vivo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  return jsonb_build_object(
    'agora', now(),
    'computadores', coalesce((
      select jsonb_agg(c order by c->>'sinal_em' desc) from (
        select jsonb_build_object(
          'id', pc.id, 'org_id', pc.org_id, 'org_nome', o.nome, 'usuario', u.email, 'nome', pc.nome, 'versao', pc.versao,
          'sinal_em', pc.sinal_em, 'conectado', pc.sinal_em > now() - interval '3 minutes', 'estado', pc.estado) c
        from public.pav_computadores pc
        join public.organizations o on o.id = pc.org_id
        left join auth.users u on u.id = pc.user_id
        where pc.sinal_em > now() - interval '30 days'
        order by pc.sinal_em desc limit 300
      ) x), '[]'::jsonb),
    'sessoes', coalesce((
      select jsonb_agg(s order by s->>'ultimo' desc nulls last) from (
        select jsonb_build_object(
          'id', ps.id, 'org_nome', o.nome, 'portal', ps.portal, 'chave', ps.chave, 'titulo', ps.titulo, 'situacao', ps.situacao,
          'processo', p.objeto, 'processo_id', p.id, 'numero', p.numero, 'data_abertura', p.data_abertura,
          'usuario', u.email, 'conectado', coalesce(pc.sinal_em > now() - interval '3 minutes', false), 'sinal_em', ps.sinal_em, 'ultimo', ps.ultimo_evento_em,
          'lances_maquina_hoje', (select count(*) from public.pav_eventos e where e.sessao_id = ps.id and e.tipo = 'lance'
            and e.autor = 'Máquina de lances' and e.created_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')) s
        from public.pav_sessoes ps
        join public.organizations o on o.id = ps.org_id
        left join public.processos p on p.id = ps.processo_id
        left join public.pav_computadores pc on pc.id = ps.computador_id
        left join auth.users u on u.id = pc.user_id
        where ps.situacao = 'acompanhando' or ps.ultimo_evento_em > now() - interval '2 days'
        order by ps.ultimo_evento_em desc nulls last limit 300
      ) y), '[]'::jsonb),
    'agenda', coalesce((
      select jsonb_agg(a order by a->>'data_abertura') from (
        select jsonb_build_object('id', p.id, 'org_nome', o.nome, 'numero', p.numero, 'objeto', p.objeto,
          'portal', p.portal, 'data_abertura', p.data_abertura, 'usuario', u.email, 'etapa', p.etapa,
          'usuarios', coalesce((select jsonb_agg(distinct au.email) from public.memberships m
            join auth.users au on au.id=m.user_id where m.org_id=p.org_id), '[]'::jsonb)) a
        from public.processos p join public.organizations o on o.id=p.org_id
        left join auth.users u on u.id=p.responsavel_id
        where p.arquivado_em is null and p.etapa not in ('homologado','perdido','desistencia')
          and p.data_abertura >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'
          and p.data_abertura < now() + interval '30 days'
        order by p.data_abertura limit 500
      ) a), '[]'::jsonb)
  );
end; $$;

revoke execute on function public.admin_pregao_ao_vivo() from public, anon;
grant execute on function public.admin_pregao_ao_vivo() to authenticated;

COMMIT;
