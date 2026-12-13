-- LicitaForce · Master: versão de cada app em cada cliente.
--  - LicitaForce (app Android do site): o aparelho registrado para os avisos (push_inscricoes, endereço push-app/),
--    com a versão no fim do navegador do app ("LicitaForceApp/1.0.3").
--  - LicitaForce Sentinela (celular) e Pregão ao Vivo (computador): pav_computadores, que já guarda a versão.
-- Só leitura, só para o master (exigir_admin).
BEGIN;

create or replace function public.admin_versoes_apps() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exigir_admin();
  return coalesce((
    select jsonb_agg(v order by v->>'visto_em' desc nulls last) from (
      select jsonb_build_object(
        'app', 'licitaforce',
        'org_nome', (select string_agg(distinct o.nome, ', ') from public.memberships m join public.organizations o on o.id = m.org_id where m.user_id = pi.user_id),
        'usuario', u.email,
        'aparelho', coalesce(substring(pi.aparelho from 'Android [0-9.]+; ([^;)]+?)(?: Build|\))'), 'Android'),
        'versao', substring(pi.aparelho from 'LicitaForceApp/([0-9.]+)'),
        'visto_em', pi.created_at) v
      from public.push_inscricoes pi
      left join auth.users u on u.id = pi.user_id
      where pi.endpoint like 'https://licitaforce.com.br/push-app/%'
      union all
      select jsonb_build_object(
        'app', case when pc.tipo = 'android' then 'sentinela' else 'pregao' end,
        'org_nome', o.nome, 'usuario', u.email, 'aparelho', pc.nome, 'versao', pc.versao, 'visto_em', pc.sinal_em)
      from public.pav_computadores pc
      join public.organizations o on o.id = pc.org_id
      left join auth.users u on u.id = pc.user_id
      where pc.sinal_em > now() - interval '60 days'
      limit 1000
    ) x), '[]'::jsonb);
end; $$;

revoke execute on function public.admin_versoes_apps() from public, anon;
grant execute on function public.admin_versoes_apps() to authenticated;

COMMIT;
