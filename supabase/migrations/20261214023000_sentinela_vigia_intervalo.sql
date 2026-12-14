-- Piloto: repete perda de vigia sem alterar cron nem janela 07h–21h de Brasília.
-- Começa oculto; liberar apenas para organização piloto com os leitores atualizados.
begin;
insert into public.plataforma_modulos (id, estado) values ('recurso-sentinela-avisos-3min','oculto')
on conflict (id) do nothing;
alter table public.push_agentes_preferencias add column vigia_3min boolean not null default false;
create table licitaflow_pav.vigia_leituras_confirmadas (
  aparelho_id uuid primary key references public.pav_computadores(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  confirmada_em timestamptz not null
);
create index vigia_leituras_org on licitaflow_pav.vigia_leituras_confirmadas(org_id,confirmada_em);
create table licitaflow_pav.vigia_interrupcoes (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  desde timestamptz not null,
  ultimo_aviso_em timestamptz,
  motivo text not null check (motivo in ('desligado','sem_login','sem_leitura'))
);
alter table licitaflow_pav.vigia_leituras_confirmadas enable row level security;
alter table licitaflow_pav.vigia_interrupcoes enable row level security;
revoke all on licitaflow_pav.vigia_leituras_confirmadas,licitaflow_pav.vigia_interrupcoes from public,anon,authenticated;

-- Chamada do leitor após uma resposta válida do chat (inclusive vazio), não pelo heartbeat.
-- Guarda apenas o carimbo do servidor, não conteúdo, senha ou sessão do portal.
create function public.pav_confirmar_leitura_chat(p_org uuid,p_aparelho uuid,p_compra text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.can_write(p_org) then raise exception 'Acesso negado'; end if;
  if not public.modulo_liberado(p_org,'recurso-sentinela-avisos-3min') then return false; end if;
  if not exists (select 1 from public.pav_computadores c join public.organizations o on o.id=c.org_id
    where c.id=p_aparelho and c.org_id=p_org and c.user_id=auth.uid() and not o.suspensa
      and not public.teste_encerrado(o.id) and c.sinal_em > statement_timestamp()-interval '3 minutes')
    or not exists (select 1 from public.pav_sessoes s where s.org_id=p_org and s.portal='comprasgov'
      and s.chave=p_compra and s.situacao in ('vigia','acompanhando')) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('lf-vigia-leitura:' || p_org::text,0));
  insert into licitaflow_pav.vigia_leituras_confirmadas (aparelho_id,org_id,confirmada_em)
  values (p_aparelho,p_org,statement_timestamp())
  on conflict(aparelho_id) do update set confirmada_em=greatest(vigia_leituras_confirmadas.confirmada_em,excluded.confirmada_em);
  return true;
end $$;
revoke all on function public.pav_confirmar_leitura_chat(uuid,uuid,text) from public,anon;
grant execute on function public.pav_confirmar_leitura_chat(uuid,uuid,text) to authenticated;

-- Descarta só lembretes novos que ainda não foram reservados por um envio. Histórico do sino permanece.
create function licitaflow_pav.cancelar_push_interrupcao(p_org uuid) returns void
language sql security definer set search_path='' as $$
  delete from licitaflow_sentinela.chat_push f where f.org_id=p_org and f.enviado_em is null
    and f.aviso like 'vigia:interrupcao:%' and coalesce(f.reservado_ate,'epoch')<statement_timestamp()
$$;
revoke all on function licitaflow_pav.cancelar_push_interrupcao(uuid) from public,anon,authenticated;

-- A audiência nunca é a organização inteira. Alvo ativo, vínculo e opt-in próprio são obrigatórios.
create function licitaflow_pav.vigia_destinatarios(p_org uuid) returns table(user_id uuid)
language sql stable security definer set search_path='' as $$
  with sessoes_ativas as (
    select s.processo_id, s.computador_id
    from public.pav_sessoes s
    where s.org_id=p_org and s.portal='comprasgov' and s.situacao in ('vigia','acompanhando')
      and greatest(s.created_at,coalesce(s.ultimo_evento_em,s.created_at))>now()-interval '45 days'
      and (s.processo_id is null or exists (
        select 1 from public.processos p where p.id=s.processo_id and p.org_id=s.org_id
          and p.monitorar and p.arquivado_em is null and p.etapa not in ('homologado','concluido','perdido','desistencia')
          and (p.data_abertura is null or p.data_abertura<=now()+interval '30 minutes')
      ))
  ), foco as (
    select c.user_id from sessoes_ativas s join public.pav_computadores c on c.id=s.computador_id and c.org_id=p_org
    union
    select p.responsavel_id
    from public.processos p
    where p.org_id=p_org and p.monitorar and p.arquivado_em is null
      and p.etapa not in ('homologado','concluido','perdido','desistencia') and
      (exists(select 1 from sessoes_ativas s where s.processo_id=p.id) or (
        p.data_abertura between now()-interval '45 days' and now()+interval '30 minutes' and
        exists(select 1 from licitaflow_sentinela.editais e where e.controle=p.pncp_controle
          and e.estado->>'link_origem' ~ '[?&]compra=\d{17}(&|$)')
      ))
  )
  select f.user_id from foco f
  join public.memberships m on m.org_id=p_org and m.user_id=f.user_id
  join public.push_agentes_preferencias pref on pref.user_id=f.user_id
  where pref.vigia_3min and pref.sentinela
$$;
revoke all on function licitaflow_pav.vigia_destinatarios(uuid) from public,anon,authenticated;

create function licitaflow_pav.avisar_interrupcao(p_org uuid,p_titulo text,p_texto text,p_chave text) returns boolean
language sql security definer set search_path='' as $$
  with destinatarios as materialized (select d.user_id from licitaflow_pav.vigia_destinatarios(p_org) d),
  sino as (
    insert into public.notificacoes(org_id,user_id,tipo,titulo,mensagem,link)
    select p_org,d.user_id,'sentinela',p_titulo,p_texto,'/app/agentes/sentinela' from destinatarios d
    returning id
  ), push as (
    insert into licitaflow_sentinela.chat_push(aviso,inscricao_id,org_id,payload)
    select p_chave,i.id,p_org,jsonb_build_object('titulo',p_titulo,'texto',left(p_texto,180),
      'url','/app/agentes/sentinela','tag','sentinela-vigia-'||p_org::text)
    from destinatarios d join public.push_inscricoes i on i.user_id=d.user_id on conflict do nothing
  ) select exists(select 1 from sino)
$$;
revoke all on function licitaflow_pav.avisar_interrupcao(uuid,text,text,text) from public,anon,authenticated;

-- -1 = cron original pode cuidar das transições normais. 0/1 = só esta regra trata a interrupção.
create function licitaflow_pav.conferir_interrupcao(p_org uuid,r jsonb,p_hora integer,p_agora timestamptz) returns integer
language plpgsql security definer set search_path='' as $$
declare perda licitaflow_pav.vigia_interrupcoes; mot text; saudavel boolean; titulo text; texto text;
begin
  if not coalesce((r->>'precisa')::boolean,false)
    or not exists(select 1 from licitaflow_pav.vigia_destinatarios(p_org)) then
    delete from licitaflow_pav.vigia_interrupcoes where org_id=p_org;
    if found then perform licitaflow_pav.cancelar_push_interrupcao(p_org); end if;
    return -1;
  end if;
  -- Um leitor apto é suficiente para início. Não exige leitura a cada 3min quando o intervalo legítimo é maior.
  select exists (select 1 from public.pav_computadores c where c.org_id=p_org
    and c.sinal_em > p_agora-interval '3 minutes' and coalesce(c.estado->'portais_logados','[]'::jsonb) ? 'comprasgov'
    and coalesce(c.estado->>'leitura_portal','') not in ('sem_leitura','sem_login')) into saudavel;
  if not saudavel then
    if exists(select 1 from public.pav_computadores c where c.org_id=p_org and c.sinal_em > p_agora-interval '3 minutes'
      and c.estado->>'leitura_portal'='sem_leitura') then mot := 'sem_leitura';
    else mot := coalesce(r->>'motivo','sem_leitura'); end if;
  end if;
  select * into perda from licitaflow_pav.vigia_interrupcoes where org_id=p_org;
  if not found then
    if saudavel then return -1; end if;
    insert into licitaflow_pav.vigia_interrupcoes(org_id,desde,motivo) values(p_org,p_agora,mot);
    return 0;
  end if;
  -- Uma resposta anterior à pane ou um novo heartbeat não encerram a sequência.
  if saudavel and exists(select 1 from licitaflow_pav.vigia_leituras_confirmadas l
    join public.pav_computadores c on c.id=l.aparelho_id and c.org_id=l.org_id
    where l.org_id=p_org and l.confirmada_em>perda.desde and l.confirmada_em<=p_agora
      and c.sinal_em>p_agora-interval '3 minutes' and coalesce(c.estado->'portais_logados','[]'::jsonb) ? 'comprasgov'
      and coalesce(c.estado->>'leitura_portal','') not in ('sem_leitura','sem_login')) then
    delete from licitaflow_pav.vigia_interrupcoes where org_id=p_org;
    perform licitaflow_pav.cancelar_push_interrupcao(p_org);
    return -1;
  end if;
  mot:=coalesce(mot,'sem_leitura');
  if perda.motivo<>mot then update licitaflow_pav.vigia_interrupcoes set motivo=mot where org_id=p_org; end if;
  if p_hora<7 or p_hora>=21 or p_agora-greatest(perda.desde,coalesce(perda.ultimo_aviso_em,perda.desde))<interval '3 minutes' then return 0; end if;
  if mot='sem_login' then
    titulo:='Vigia fora do Compras.gov.br';
    texto:='Há um aparelho conectado, mas sem login confirmado no Compras.gov.br. Entre no portal e confira se a última leitura avançou.';
  elsif mot='sem_leitura' then
    titulo:='Sentinela sem leitura confirmada';
    texto:='Ainda não foi confirmada uma nova leitura do chat pelo Vigia. Consulte o chat no Compras.gov.br enquanto o acompanhamento não voltar.';
  else
    titulo:='Sentinela sem vigia no Compras.gov.br';
    texto:='Nenhum aparelho está enviando sinal recente do Vigia. Abra o LicitaForce Sentinela ou o Vigia no computador e confira o portal.';
  end if;
  perform licitaflow_pav.cancelar_push_interrupcao(p_org);
  if not licitaflow_pav.avisar_interrupcao(p_org,titulo,texto,'vigia:interrupcao:'||gen_random_uuid()::text) then return 0; end if;
  update licitaflow_pav.vigia_interrupcoes set ultimo_aviso_em=p_agora where org_id=p_org;
  return 1;
end $$;
revoke all on function licitaflow_pav.conferir_interrupcao(uuid,jsonb,integer,timestamptz) from public,anon,authenticated;
create or replace function licitaflow_pav.vigia_resumo(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  eleito jsonb; dispositivos jsonb; algum_vivo boolean; precisa boolean; situacao text; motivo text;
begin
  with d as (
    select c.id, c.nome, c.tipo, c.versao, c.sinal_em,
           c.sinal_em > now() - interval '3 minutes' as vivo,
           (coalesce(c.estado -> 'portais_logados', '[]'::jsonb) ? 'comprasgov')
            and (not public.modulo_liberado(p_org,'recurso-sentinela-avisos-3min')
              or coalesce(c.estado->>'leitura_portal','') not in ('sem_leitura','sem_login')) as logado
    from public.pav_computadores c
    where c.org_id = p_org and c.sinal_em > now() - interval '30 days'
  )
  select
    (select jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'sinal_em', x.sinal_em)
       from d x where x.vivo and x.logado
       order by (x.tipo = 'computador') desc, x.sinal_em desc limit 1),
    coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'tipo', x.tipo, 'versao', x.versao,
                'sinal_em', x.sinal_em, 'vivo', x.vivo, 'logado', x.vivo and x.logado)
              order by x.vivo desc, (x.tipo = 'computador') desc, x.sinal_em desc) from d x), '[]'::jsonb),
    exists (select 1 from d x where x.vivo)
  into eleito, dispositivos, algum_vivo;

  if eleito is not null then
    situacao := case when eleito ->> 'tipo' = 'computador' then 'computador' else 'celular' end;
  else
    situacao := 'nenhum';
    motivo := case when algum_vivo then 'sem_login' else 'desligado' end;
  end if;

  -- Há o que vigiar: pregão do Compras.gov.br acompanhado (processo monitorado com a compra conhecida e sessão
  -- recente ou futura próxima, ou sessão do vigia/sala com atividade recente).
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
    'eleito', eleito, 'dispositivos', dispositivos, 'conferido_em', now());
end $$;
revoke all on function licitaflow_pav.vigia_resumo(uuid) from public, anon, authenticated;


create or replace function licitaflow_pav.conferir_vigias(p_hora integer default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  o record; r jsonb; atual licitaflow_pav.vigia_estado; sit text; mot text; nome text; avisos integer := 0;
  hora integer := coalesce(p_hora, extract(hour from now() at time zone 'America/Sao_Paulo')::integer);
  titulo text; texto text; novo boolean; resultado integer;
begin
  for o in
    select g.id from public.organizations g
    where not g.suspensa and not public.teste_encerrado(g.id)
      and exists (select 1 from public.pav_computadores c where c.org_id = g.id and c.sinal_em > now() - interval '30 days')
  loop
    if not pg_try_advisory_xact_lock(hashtextextended('lf-vigia-leitura:' || o.id::text, 0)) then continue; end if;
    r := licitaflow_pav.vigia_resumo(o.id);
    novo := public.modulo_liberado(o.id, 'recurso-sentinela-avisos-3min');
    if novo then
      resultado := licitaflow_pav.conferir_interrupcao(o.id, r, hora, statement_timestamp());
      if resultado >= 0 then
        avisos := avisos + resultado;
        continue;
      end if;
    else
      delete from licitaflow_pav.vigia_interrupcoes where org_id = o.id;
      if found then perform licitaflow_pav.cancelar_push_interrupcao(o.id); end if;
    end if;
    if not (r ->> 'precisa')::boolean then
      delete from licitaflow_pav.vigia_estado where org_id = o.id;
      continue;
    end if;
    sit := r ->> 'situacao'; mot := r ->> 'motivo'; nome := r -> 'eleito' ->> 'nome';

    select * into atual from licitaflow_pav.vigia_estado where org_id = o.id;
    if not found then
      -- Primeira vez: o que já está vigiando fica como ponto de partida, sem aviso; "ninguém" avisa depois.
      insert into licitaflow_pav.vigia_estado (org_id, situacao, motivo, avisado, avisado_motivo)
      values (o.id, sit, mot, case when sit = 'nenhum' then null else sit end, null);
      continue;
    end if;
    if atual.situacao <> sit or atual.motivo is distinct from mot then
      update licitaflow_pav.vigia_estado set situacao = sit, motivo = mot, desde = now() where org_id = o.id;
      continue;
    end if;
    if atual.avisado is not distinct from sit and atual.avisado_motivo is not distinct from mot then continue; end if;
    if now() - atual.desde < interval '5 minutes' then continue; end if;

    if sit = 'computador' and atual.avisado is null then
      update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot where org_id = o.id;
      continue;
    end if;
    if sit = 'nenhum' and (novo or hora < 7 or hora >= 21) then continue; end if;

    if sit = 'nenhum' and mot = 'sem_login' then
      titulo := 'Vigia fora do Compras.gov.br';
      texto := 'Seu computador ou celular está ligado, mas sem login no Compras.gov.br. Entre no portal pelo Pregão ao Vivo ou pelo app LicitaForce para o Sentinela voltar a ler o chat dos seus pregões.';
    elsif sit = 'nenhum' then
      titulo := 'Sentinela sem vigia no Compras.gov.br';
      texto := 'Nenhum computador ou celular está lendo o chat dos seus pregões agora. Abra o Pregão ao Vivo no computador ou o app LicitaForce no celular Android.';
    elsif sit = 'celular' then
      titulo := 'O celular assumiu o vigia';
      texto := 'O computador não está lendo o Compras.gov.br. O celular ' || coalesce(nome, '') || ' continua acompanhando o chat dos seus pregões.';
    else
      titulo := 'Vigia de volta no computador';
      texto := 'O computador ' || coalesce(nome, '') || ' voltou a ler o Compras.gov.br. O Sentinela segue avisando aqui.';
    end if;
    perform licitaflow_pav.avisar_vigia(o.id, titulo, texto, 'vigia:' || sit || ':' || gen_random_uuid()::text);
    update licitaflow_pav.vigia_estado set avisado = sit, avisado_motivo = mot, avisado_em = now() where org_id = o.id;
    avisos := avisos + 1;
  end loop;
  return avisos;
end $$;
revoke all on function licitaflow_pav.conferir_vigias(integer) from public, anon, authenticated;

-- No despacho, revalida opt-in/escopo e expiração somente para o lembrete novo.
create or replace function public.sentinela_chat_retirar(p_token text) returns jsonb language plpgsql security definer set search_path='' as $$
declare resultado jsonb;
begin
 if p_token is null or p_token<>(select token from licitaflow_sentinela.config where id) then raise exception 'Token inválido'; end if;
 with fila as (select f.id from licitaflow_sentinela.chat_push f join public.push_inscricoes i on i.id=f.inscricao_id join public.organizations o on o.id=f.org_id
  join public.memberships m on m.org_id=f.org_id and m.user_id=i.user_id left join public.push_agentes_preferencias pref on pref.user_id=i.user_id
  where f.enviado_em is null and f.proxima_em<=now() and coalesce(f.reservado_ate,'epoch')<now() and f.tentativas<8 and f.created_at>now()-interval '1 day'
   and not o.suspensa and not public.teste_encerrado(o.id) and coalesce(pref.sentinela,true)
   and case when f.aviso like 'vigia:interrupcao:%' then
     f.created_at>now()-interval '3 minutes'
     and extract(hour from now() at time zone 'America/Sao_Paulo') between 7 and 20
     and public.modulo_liberado(f.org_id,'recurso-sentinela-avisos-3min')
     and exists(select 1 from licitaflow_pav.vigia_destinatarios(f.org_id) a where a.user_id=i.user_id)
   else true end
  order by f.created_at limit 50 for update of f skip locked
 ), reservadas as (update licitaflow_sentinela.chat_push f set reserva=gen_random_uuid(),reservado_ate=now()+interval '5 minutes',tentativas=tentativas+1 from fila where f.id=fila.id returning f.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'reserva',f.reserva,'payload',f.payload,'endpoint',i.endpoint,'p256dh',i.p256dh,'auth',i.auth)),'[]') into resultado from reservadas f join public.push_inscricoes i on i.id=f.inscricao_id;
 return resultado;
end $$;

commit;
