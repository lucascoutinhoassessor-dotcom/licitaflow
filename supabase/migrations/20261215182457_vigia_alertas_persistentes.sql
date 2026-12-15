-- Falhas persistentes do vigia: aviso inicial após 5 min, lembrete 15 min depois,
-- demais lembretes a cada hora. Mantém horário 7–21h, monitoramento e preferências.
-- Sinal de vida ou presença de token nunca são prova de que o portal foi lido.
begin;

alter table licitaflow_pav.vigia_estado drop constraint vigia_estado_motivo_check;
alter table licitaflow_pav.vigia_estado add constraint vigia_estado_motivo_check
  check (motivo in ('desligado', 'sem_sinal', 'sem_login', 'sem_leitura'));
alter table licitaflow_pav.vigia_estado
  add column ciclo uuid not null default gen_random_uuid(),
  add column aviso_seq integer not null default 0,
  add column incidente_em timestamptz,
  add column lembretes integer not null default 0 check (lembretes >= 0);

-- Clientes antigos podem não enviar o campo; JSON inválido de um aparelho não
-- pode interromper a conferência das demais organizações.
create or replace function licitaflow_pav.carimbo_leitura(p_estado jsonb) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare valor text := p_estado ->> 'ultima_leitura_confirmada_em';
begin
  if valor is null or valor !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$' then return null; end if;
  return valor::timestamptz;
exception when data_exception then return null;
end $$;
revoke all on function licitaflow_pav.carimbo_leitura(jsonb) from public, anon, authenticated;

create or replace function licitaflow_pav.vigia_resumo(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  eleito jsonb; dispositivos jsonb; algum_vivo boolean; falha_leitura boolean;
  precisa boolean; situacao text; motivo text; ultima_leitura timestamptz; incidente timestamptz;
begin
  with d as (
    select c.id, c.nome, c.tipo, c.versao, c.sinal_em,
           c.sinal_em > now() - interval '3 minutes' as vivo,
           (coalesce(c.estado -> 'portais_logados', '[]'::jsonb) ? 'comprasgov')
             and coalesce(c.estado ->> 'leitura_portal', '') not in ('sem_login', 'sem_leitura') as logado,
           c.estado ->> 'leitura_portal' as leitura_portal,
           licitaflow_pav.carimbo_leitura(c.estado) as lida_em
    from public.pav_computadores c
    where c.org_id = p_org and c.sinal_em > now() - interval '30 days'
  )
  select
    (select jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'sinal_em', x.sinal_em,
                'ultima_leitura_confirmada_em', x.lida_em)
       from d x where x.vivo and x.logado
       order by (x.tipo = 'computador') desc, x.sinal_em desc limit 1),
    coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'versao', x.versao,
                'sinal_em', x.sinal_em, 'vivo', x.vivo, 'logado', x.vivo and x.logado,
                'leitura_portal', x.leitura_portal, 'ultima_leitura_confirmada_em', x.lida_em)
              order by x.vivo desc, (x.tipo = 'computador') desc, x.sinal_em desc) from d x), '[]'::jsonb),
    exists (select 1 from d x where x.vivo),
    exists (select 1 from d x where x.vivo and x.leitura_portal = 'sem_leitura'),
    (select max(x.lida_em) from d x where x.vivo and x.logado and x.leitura_portal is distinct from 'sem_leitura'
       and x.lida_em <= now())
  into eleito, dispositivos, algum_vivo, falha_leitura, ultima_leitura;

  if eleito is not null then
    situacao := case when eleito ->> 'tipo' = 'computador' then 'computador' else 'celular' end;
  else
    situacao := 'nenhum';
    motivo := case when not algum_vivo then 'sem_sinal' when falha_leitura then 'sem_leitura' else 'sem_login' end;
  end if;
  select v.incidente_em into incidente from licitaflow_pav.vigia_estado v where v.org_id = p_org;
  if motivo is null and incidente is not null and not coalesce(ultima_leitura > incidente and ultima_leitura > now() - interval '20 minutes', false) then
    motivo := 'sem_leitura';
  end if;

  precisa := exists (
      select 1 from public.processos p join licitaflow_sentinela.editais e on e.controle = p.pncp_controle
      where p.org_id = p_org and p.monitorar and p.arquivado_em is null
        and e.estado ->> 'link_origem' ~ '[?&]compra=\d{17}(&|$)'
        and (p.data_abertura is null or p.data_abertura between now() - interval '45 days' and now() + interval '2 days'))
    or exists (
      select 1 from public.pav_sessoes s
      where s.org_id = p_org and s.portal = 'comprasgov' and s.situacao in ('vigia', 'acompanhando')
        and greatest(s.created_at, coalesce(s.ultimo_evento_em, s.created_at)) > now() - interval '45 days');

  return jsonb_build_object('situacao', situacao, 'motivo', motivo, 'precisa', precisa,
    'eleito', eleito, 'dispositivos', dispositivos, 'ultima_leitura_confirmada_em', ultima_leitura, 'conferido_em', now());
end $$;
revoke all on function licitaflow_pav.vigia_resumo(uuid) from public, anon, authenticated;

-- Um aviso antigo ainda na fila não deve chegar depois da retomada. A preferência
-- Sentinela e a inscrição continuam obrigatórias; avisos já entregues ficam no sino.
create or replace function licitaflow_pav.avisar_vigia(p_org uuid, p_titulo text, p_texto text, p_chave text)
returns void language plpgsql security definer set search_path = '' as $$
declare link text := '/app/agentes/sentinela';
begin
  delete from licitaflow_sentinela.chat_push
  where org_id = p_org and aviso like 'vigia:%' and enviado_em is null
    and coalesce(reservado_ate, 'epoch') < now();
  insert into public.notificacoes (org_id, user_id, tipo, titulo, mensagem, link)
  select p_org, m.user_id, 'sentinela', p_titulo, p_texto, link
  from public.memberships m left join public.push_agentes_preferencias pref on pref.user_id = m.user_id
  where m.org_id = p_org and coalesce(pref.sentinela, true);
  insert into licitaflow_sentinela.chat_push (aviso, inscricao_id, org_id, payload)
  select p_chave, i.id, p_org,
         jsonb_build_object('titulo', p_titulo, 'texto', left(p_texto, 180), 'url', link, 'tag', 'sentinela-vigia-' || p_org::text)
  from public.memberships m join public.push_inscricoes i on i.user_id = m.user_id
  left join public.push_agentes_preferencias pref on pref.user_id = m.user_id
  where m.org_id = p_org and coalesce(pref.sentinela, true)
  on conflict do nothing;
end $$;
revoke all on function licitaflow_pav.avisar_vigia(uuid, text, text, text) from public, anon, authenticated;

create or replace function licitaflow_pav.conferir_vigias(p_hora integer default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  o record; r jsonb; atual licitaflow_pav.vigia_estado; sit text; mot text; nome text; avisos integer := 0;
  hora integer := coalesce(p_hora, extract(hour from now() at time zone 'America/Sao_Paulo')::integer);
  titulo text; texto text; lembrete boolean; lida_em timestamptz; recuperou boolean;
begin
  -- O cron e uma conferência manual concorrentes não duplicam o sino nem a fila.
  if not pg_try_advisory_xact_lock(hashtext('licitaflow_pav.conferir_vigias')) then return 0; end if;
  for o in
    select g.id from public.organizations g
    where not g.suspensa and not public.teste_encerrado(g.id)
      and exists (select 1 from public.pav_computadores c where c.org_id = g.id and c.sinal_em > now() - interval '30 days')
  loop
    r := licitaflow_pav.vigia_resumo(o.id);
    if not (r ->> 'precisa')::boolean then
      delete from licitaflow_pav.vigia_estado where org_id = o.id;
      continue;
    end if;
    sit := r ->> 'situacao'; mot := r ->> 'motivo'; nome := r -> 'eleito' ->> 'nome';
    select * into atual from licitaflow_pav.vigia_estado where org_id = o.id;
    if not found then
      insert into licitaflow_pav.vigia_estado (org_id, situacao, motivo, avisado, avisado_motivo, incidente_em)
      values (o.id, sit, mot, case when mot is null then sit end, null, case when mot is not null then now() end);
      continue;
    end if;

    lida_em := licitaflow_pav.carimbo_leitura(r);
    recuperou := coalesce(atual.incidente_em is not null and lida_em > atual.incidente_em and lida_em > now() - interval '20 minutes', false);
    -- 20 min valida SOMENTE a prova de retomada de um incidente. Não é prazo de
    -- falha normal: há pregões cuja cadência legítima de leitura é de 60 min.
    if mot is null and atual.incidente_em is not null and not recuperou then mot := 'sem_leitura'; end if;
    if mot is not null and atual.incidente_em is null then
      update licitaflow_pav.vigia_estado set incidente_em = now(), lembretes = 0 where org_id = o.id;
      atual.incidente_em := now(); atual.lembretes := 0;
    end if;
    if atual.situacao <> sit or atual.motivo is distinct from mot then
      update licitaflow_pav.vigia_estado set situacao = sit, motivo = mot, desde = now() where org_id = o.id;
      continue;
    end if;
    if now() - atual.desde < interval '5 minutes' then continue; end if;

    lembrete := atual.avisado is not distinct from sit and atual.avisado_motivo is not distinct from mot;
    if lembrete then
      if mot is null then
        -- Queda breve que não chegou a avisar: encerra silenciosamente após prova.
        if recuperou then update licitaflow_pav.vigia_estado set incidente_em = null, lembretes = 0 where org_id = o.id; end if;
        continue;
      end if;
      if atual.avisado_em is null then continue; end if;
      if now() - atual.avisado_em < (case when atual.lembretes = 0 then interval '15 minutes' else interval '1 hour' end) then continue; end if;
    end if;
    if mot is not null and (hora < 7 or hora >= 21) then continue; end if;

    if mot = 'sem_login' then
      titulo := 'Vigia fora do Compras.gov.br';
      texto := 'Há aparelho ligado, mas sem login confirmado no Compras.gov.br. Abra o Pregão ao Vivo ou o Sentinela no Android, entre no portal e aguarde uma leitura confirmada.';
    elsif mot = 'sem_leitura' then
      titulo := 'Vigia sem leitura confirmada';
      texto := 'O LicitaForce ainda não confirmou a leitura do portal. Abra o Pregão ao Vivo ou o Sentinela, confira o login e os pregões monitorados. Sinal de aparelho conectado não confirma leitura.';
    elsif mot is not null then
      titulo := 'Sentinela sem sinal do vigia';
      texto := 'Nenhum aparelho enviou sinal recente. Abra o Pregão ao Vivo ou o Sentinela no Android, confira a conexão e mantenha o vigia ligado. Se parou ao bloquear a tela, confira a execução em segundo plano.';
    elsif recuperou then
      titulo := 'Vigia retomado: leitura confirmada';
      texto := 'O LicitaForce recebeu uma nova leitura do Compras.gov.br após a interrupção. Os lembretes desta pendência foram encerrados.';
    elsif sit = 'celular' then
      titulo := 'Celular conectado ao vigia';
      texto := 'O celular ' || coalesce(nome, '') || ' está conectado ao Compras.gov.br e selecionado para o vigia. Confira a última leitura confirmada no Sentinela.';
    else
      titulo := 'Computador conectado ao vigia';
      texto := 'O computador ' || coalesce(nome, '') || ' está conectado ao Compras.gov.br e selecionado para o vigia. Confira a última leitura confirmada no Sentinela.';
    end if;
    if lembrete then titulo := 'Pendência continua: ' || titulo; end if;
    perform licitaflow_pav.avisar_vigia(o.id, titulo, texto, 'vigia:' || atual.ciclo::text || ':' || (atual.aviso_seq + 1)::text);
    update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot, avisado_em = now(),
      aviso_seq = aviso_seq + 1, lembretes = case when lembrete then lembretes + 1 else lembretes end,
      incidente_em = case when mot is null and recuperou then null else incidente_em end
    where org_id = o.id;
    avisos := avisos + 1;
  end loop;
  return avisos;
end $$;
revoke all on function licitaflow_pav.conferir_vigias(integer) from public, anon, authenticated;

commit;
