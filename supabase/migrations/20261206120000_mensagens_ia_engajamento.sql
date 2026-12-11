-- Engajamento do LicitaForce: instalação e prévia no Master, sem envio.
-- Não substitui a rotina antiga de avisos, não muda o cron nem ativa canais.
BEGIN;
alter table public.mensagens_ia_config
  add column if not exists engajamento_dia smallint not null default 0 check (engajamento_dia between 0 and 4),
  add column if not exists ia_redige boolean not null default false,
  add column if not exists instrucao text check (instrucao is null or length(instrucao) <= 1000),
  add column engajamento_somente_previa boolean not null default true check (engajamento_somente_previa);
alter table public.mensagens_ia_clientes
  add column if not exists engajamento_dia smallint check (engajamento_dia is null or engajamento_dia between 0 and 4),
  add column if not exists instrucao text check (instrucao is null or length(instrucao) <= 1000);

-- Mensagens padrão do master: {empresa} vira o nome da empresa do cliente.
create table public.mensagens_ia_padrao (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (length(trim(titulo)) between 3 and 80),
  texto text not null check (length(trim(texto)) between 3 and 500),
  link text not null default '/app' check (link ~ '^/app(/[a-z0-9/_-]*)?$'),
  ativo boolean not null default true,
  ordem smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.mensagens_ia_padrao enable row level security;
revoke all on public.mensagens_ia_padrao from public, anon, authenticated;
create policy mensagens_ia_padrao_master on public.mensagens_ia_padrao for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant select, insert, update, delete on public.mensagens_ia_padrao to authenticated;
create trigger mensagens_ia_padrao_atualizado before update on public.mensagens_ia_padrao for each row execute function public.set_updated_at();

insert into public.mensagens_ia_padrao (ordem, titulo, texto, link) values
  (1, 'Editais abertos hoje para {empresa}', 'Tem licitação nova aberta no seu ramo. Abra o LicitaForce, filtre pela sua região e separe as que valem a pena antes da concorrência.', '/app/oportunidades'),
  (2, 'Quanto o órgão já pagou?', 'Antes de montar o preço, veja no Histórico de preços quanto os órgãos pagaram pelo mesmo item. Lance com segurança, sem deixar dinheiro na mesa.', '/app/historico-precos'),
  (3, 'Cotação pronta em minutos', 'O Cotador monta a cotação dos itens do edital a partir de compras parecidas. Experimente no próximo processo de {empresa}.', '/app/agentes/cotador'),
  (4, 'Deixe a Sentinela vigiar seus processos', 'A Sentinela acompanha seus processos e avisa na hora quando sai ata, recurso, convocação ou mudança no edital. Ligue nos processos em andamento.', '/app/agentes/sentinela'),
  (5, 'Conheça quem disputa com você', 'Na Análise de empresas você vê onde seus concorrentes ganham, por quanto e para quais órgãos vendem. Use isso a seu favor.', '/app/analise-empresas'),
  (6, 'Para onde vai o dinheiro público', 'A Análise de mercado mostra quais órgãos mais compram o que {empresa} vende. Descubra clientes novos para prospectar.', '/app/analise-mercado'),
  (7, 'Edital com exigência estranha?', 'Cláusula restritiva ou exigência exagerada? O Jurídico ajuda a montar a impugnação com base em peças reais. Confira antes do prazo.', '/app/juridico/impugnacao'),
  (8, 'Seus prazos num lugar só', 'Sessões, propostas, recursos e entregas: tudo no calendário de Prazos, com lembrete antes de cada um. Confira o que vem pela frente.', '/app/prazos'),
  (9, 'Peça para a IA ler o edital', 'Os agentes de IA leem o edital por você e apontam documentos exigidos, prazos e riscos. Economize horas no próximo processo.', '/app/agentes');

-- =========================================================
-- 2. Rascunhos para a IA reescrever (só o servidor lê, pelas funções abaixo)
-- =========================================================
create table public.mensagens_ia_rascunhos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  tipo text not null check (tipo in ('novidade', 'engajamento')),
  titulo text not null,
  texto text not null,
  link text not null default '/app',
  refs text[] not null default '{}',
  contexto jsonb not null default '{}',
  reserva boolean not null default false,
  created_at timestamptz not null default now()
);
create index mensagens_ia_rascunhos_org on public.mensagens_ia_rascunhos(org_id);
create index mensagens_ia_rascunhos_data on public.mensagens_ia_rascunhos(created_at);
alter table public.mensagens_ia_rascunhos enable row level security;
revoke all on public.mensagens_ia_rascunhos from public, anon, authenticated;

-- =========================================================
-- 3. Mensagem de engajamento de um cliente
-- =========================================================
-- p_usadas: {chave: 'YYYY-MM-DD HH:00'} da última vez que cada mensagem de engajamento saiu para o cliente.
create function licitaflow_lembretes.engajamento_ia(p_org uuid, a jsonb, p_agora timestamptz, p_usadas jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  empresa text := coalesce(nullif(a->>'empresa', ''), 'sua empresa');
  c jsonb := coalesce(a->'configuracao', '{}');
  agora_local timestamp := p_agora at time zone 'America/Sao_Paulo';
  ultimo timestamptz; dias integer; semana integer; pendentes integer; p record;
begin
  select greatest(max(ua.ultimo_acesso_em), max(u.last_sign_in_at)) into ultimo
    from public.memberships m join auth.users u on u.id = m.user_id
    left join public.usuario_aparelhos ua on ua.user_id = m.user_id
    where m.org_id = p_org;
  dias := case when ultimo is null then null else (p_agora::date - ultimo::date) end;
  select count(*) filter (where s.created_at > p_agora - interval '7 days'),
         count(*) filter (where s.status = 'nova' and (s.encerramento is null or s.encerramento > p_agora))
    into semana, pendentes
    from public.radar_sugestoes s where s.org_id = p_org and s.created_at > p_agora - interval '60 days';

  for p in
    select * from (
      select v.ordem, v.chave, v.titulo, v.texto, v.link, v.janela from (values
        (1, not coalesce((c->>'tem_empresa')::boolean, false), 'eng:cfg-empresa', 'Cadastre sua empresa e deixe a IA trabalhar',
          'Com o CNPJ cadastrado, o Radar procura editais do seu ramo todos os dias e a Sentinela acompanha seus processos. Leva 1 minuto.', '/app/empresas', 3),
        (2, coalesce((c->>'tem_empresa')::boolean, false) and not coalesce((c->>'tem_radar')::boolean, false), 'eng:cfg-radar', 'Seu Radar está esperando as palavras-chave',
          format('Diga o que %s vende e o Radar passa a trazer as licitações certas todos os dias, direto no seu celular.', empresa), '/app/agentes/radar', 3),
        (3, coalesce(dias, 0) >= 3, 'eng:volta', format('Faz %s dias que você não abre o LicitaForce', dias),
          case when semana > 0 then format('Nesse tempo surgiram %s %s no Radar para %s. Dê uma olhada antes que encerrem.', semana, case when semana = 1 then 'oportunidade' else 'oportunidades' end, empresa)
            else 'Tem edital novo aberto todos os dias. Abra o LicitaForce e veja o que há para você hoje.' end, '/app/agentes/radar', 3),
        (4, pendentes >= 3, 'eng:radar-fila', format('%s oportunidades esperando sua análise', pendentes),
          format('O Radar separou %s editais para %s que ainda não foram avaliados. Leve ao Kanban os que valem a pena e descarte o resto.', pendentes, empresa), '/app/agentes/radar', 2),
        (5, coalesce((c->>'documentos')::integer, 0) = 0, 'eng:cfg-documentos', 'Guarde suas certidões no LicitaForce',
          'Com as certidões em Documentos, o LicitaForce avisa antes de cada uma vencer para você ter tempo de renovar.', '/app/documentos', 3),
        (6, coalesce((c->>'processos_ativos')::integer, 0) = 0, 'eng:cfg-processos', 'Organize suas licitações no Kanban',
          'Adicione ao Kanban os editais em que vai participar: prazos, documentos e disputas ficam num lugar só, com lembretes automáticos.', '/app/processos', 3),
        (7, not coalesce((c->>'alguem_com_push')::boolean, true), 'eng:cfg-push', 'Ative as notificações no celular',
          'Assim você sabe na hora das disputas, prazos e oportunidades novas, mesmo com o app fechado. É só tocar no sino e em Ativar.', '/app/avisos', 3)
      ) v(ordem, aplica, chave, titulo, texto, link, janela)
      where v.aplica
      union all
      -- Padrão do master: a que saiu há mais tempo para este cliente primeiro (rodízio).
      select 100 + (row_number() over (order by (p_usadas->>('eng:pad:' || m.id)) nulls first, m.ordem, m.created_at))::integer,
        'eng:pad:' || m.id, m.titulo, m.texto, m.link, 2
      from public.mensagens_ia_padrao m where m.ativo
    ) x order by x.ordem
  loop
    -- Cada mensagem descansa alguns dias antes de voltar para o mesmo cliente.
    if p_usadas ? p.chave and (p_usadas->>p.chave)::timestamp > agora_local - make_interval(days => p.janela) then continue; end if;
    return jsonb_build_object('tipo', 'engajamento',
      'titulo', left(replace(p.titulo, '{empresa}', empresa), 120), 'texto', left(replace(p.texto, '{empresa}', empresa), 1000),
      'link', p.link, 'refs', jsonb_build_array(p.chave));
  end loop;
  return null;
end $$;


revoke execute on function licitaflow_lembretes.engajamento_ia(uuid,jsonb,timestamptz,jsonb)
  from public,anon,authenticated,service_role;

-- Somente o Master pode visualizar a prévia. STABLE impede escrita no fluxo.
create or replace function public.admin_mensagens_ia_previa(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare cfg public.mensagens_ia_config; a jsonb;
begin
  perform public.exigir_admin();
  if not exists (select 1 from public.organizations where id = p_org) then
    raise exception 'Cliente não encontrado.';
  end if;
  select * into cfg from public.mensagens_ia_config where id;
  a := licitaflow_lembretes.analise_ia(p_org, now(), now() - interval '1 day', '{}');
  return jsonb_build_object('analise', a,
    'mensagem', licitaflow_lembretes.texto_ia(a, cfg, false, (now() at time zone 'America/Sao_Paulo')::date),
    'engajamento', licitaflow_lembretes.engajamento_ia(p_org, a, now(), '{}'::jsonb),
    'engajamento_somente_previa', true);
end $$;
revoke execute on function public.admin_mensagens_ia_previa(uuid) from public,anon;
grant execute on function public.admin_mensagens_ia_previa(uuid) to authenticated;

COMMIT;
