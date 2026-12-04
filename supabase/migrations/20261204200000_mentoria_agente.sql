begin;
-- Agente da mentoria: um assistente em cada grupo que cobra cada empresa mentorada, sozinho, pelo sino, pelo
-- celular (push), pelo WhatsApp e pelo e-mail. Regras no banco (sem IA): oportunidades do mentor paradas, metas do
-- grupo, prazos e disputas, documentos vencendo, processos parados, inatividade e parabéns pelas vitórias.
-- Quando o master liga "IA redige" (e há chave da IA na Vercel), a mensagem pronta vai como rascunho para a IA
-- reescrever; se a IA não responder em 30 minutos, sai o texto pronto mesmo.

-- =========================================================
-- 1. Configuração do agente por grupo e metas
-- =========================================================
create table public.mentoria_agente (
  grupo_id uuid primary key references public.mentoria_grupos(id) on delete cascade,
  ativo boolean not null default true,
  nome text not null default 'Assistente do grupo' check (length(trim(nome)) between 2 and 40),
  hora integer not null default 9 check (hora between 7 and 20),
  cobrar_oportunidades boolean not null default true,
  cobrar_metas boolean not null default true,
  cobrar_prazos boolean not null default true,
  cobrar_inatividade boolean not null default true,
  parabenizar boolean not null default true,
  dias_inatividade integer not null default 5 check (dias_inatividade between 2 and 30),
  canal_whatsapp boolean not null default true,
  canal_email boolean not null default true,
  ia_redigir boolean not null default false,
  updated_at timestamptz not null default now()
);
create trigger mentoria_agente_atualizado before update on public.mentoria_agente for each row execute function public.set_updated_at();
-- Todo grupo nasce com o agente ligado.
insert into public.mentoria_agente(grupo_id) select id from public.mentoria_grupos on conflict do nothing;
create function public.mentoria_agente_padrao() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mentoria_agente(grupo_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger mentoria_grupos_agente after insert on public.mentoria_grupos for each row execute function public.mentoria_agente_padrao();

create table public.mentoria_metas (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.mentoria_grupos(id) on delete cascade,
  titulo text not null check (length(trim(titulo)) between 3 and 120),
  indicador text not null check (indicador in ('processos', 'propostas', 'aproveitadas', 'vitorias')),
  alvo integer not null check (alvo between 1 and 1000),
  periodo text not null check (periodo in ('semana', 'mes')),
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);
create index mentoria_metas_grupo on public.mentoria_metas(grupo_id) where ativo;

-- Tudo o que o agente mandou (o mentor vê no painel) e a base para não repetir a mesma cobrança.
create table public.mentoria_agente_mensagens (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.mentoria_grupos(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  itens jsonb not null default '[]',
  titulo text not null,
  texto text not null,
  link text not null default '/app/mentoria',
  status text not null default 'rascunho' check (status in ('rascunho', 'enviada')),
  redigida_por_ia boolean not null default false,
  notificacao_id uuid references public.notificacoes(id) on delete set null,
  created_at timestamptz not null default now(),
  enviada_em timestamptz
);
create index mentoria_agente_mensagens_grupo on public.mentoria_agente_mensagens(grupo_id, created_at desc);
create index mentoria_agente_mensagens_org on public.mentoria_agente_mensagens(org_id, created_at desc);
create index mentoria_agente_mensagens_rascunho on public.mentoria_agente_mensagens(created_at) where status = 'rascunho';

-- Uma linha por cobrança dentro da mensagem: chave (tipo) + ref (o que foi cobrado).
create table public.mentoria_agente_cobrancas (
  mensagem_id uuid not null references public.mentoria_agente_mensagens(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  chave text not null,
  ref text not null,
  created_at timestamptz not null default now(),
  primary key (mensagem_id, chave, ref)
);
create index mentoria_agente_cobrancas_busca on public.mentoria_agente_cobrancas(org_id, chave, ref, created_at desc);

alter table public.mentoria_agente enable row level security;
alter table public.mentoria_metas enable row level security;
alter table public.mentoria_agente_mensagens enable row level security;
alter table public.mentoria_agente_cobrancas enable row level security;
revoke all on public.mentoria_agente, public.mentoria_metas, public.mentoria_agente_mensagens, public.mentoria_agente_cobrancas from public, anon, authenticated;
grant select on public.mentoria_agente, public.mentoria_metas, public.mentoria_agente_mensagens to authenticated;
create policy mentoria_agente_ver on public.mentoria_agente for select to authenticated using (public.mentoria_pode_gerir(grupo_id) or public.mentoria_participa(grupo_id));
create policy mentoria_metas_ver on public.mentoria_metas for select to authenticated using (public.mentoria_pode_gerir(grupo_id) or (ativo and public.mentoria_participa(grupo_id)));
create policy mentoria_agente_mensagens_ver on public.mentoria_agente_mensagens for select to authenticated
  using (public.mentoria_pode_gerir(grupo_id) or (status = 'enviada' and public.is_member(org_id)));

-- A fila de entrega aceita a origem do agente.
alter table public.notificacoes_envios drop constraint if exists notificacoes_envios_origem_check;
alter table public.notificacoes_envios add constraint notificacoes_envios_origem_check check (origem in ('lembrete', 'aviso', 'ia', 'mentoria'));

-- =========================================================
-- 2. Funções do mentor
-- =========================================================
create function public.mentoria_agente_salvar(p_grupo uuid, p_cfg jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  insert into public.mentoria_agente(grupo_id) values (p_grupo) on conflict do nothing;
  update public.mentoria_agente a set
    ativo = coalesce((p_cfg->>'ativo')::boolean, a.ativo),
    nome = coalesce(nullif(trim(p_cfg->>'nome'), ''), a.nome),
    hora = coalesce((p_cfg->>'hora')::integer, a.hora),
    cobrar_oportunidades = coalesce((p_cfg->>'cobrar_oportunidades')::boolean, a.cobrar_oportunidades),
    cobrar_metas = coalesce((p_cfg->>'cobrar_metas')::boolean, a.cobrar_metas),
    cobrar_prazos = coalesce((p_cfg->>'cobrar_prazos')::boolean, a.cobrar_prazos),
    cobrar_inatividade = coalesce((p_cfg->>'cobrar_inatividade')::boolean, a.cobrar_inatividade),
    parabenizar = coalesce((p_cfg->>'parabenizar')::boolean, a.parabenizar),
    dias_inatividade = coalesce((p_cfg->>'dias_inatividade')::integer, a.dias_inatividade),
    canal_whatsapp = coalesce((p_cfg->>'canal_whatsapp')::boolean, a.canal_whatsapp),
    canal_email = coalesce((p_cfg->>'canal_email')::boolean, a.canal_email),
    ia_redigir = coalesce((p_cfg->>'ia_redigir')::boolean, a.ia_redigir)
  where a.grupo_id = p_grupo;
end $$;

-- Cria a meta e avisa o grupo (aviso do tipo "meta" no sino e no celular).
create function public.mentoria_meta_salvar(p_grupo uuid, p_titulo text, p_indicador text, p_alvo integer, p_periodo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid; rotulo text;
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  insert into public.mentoria_metas(grupo_id, titulo, indicador, alvo, periodo) values (p_grupo, trim(p_titulo), p_indicador, p_alvo, p_periodo) returning id into v;
  rotulo := case p_indicador when 'processos' then 'processos novos' when 'propostas' then 'propostas enviadas'
    when 'aproveitadas' then 'oportunidades do mentor nos processos' else 'vitórias' end;
  if exists (select 1 from public.mentoria_grupos where id = p_grupo and ativo) then
    perform public.mentoria_enviar(p_grupo, 'meta', 'Nova meta: ' || trim(p_titulo),
      'Meta ' || case p_periodo when 'semana' then 'da semana' else 'do mês' end || ': ' || p_alvo || ' ' || rotulo
      || '. O assistente do grupo vai acompanhar o seu andamento.', '/app/mentoria');
  end if;
  return v;
end $$;

create function public.mentoria_meta_encerrar(p_meta uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  select grupo_id into g from public.mentoria_metas where id = p_meta;
  if g is null or not public.mentoria_pode_gerir(g) then raise exception 'Meta não encontrada'; end if;
  update public.mentoria_metas set ativo = false where id = p_meta;
end $$;

-- =========================================================
-- 3. Regras do agente
-- =========================================================
create function licitaflow_mentoria.inicio_periodo(p_periodo text, p_agora timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc(case p_periodo when 'semana' then 'week' else 'month' end, p_agora at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'
$$;

create function licitaflow_mentoria.progresso(p_org uuid, p_grupo uuid, p_indicador text, p_desde timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select (case p_indicador
    when 'processos' then (select count(*) from public.processos p where p.org_id = p_org and p.created_at >= p_desde)
    when 'propostas' then (select count(*) from public.processos p where p.org_id = p_org and p.updated_at >= p_desde
      and p.etapa in ('proposta', 'disputa', 'habilitacao', 'recurso', 'homologado', 'concluido', 'perdido'))
    when 'aproveitadas' then (select count(distinct p.pncp_controle) from public.processos p
      join public.mentoria_avisos a on a.pncp_controle = p.pncp_controle and a.grupo_id = p_grupo
      where p.org_id = p_org and p.created_at >= p_desde)
    else (select count(*) from public.processos p where p.org_id = p_org and p.updated_at >= p_desde and p.etapa in ('homologado', 'concluido'))
  end)::integer
$$;

-- Já cobrou esta chave/ref desta empresa no intervalo?
create function licitaflow_mentoria.cobrado(p_org uuid, p_chave text, p_ref text, p_intervalo interval, p_agora timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.mentoria_agente_cobrancas c where c.org_id = p_org and c.chave = p_chave and c.ref = p_ref
    and c.created_at > p_agora - p_intervalo + interval '30 minutes')
$$;

-- Cobranças devidas de uma empresa num grupo. p_diario = rodada do horário do grupo (tudo); senão só as urgentes.
create function licitaflow_mentoria.cobrancas(p_grupo uuid, p_org uuid, p_entrou timestamptz, p_cfg public.mentoria_agente, p_diario boolean, p_agora timestamptz)
returns table(ordem integer, chave text, ref text, titulo text, frase text, link text)
language plpgsql stable security definer set search_path = '' as $$
declare hoje date := (p_agora at time zone 'America/Sao_Paulo')::date; dow integer := extract(isodow from p_agora at time zone 'America/Sao_Paulo');
  dia integer := extract(day from p_agora at time zone 'America/Sao_Paulo'); empresa text;
begin
  select o.nome into empresa from public.organizations o where o.id = p_org;

  if p_cfg.cobrar_prazos then
    -- Urgentes (toda hora): disputa nas próximas 24 h e prazo de proposta em 48 h sem a proposta encaminhada.
    return query select 1, 'disputa_proxima'::text, p.id::text, 'Disputa em menos de 24 horas'::text,
        'Disputa de "' || left(p.objeto, 80) || '" em ' || to_char(p.data_abertura at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
        || '. Confira a proposta, os documentos e esteja na sala no horário.', '/app/processos/' || p.id
      from public.processos p where p.org_id = p_org and p.data_abertura > p_agora and p.data_abertura <= p_agora + interval '24 hours'
        and p.etapa not in ('homologado', 'concluido', 'perdido', 'desistencia')
        and not licitaflow_mentoria.cobrado(p_org, 'disputa_proxima', p.id::text, interval '30 days', p_agora);
    return query select 2, 'proposta_prazo'::text, p.id::text, 'Prazo da proposta acabando'::text,
        'A proposta de "' || left(p.objeto, 80) || '" vai até ' || to_char(p.data_limite_proposta at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
        || ' e o processo ainda está em ' || case p.etapa when 'captacao' then 'captação' else 'análise' end || '. Bora fechar e enviar?', '/app/processos/' || p.id
      from public.processos p where p.org_id = p_org and p.data_limite_proposta > p_agora and p.data_limite_proposta <= p_agora + interval '48 hours'
        and p.etapa in ('captacao', 'analise')
        and not licitaflow_mentoria.cobrado(p_org, 'proposta_prazo', p.id::text, interval '30 days', p_agora);
  end if;
  if not p_diario then return; end if;

  if p_cfg.cobrar_oportunidades then
    -- Oportunidade do mentor há mais de 1 dia, propostas ainda abertas, e a empresa não colocou nos processos.
    return query select 3, 'oportunidade_parada'::text, a.id::text, 'Oportunidade do mentor esperando você'::text,
        'Você ainda não colocou nos processos "' || left(a.titulo, 90) || '"'
        || coalesce('. As propostas vão até ' || to_char((a.dados->>'abertura')::timestamp, 'DD/MM "às" HH24:MI'), '')
        || '. Vale abrir o edital e decidir hoje.', coalesce(nullif(a.link, ''), '/app/mentoria#' || a.id)
      from public.mentoria_avisos a join public.mentoria_entregas e on e.aviso_id = a.id and e.org_id = p_org
      where a.grupo_id = p_grupo and a.tipo = 'oportunidade' and a.pncp_controle is not null
        and a.created_at < p_agora - interval '1 day' and a.created_at > p_agora - interval '30 days'
        and (a.dados->>'abertura' is null or ((a.dados->>'abertura')::timestamp at time zone 'America/Sao_Paulo') > p_agora + interval '12 hours')
        and not exists (select 1 from public.processos p where p.org_id = p_org and p.pncp_controle = a.pncp_controle)
        and not licitaflow_mentoria.cobrado(p_org, 'oportunidade_parada', a.id::text, interval '2 days', p_agora)
        -- Sem data de abertura: cobra uma vez só.
        and not (a.dados->>'abertura' is null and licitaflow_mentoria.cobrado(p_org, 'oportunidade_parada', a.id::text, interval '365 days', p_agora));
  end if;

  if p_cfg.cobrar_prazos then
    return query select 4, 'documento_vencendo'::text, d.id::text, 'Documento vencendo'::text,
        d.nome || ' vence em ' || to_char(d.validade, 'DD/MM') || '. Renove antes da próxima disputa para não ser inabilitado.', '/app/documentos'
      from public.documentos d where d.org_id = p_org and d.validade between hoje and hoje + 7
        and not licitaflow_mentoria.cobrado(p_org, 'documento_vencendo', d.id::text, interval '7 days', p_agora);
    return query select 5, 'processo_parado'::text, p.id::text, 'Processo parado'::text,
        '"' || left(p.objeto, 80) || '" está em ' || case p.etapa when 'captacao' then 'captação' when 'analise' then 'análise' else 'proposta' end
        || ' há ' || (hoje - (p.updated_at at time zone 'America/Sao_Paulo')::date) || ' dias. Avance ou marque como desistência.', '/app/processos/' || p.id
      from public.processos p where p.org_id = p_org and p.etapa in ('captacao', 'analise', 'proposta')
        and p.updated_at < p_agora - interval '7 days' and p.created_at >= p_entrou - interval '60 days'
        and (p.data_abertura is null or p.data_abertura > p_agora)
        and not licitaflow_mentoria.cobrado(p_org, 'processo_parado', p.id::text, interval '7 days', p_agora);
  end if;

  if p_cfg.cobrar_metas then
    -- Meta da semana: lembra na quarta e na sexta; do mês: dias 10, 20 e 27. Batida: parabéns uma vez por período.
    return query select 6, k.chave, k.ref,
        case when k.batida then 'Meta batida!' else 'Meta ' || case m.periodo when 'semana' then 'da semana' else 'do mês' end end,
        case when k.batida then 'Você bateu a meta "' || m.titulo || '": ' || x.feito || ' de ' || m.alvo || '. Excelente trabalho!'
          else 'Meta "' || m.titulo || '": ' || x.feito || ' de ' || m.alvo || '. Faltam ' || (m.alvo - x.feito)
            || case m.periodo when 'semana' then ' até domingo.' else ' até o fim do mês.' end end,
        '/app/mentoria'
      from public.mentoria_metas m
      cross join lateral (select licitaflow_mentoria.inicio_periodo(m.periodo, p_agora) as inicio) i
      cross join lateral (select licitaflow_mentoria.progresso(p_org, p_grupo, m.indicador, greatest(i.inicio, p_entrou)) as feito) x
      cross join lateral (select x.feito >= m.alvo as batida,
          case when x.feito >= m.alvo then 'meta_batida' else 'meta_pendente' end as chave,
          m.id::text || ':' || to_char(i.inicio at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') || case when x.feito >= m.alvo then '' else ':' || hoje::text end as ref) k
      where m.grupo_id = p_grupo and m.ativo
        and not licitaflow_mentoria.cobrado(p_org, k.chave, k.ref, interval '40 days', p_agora)
        and ((k.batida and p_cfg.parabenizar)
          or (not k.batida and ((m.periodo = 'semana' and dow in (3, 5)) or (m.periodo = 'mes' and dia in (10, 20, 27)))));
  end if;

  if p_cfg.parabenizar then
    return query select 7, 'vitoria'::text, p.id::text, 'Parabéns pela vitória!'::text,
        'Vitória em "' || left(p.objeto, 90) || '". O grupo inteiro comemora. Agora é cuidar do contrato e das entregas.', '/app/processos/' || p.id
      from public.processos p where p.org_id = p_org and p.etapa in ('homologado', 'concluido')
        and p.updated_at > p_agora - interval '3 days' and p.created_at >= p_entrou
        and not licitaflow_mentoria.cobrado(p_org, 'vitoria', p.id::text, interval '365 days', p_agora);
  end if;

  if p_cfg.cobrar_inatividade then
    return query select 8, 'inatividade'::text, 'acesso'::text, 'Sentimos a sua falta'::text,
        'Faz ' || coalesce((hoje - (u.ultimo at time zone 'America/Sao_Paulo')::date)::text || ' dias', 'muito tempo') || ' que ninguém da ' || empresa
        || ' entra no LicitaForce' || case when n.nao_lidos > 0 then '. Há ' || n.nao_lidos || ' aviso(s) do mentor esperando.' else '.' end
        || ' Separe 10 minutos hoje para olhar as oportunidades.', '/app/mentoria'
      from (select max(ua.ultimo_acesso_em) as ultimo from public.memberships mb join public.usuario_aparelhos ua on ua.user_id = mb.user_id where mb.org_id = p_org) u
      cross join lateral (select count(*) as nao_lidos from public.mentoria_entregas e join public.mentoria_avisos a on a.id = e.aviso_id and a.grupo_id = p_grupo
        join public.notificacoes nt on nt.id = e.notificacao_id
        where e.org_id = p_org and nt.lida_em is null and not exists (select 1 from public.notificacao_leituras l where l.notificacao_id = nt.id)) n
      where coalesce(u.ultimo, p_entrou) < p_agora - make_interval(days => p_cfg.dias_inatividade)
        and not licitaflow_mentoria.cobrado(p_org, 'inatividade', 'acesso', interval '3 days', p_agora);
  end if;
end $$;

-- =========================================================
-- 4. Montagem, publicação e agendador
-- =========================================================
-- Publica uma mensagem do agente: sino da empresa + fila de entrega (push de cada pessoa e WhatsApp/e-mail do grupo).
create function licitaflow_mentoria.publicar(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.mentoria_agente_mensagens; c public.mentoria_agente; nota uuid; v_reserva text;
begin
  select * into m from public.mentoria_agente_mensagens where id = p_id and status = 'rascunho' for update;
  if not found then return; end if;
  select * into c from public.mentoria_agente where grupo_id = m.grupo_id;
  insert into public.notificacoes(org_id, user_id, tipo, titulo, mensagem, link) values (m.org_id, null, 'mentoria', left(m.titulo, 120), left(m.texto, 1000), m.link)
    returning id into nota;
  update public.mentoria_agente_mensagens set status = 'enviada', enviada_em = now(), notificacao_id = nota where id = p_id;
  v_reserva := case when c.canal_whatsapp and c.canal_email then 'email_whatsapp' when c.canal_whatsapp then 'whatsapp' when c.canal_email then 'email' end;
  insert into public.notificacoes_envios(user_id, org_id, origem, chaves, refs, titulo, texto, link, canal)
  select mb.user_id, m.org_id, 'mentoria', array['mentoria'], array[m.id::text], left(m.titulo, 120), left(m.texto, 1000), m.link, x.canal
  from public.memberships mb
  left join public.push_agentes_preferencias pr on pr.user_id = mb.user_id
  cross join lateral (
    select 'push'::text as canal where exists (select 1 from public.push_inscricoes s where s.user_id = mb.user_id)
    union all select v_reserva where v_reserva is not null and coalesce(pr.canal_reserva, true)
  ) x
  where mb.org_id = m.org_id and mb.papel <> 'leitor';
end $$;

-- Rodada do agente: toda hora monta as urgentes; no horário de cada grupo, a rodada completa.
create function licitaflow_mentoria.preparar(p_agora timestamptz default now(), p_forcar_diario boolean default false) returns integer
language plpgsql security definer set search_path = '' as $$
declare g record; mb record; h integer := extract(hour from p_agora at time zone 'America/Sao_Paulo'); itens jsonb; n integer := 0; v uuid; total integer;
begin
  if h < 7 or h > 20 then return 0; end if;
  for g in select gr.id, a as cfg from public.mentoria_grupos gr join public.mentoria_agente a on a.grupo_id = gr.id where gr.ativo and a.ativo loop
    for mb in select m.org_id, m.entrou_em from public.mentoria_membros m join public.organizations o on o.id = m.org_id
        where m.grupo_id = g.id and not o.suspensa and o.plano <> 'cancelado' loop
      select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem), '[]'), count(*) into itens, total
        from licitaflow_mentoria.cobrancas(g.id, mb.org_id, mb.entrou_em, g.cfg, p_forcar_diario or h = (g.cfg).hora, p_agora) c;
      if total = 0 then continue; end if;
      -- No máximo 4 cobranças por mensagem (as mais urgentes); as demais ficam para a próxima rodada.
      select coalesce(jsonb_agg(x order by (x->>'ordem')::integer), '[]') into itens from (select x from jsonb_array_elements(itens) x limit 4) t;
      total := jsonb_array_length(itens);
      insert into public.mentoria_agente_mensagens(grupo_id, org_id, itens, titulo, texto, link, created_at)
      values (g.id, mb.org_id, itens,
        case when total = 1 then itens->0->>'titulo' else (g.cfg).nome || ': ' || total || ' pontos para hoje' end,
        case when total = 1 then itens->0->>'frase' else (select string_agg('• ' || (x->>'frase'), E'\n') from jsonb_array_elements(itens) x) end,
        itens->0->>'link', p_agora)
      returning id into v;
      insert into public.mentoria_agente_cobrancas(mensagem_id, org_id, chave, ref, created_at)
        select v, mb.org_id, x->>'chave', x->>'ref', p_agora from jsonb_array_elements(itens) x on conflict do nothing;
      -- Sem IA: publica já. Com IA: fica como rascunho para a Vercel reescrever (ou sai sozinha em 30 min).
      if not (g.cfg).ia_redigir then perform licitaflow_mentoria.publicar(v); end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

create table licitaflow_mentoria.config (
  id boolean primary key default true check (id),
  preparado_hora timestamptz
);
insert into licitaflow_mentoria.config default values;
alter table licitaflow_mentoria.config enable row level security;

create function licitaflow_mentoria.disparar() returns void
language plpgsql security definer set search_path = '' as $$
declare c licitaflow_mentoria.config; hora timestamptz := date_trunc('hour', now()); r record; l licitaflow_lembretes.config;
begin
  select * into c from licitaflow_mentoria.config where id for update;
  if c.preparado_hora is distinct from hora then
    perform licitaflow_mentoria.preparar();
    update licitaflow_mentoria.config set preparado_hora = hora where id;
  end if;
  -- A IA não respondeu em 30 minutos: sai o texto pronto.
  for r in select id from public.mentoria_agente_mensagens where status = 'rascunho' and created_at < now() - interval '30 minutes' limit 200 loop
    perform licitaflow_mentoria.publicar(r.id);
  end loop;
  select * into l from licitaflow_lembretes.config where id;
  if to_regnamespace('net') is not null and l.token is not null and exists (select 1 from public.mentoria_agente_mensagens where status = 'rascunho') then
    perform net.http_post(url := l.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-coleta', l.token),
      body := '{"acao":"mentoria-agente"}'::jsonb, timeout_milliseconds := 60000);
  end if;
end $$;

-- Vercel (token do agendador): rascunhos para a IA reescrever e a publicação de cada um.
create function public.mentoria_agente_rascunhos(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'empresa', o.nome, 'agente', a.nome, 'titulo', m.titulo, 'texto', m.texto, 'itens', m.itens))
    from (select * from public.mentoria_agente_mensagens where status = 'rascunho' order by created_at limit 30) m
    join public.organizations o on o.id = m.org_id join public.mentoria_agente a on a.grupo_id = m.grupo_id), '[]');
end $$;
create function public.mentoria_agente_publicar(p_token text, p_id uuid, p_titulo text default null, p_texto text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lembretes_autorizar(p_token);
  if nullif(trim(p_titulo), '') is not null and nullif(trim(p_texto), '') is not null then
    update public.mentoria_agente_mensagens set titulo = left(trim(p_titulo), 120), texto = left(trim(p_texto), 1000), redigida_por_ia = true
      where id = p_id and status = 'rascunho';
  end if;
  perform licitaflow_mentoria.publicar(p_id);
end $$;

revoke all on function licitaflow_mentoria.inicio_periodo(text, timestamptz), licitaflow_mentoria.progresso(uuid, uuid, text, timestamptz),
  licitaflow_mentoria.cobrado(uuid, text, text, interval, timestamptz),
  licitaflow_mentoria.cobrancas(uuid, uuid, timestamptz, public.mentoria_agente, boolean, timestamptz),
  licitaflow_mentoria.publicar(uuid), licitaflow_mentoria.preparar(timestamptz, boolean), licitaflow_mentoria.disparar() from public, anon, authenticated;
revoke all on function public.mentoria_agente_rascunhos(text), public.mentoria_agente_publicar(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.mentoria_agente_rascunhos(text), public.mentoria_agente_publicar(text, uuid, text, text) to service_role;
revoke all on function public.mentoria_agente_salvar(uuid, jsonb), public.mentoria_meta_salvar(uuid, text, text, integer, text), public.mentoria_meta_encerrar(uuid) from public, anon;
grant execute on function public.mentoria_agente_salvar(uuid, jsonb), public.mentoria_meta_salvar(uuid, text, text, integer, text), public.mentoria_meta_encerrar(uuid) to authenticated;
revoke all on function public.mentoria_agente_padrao() from public, anon, authenticated;

-- =========================================================
-- 5. Painéis: o mentor vê a configuração, as metas e o que o agente mandou; o mentorado, as metas e o andamento
-- =========================================================
create function public.mentoria_agente_painel(p_grupo uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mentoria_pode_gerir(p_grupo) then raise exception 'Grupo não encontrado'; end if;
  return jsonb_build_object(
    'config', (select to_jsonb(a) from public.mentoria_agente a where a.grupo_id = p_grupo),
    'metas', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'titulo', m.titulo, 'indicador', m.indicador, 'alvo', m.alvo, 'periodo', m.periodo,
        'criada_em', m.created_at, 'empresas', (select coalesce(jsonb_agg(jsonb_build_object('org_id', mb.org_id, 'nome', o.nome,
          'feito', licitaflow_mentoria.progresso(mb.org_id, p_grupo, m.indicador, greatest(licitaflow_mentoria.inicio_periodo(m.periodo, now()), mb.entrou_em))) order by o.nome), '[]')
          from public.mentoria_membros mb join public.organizations o on o.id = mb.org_id where mb.grupo_id = p_grupo)) order by m.created_at desc)
      from public.mentoria_metas m where m.grupo_id = p_grupo and m.ativo), '[]'),
    'mensagens', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'empresa', o.nome, 'titulo', x.titulo, 'texto', x.texto, 'status', x.status,
        'ia', x.redigida_por_ia, 'criada_em', x.created_at, 'itens', x.itens,
        'lida', exists (select 1 from public.notificacoes n where n.id = x.notificacao_id and (n.lida_em is not null or exists (select 1 from public.notificacao_leituras l where l.notificacao_id = n.id)))) order by x.created_at desc)
      from (select * from public.mentoria_agente_mensagens where grupo_id = p_grupo order by created_at desc limit 100) x join public.organizations o on o.id = x.org_id), '[]')
  );
end $$;

create function public.mentoria_minhas_metas(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_member(p_org) then raise exception 'Organização não autorizada'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'grupo_id', m.grupo_id, 'titulo', m.titulo, 'indicador', m.indicador, 'alvo', m.alvo, 'periodo', m.periodo,
      'feito', licitaflow_mentoria.progresso(p_org, m.grupo_id, m.indicador, greatest(licitaflow_mentoria.inicio_periodo(m.periodo, now()), mb.entrou_em))) order by m.created_at desc)
    from public.mentoria_metas m join public.mentoria_membros mb on mb.grupo_id = m.grupo_id and mb.org_id = p_org
    join public.mentoria_grupos g on g.id = m.grupo_id and g.ativo
    where m.ativo), '[]');
end $$;
revoke all on function public.mentoria_agente_painel(uuid), public.mentoria_minhas_metas(uuid) from public, anon;
grant execute on function public.mentoria_agente_painel(uuid), public.mentoria_minhas_metas(uuid) to authenticated;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-mentoria-agente';
    perform cron.schedule('licitaflow-mentoria-agente', '17 * * * *',
      $c$set statement_timeout = '60s'; set lock_timeout = '5s'; select licitaflow_mentoria.disparar() from (select pg_try_advisory_xact_lock(73481061) livre) t where t.livre$c$);
  end if;
end $$;
commit;
