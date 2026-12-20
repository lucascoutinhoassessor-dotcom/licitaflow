begin;

-- A ponte local guarda o segredo. Somente o servidor verifica a impressão digital.
create table public.consultora_ponte (
  id boolean primary key default true check(id),
  assinatura text not null check(assinatura ~ '^[0-9a-f]{64}$')
);
create table public.consultora_grupos (
  org_id uuid primary key references public.organizations on delete cascade,
  grupo text not null check(grupo ~ '^[0-9-]{10,60}@g\.us$'),
  ativa boolean not null default false,
  humano boolean not null default false,
  limite integer not null default 20 check(limite between 1 and 60),
  radar boolean not null default true,
  documentos boolean not null default true,
  processos boolean not null default true,
  rotina boolean not null default true
);
create table public.consultora_historico (
  org_id uuid not null references public.organizations on delete cascade,
  grupo text not null,
  evento text not null,
  pergunta text not null check(length(pergunta) between 1 and 1200),
  resposta text check(length(resposta)<=1800),
  estado text not null default 'recebida' check(estado in ('recebida','pronta','enviada','falha')),
  ia boolean not null default false,
  criado_em timestamptz not null default now(),
  primary key(org_id,grupo,evento)
);
create index consultora_recentes on public.consultora_historico(org_id,criado_em desc);
alter table public.consultora_ponte enable row level security;
alter table public.consultora_grupos enable row level security;
alter table public.consultora_historico enable row level security;
revoke all on public.consultora_ponte,public.consultora_grupos,public.consultora_historico from public,anon,authenticated,service_role;
grant select on public.consultora_ponte to service_role;
grant select,insert,update on public.consultora_grupos,public.consultora_historico to service_role;
grant select on public.consultora_grupos,public.consultora_historico to authenticated;
create policy consultora_master on public.consultora_grupos for select to authenticated using ((select public.is_platform_admin()));
create policy historico_master on public.consultora_historico for select to authenticated using ((select public.is_platform_admin()));

-- Vínculo por JID, conferido novamente para cada resposta. A migração das tabelas
-- de WhatsApp tem data posterior na sequência de instalações novas.
create function public.consultora_acesso(p_grupo text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  return (select to_jsonb(a) || jsonb_build_object(
    'instancia',w.instancia,'dono',w.numero_conectado,
    'numeros',licitaflow_whatsapp.telefones(o.id) || array_remove(array[w.telefone_master,w.numero_conectado],null))
  from public.consultora_grupos a join public.whatsapp_grupos g on g.org_id=a.org_id and g.grupo_jid=a.grupo
  join public.organizations o on o.id=a.org_id cross join public.whatsapp_config w
  where w.ativo and w.numero_conectado is not null and a.ativa and not a.humano and a.grupo=p_grupo and g.status='criado'
    and not o.suspensa and o.plano<>'cancelado' and not public.teste_encerrado(o.id));
end $$;

create function public.consultora_reservar(p_grupo text,p_evento text,p_pergunta text) returns boolean
language plpgsql security definer set search_path='' as $$
declare a public.consultora_grupos; n integer;
begin
  select * into a from public.consultora_grupos where grupo=p_grupo and ativa and not humano for update;
  if not found or public.consultora_acesso(p_grupo) is null then return false; end if;
  select count(*) into n from public.consultora_historico h where h.org_id=a.org_id
    and h.criado_em >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  if n>=a.limite then return false; end if;
  insert into public.consultora_historico(org_id,grupo,evento,pergunta) values(a.org_id,a.grupo,p_evento,p_pergunta)
    on conflict do nothing;
  return found;
end $$;

create function public.consultora_contexto(p_org uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with ativos as (
    select p.id,p.objeto,p.numero,p.etapa,p.orgao_nome,p.data_abertura,p.data_limite_proposta,p.pncp_controle,
      exists(select 1 from public.documentos d where d.org_id=p_org and d.processo_id=p.id and d.categoria='proposta') proposta_anexada
    from public.processos p where p.org_id=p_org and p.arquivado_em is null and p.etapa not in ('perdido','desistencia','concluido','homologado')
  ), radar as (
    select s.* from public.radar_sugestoes s where s.org_id=p_org and s.status='nova'
      and (s.encerramento>now() or (s.encerramento is null and s.created_at>now()-interval '30 days'))
  )
  select jsonb_build_object(
    'agora',now(),'empresa',left(o.nome,80),'tom',c.tom,'orientacao',left(concat_ws(' ',c.orientacao,e.orientacao),800),
    'rotina',licitaflow_engajamento.sinais(p_org) - 'nome' - 'empresa',
    'radar', (select jsonb_agg(x) from (
      select id,left(objeto,140) objeto,left(orgao,90) orgao,uf,pontuacao,recomendada,valor,encerramento,
        created_at < now()-interval '1 day' as sem_analise_24h
      from radar order by recomendada desc nulls last,pontuacao desc nulls last,encerramento limit 6) x),
    'sem_analise_24h',(select count(*) from radar where created_at<now()-interval '1 day'),
    'encerradas_sem_analise_7d',(select count(*) from public.radar_sugestoes where org_id=p_org and status='nova'
      and encerramento between now()-interval '7 days' and now()),
    'documentos',(select jsonb_agg(x) from (
      select left(nome,110) nome,categoria,validade from public.documentos where org_id=p_org
      and categoria in ('declaracao','certidao','qualificacao_tecnica','qualificacao_economica','habilitacao_juridica')
      order by validade nulls last limit 12) x),
    'processos',(select jsonb_agg(x) from (
      select left(objeto,100) objeto,numero,etapa,left(orgao_nome,70) orgao,data_abertura,data_limite_proposta,proposta_anexada
      from ativos order by coalesce(data_limite_proposta,data_abertura) limit 8) x),
    'prazos',(select jsonb_agg(x) from (select left(titulo,100) titulo,data_hora from public.prazos where org_id=p_org
      and not concluido and data_hora>=now()-interval '7 days' order by data_hora limit 8) x),
    'exigencias',(select jsonb_agg(x) from (
      select p.numero,left(p.objeto,70) processo,left(h->>'exigencia',150) exigencia,h->'trecho'->>'pagina' pagina
      from ativos p join public.ia_leituras_edital l on l.controle=p.pncp_controle
      cross join lateral jsonb_array_elements(case when jsonb_typeof(l.resultado->'habilitacao')='array' then l.resultado->'habilitacao' else '[]'::jsonb end) h
      where h->>'categoria' in ('declaracoes','fiscal_trabalhista') and h->'trecho'->>'conferido'='true'
      order by p.data_abertura limit 10) x),
    'movimentacoes',(select jsonb_agg(x) from (select p.numero,left(s.titulo,110) titulo,s.created_at
      from ativos p join public.sentinela_eventos s on s.controle=p.pncp_controle
      where s.created_at>now()-interval '7 days' order by s.created_at desc limit 5) x),
    'desempenho_7d',(select jsonb_build_object('criados',count(*) filter(where created_at>=now()-interval '7 days'),
      'em_etapa_perdido_atualizados',count(*) filter(where etapa='perdido' and updated_at>=now()-interval '7 days'),
      'em_etapa_homologado_atualizados',count(*) filter(where etapa='homologado' and updated_at>=now()-interval '7 days'))
      from public.processos where org_id=p_org),
    'ultimo_aviso',(select left(m.titulo||' '||m.texto,380) from public.engajamento_mensagens m
      where m.org_id=p_org and m.status='enviada' and m.enviada_em>now()-interval '2 days' order by m.enviada_em desc limit 1)
  ) from public.organizations o cross join public.engajamento_config c left join public.engajamento_clientes e on e.org_id=p_org
    where o.id=p_org and not o.suspensa and o.plano<>'cancelado' and not public.teste_encerrado(p_org)
$$;
revoke all on function public.consultora_acesso(text),public.consultora_reservar(text,text,text),public.consultora_contexto(uuid) from public,anon,authenticated;
grant execute on function public.consultora_acesso(text),public.consultora_reservar(text,text,text),public.consultora_contexto(uuid) to service_role;
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('licitaforce-consultora-retencao','30 4 * * *',
      'delete from public.consultora_historico where criado_em < now() - interval ''30 days''');
  end if;
end $$;
commit;
