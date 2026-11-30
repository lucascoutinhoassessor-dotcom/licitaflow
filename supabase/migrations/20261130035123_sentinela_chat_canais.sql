begin;
alter table public.sentinela_eventos drop constraint sentinela_eventos_tipo_check;
alter table public.sentinela_eventos add constraint sentinela_eventos_tipo_check check(tipo in('situacao','encerramento','abertura','documento_novo','documento_retirado','resultado','valor','retirado','resultado_item','historico','chat'));
-- Mensagens privadas do conector permanecem isoladas por organização, fora das fotos públicas de editais.
create table licitaflow_sentinela.chat_push (
 id uuid primary key default gen_random_uuid(), evento_id uuid not null references public.pav_eventos(id) on delete cascade,
 inscricao_id uuid not null references public.push_inscricoes(id) on delete cascade, org_id uuid not null references public.organizations(id) on delete cascade,
 processo_id uuid not null references public.processos(id) on delete cascade, payload jsonb not null,
 created_at timestamptz not null default now(), proxima_em timestamptz not null default now(), tentativas integer not null default 0,
 reserva uuid, reservado_ate timestamptz, enviado_em timestamptz, unique(evento_id,inscricao_id)
);
alter table licitaflow_sentinela.chat_push enable row level security;
create index sentinela_chat_push_proxima on licitaflow_sentinela.chat_push(proxima_em) where enviado_em is null;
create index sentinela_chat_push_inscricao on licitaflow_sentinela.chat_push(inscricao_id);
create index sentinela_chat_push_org on licitaflow_sentinela.chat_push(org_id);
create index sentinela_chat_push_processo on licitaflow_sentinela.chat_push(processo_id);
create function licitaflow_sentinela.receber_chat_conector() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.pav_sessoes; titulo text; link text; mensagem text;
begin
 if new.tipo not in('convocacao','situacao') and not new.cita_cliente and not(new.tipo='mensagem' and lower(coalesce(new.autor,'')) in('pregoeiro','agente de contratação','agente de contratacao','sistema')) then return null; end if;
 if new.quando<now()-interval '30 minutes' or new.quando>now()+interval '2 minutes' then return null; end if;
 select * into s from public.pav_sessoes where id=new.sessao_id and org_id=new.org_id;
 if s.processo_id is null or not exists(select 1 from public.processos p join public.organizations o on o.id=p.org_id where p.id=s.processo_id and p.org_id=s.org_id and p.monitorar and p.arquivado_em is null and not o.suspensa and not public.teste_encerrado(o.id)) then return null; end if;
 titulo:=case when new.tipo='convocacao' then 'Convocação do pregoeiro' when new.cita_cliente then 'Sua empresa foi citada no chat' when new.tipo='situacao' then 'Mudança na sessão' else 'Mensagem do órgão no chat' end;
 link:='/app/processos/'||s.processo_id::text;
 mensagem:=left(new.texto,1000);
 insert into public.processo_eventos(org_id,processo_id,tipo,titulo,descricao,dados,origem)
 values(s.org_id,s.processo_id,'sentinela',titulo,new.texto,jsonb_build_object('tipo','chat_conector','evento_id',new.id,'sessao_id',s.id,'autor',new.autor,'quando',new.quando,'prazo',new.prazo,'nivel',case when new.tipo='convocacao' or new.cita_cliente then 'alto' else 'medio' end),'agente');
 insert into public.notificacoes(org_id,user_id,tipo,titulo,mensagem,link)
 select s.org_id,m.user_id,'sentinela',titulo,mensagem,link from public.memberships m left join public.push_agentes_preferencias pref on pref.user_id=m.user_id where m.org_id=s.org_id and coalesce(pref.sentinela,true);
 insert into licitaflow_sentinela.chat_push(evento_id,inscricao_id,org_id,processo_id,payload)
 select new.id,i.id,s.org_id,s.processo_id,jsonb_build_object('titulo',titulo,'texto',left(mensagem,180),'url',link,'tag','sentinela-chat-'||new.id::text)
 from public.memberships m join public.push_inscricoes i on i.user_id=m.user_id left join public.push_agentes_preferencias pref on pref.user_id=m.user_id
 where m.org_id=s.org_id and coalesce(pref.sentinela,true) on conflict do nothing;
 return null;
end $$;
create trigger pav_eventos_sentinela_chat after insert on public.pav_eventos for each row execute function licitaflow_sentinela.receber_chat_conector();
create function public.sentinela_chat_retirar(p_token text) returns jsonb language plpgsql security definer set search_path='' as $$
declare resultado jsonb;
begin
 if p_token is null or p_token<>(select token from licitaflow_sentinela.config where id) then raise exception 'Token inválido'; end if;
 with fila as (select f.id from licitaflow_sentinela.chat_push f join public.push_inscricoes i on i.id=f.inscricao_id join public.organizations o on o.id=f.org_id
  join public.memberships m on m.org_id=f.org_id and m.user_id=i.user_id left join public.push_agentes_preferencias pref on pref.user_id=i.user_id
  where f.enviado_em is null and f.proxima_em<=now() and coalesce(f.reservado_ate,'epoch')<now() and f.tentativas<8 and f.created_at>now()-interval '1 day'
   and not o.suspensa and not public.teste_encerrado(o.id) and coalesce(pref.sentinela,true)
  order by f.created_at limit 50 for update of f skip locked
 ), reservadas as (update licitaflow_sentinela.chat_push f set reserva=gen_random_uuid(),reservado_ate=now()+interval '5 minutes',tentativas=tentativas+1 from fila where f.id=fila.id returning f.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'reserva',f.reserva,'payload',f.payload,'endpoint',i.endpoint,'p256dh',i.p256dh,'auth',i.auth)),'[]') into resultado from reservadas f join public.push_inscricoes i on i.id=f.inscricao_id;
 return resultado;
end $$;
create function public.sentinela_chat_concluir(p_token text,p_id uuid,p_reserva uuid,p_status integer) returns void language plpgsql security definer set search_path='' as $$
declare inscricao uuid;
begin
 if p_token is null or p_token<>(select token from licitaflow_sentinela.config where id) then raise exception 'Token inválido'; end if;
 update licitaflow_sentinela.chat_push set enviado_em=case when p_status between 200 and 299 or p_status in(404,410) then now() else null end,
  proxima_em=now()+interval '1 minute'*least(60,power(2,tentativas)::integer),reserva=null,reservado_ate=null
 where id=p_id and reserva=p_reserva returning inscricao_id into inscricao;
 if p_status in(404,410) and inscricao is not null then delete from public.push_inscricoes where id=inscricao; end if;
 delete from licitaflow_sentinela.chat_push where created_at<now()-interval '7 days';
end $$;
revoke all on function public.sentinela_chat_retirar(text),public.sentinela_chat_concluir(text,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sentinela_chat_retirar(text),public.sentinela_chat_concluir(text,uuid,uuid,integer) to service_role;
-- O resumo continua verificando o vínculo antes de anexar informações privadas do conector.
create function public.sentinela_canais(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare saida jsonb;
begin
 if not(public.is_member(p_org) or public.is_platform_admin()) then raise exception 'Acesso negado'; end if;
 select coalesce(jsonb_object_agg(p.id::text,jsonb_build_object('publico',(e.estado->'chat')-'mensagens','conector',s.dados)),'{}') into saida
 from public.processos p left join licitaflow_sentinela.editais e on e.controle=p.pncp_controle
 left join lateral(select jsonb_build_object('situacao',ps.situacao,'sinal_em',ps.sinal_em,'ultima_mensagem',(select max(ev.quando) from public.pav_eventos ev where ev.sessao_id=ps.id and ev.org_id=p_org and ev.tipo in('mensagem','convocacao')),'online',ps.situacao='acompanhando' and ps.sinal_em>now()-interval '2 minutes') dados
  from public.pav_sessoes ps where ps.org_id=p_org and ps.processo_id=p.id order by ps.sinal_em desc limit 1) s on true
 where p.org_id=p_org and p.monitorar and p.arquivado_em is null;
 return saida;
end $$;
revoke all on function public.sentinela_canais(uuid) from public,anon;
grant execute on function public.sentinela_canais(uuid) to authenticated;
create or replace function licitaflow_sentinela.disparar() returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_sentinela.config;
begin
 select * into c from licitaflow_sentinela.config where id;
 if not c.ativo or to_regnamespace('net') is null then return false; end if;
 if not licitaflow_sentinela.ha_trabalho() and not exists(select 1 from licitaflow_sentinela.chat_push where enviado_em is null and proxima_em<=now() and tentativas<8 and created_at>now()-interval '1 day' and coalesce(reservado_ate,'epoch')<now()) then return false; end if;
 perform net.http_get(url:=c.url,headers:=jsonb_build_object('x-coleta',c.token),timeout_milliseconds:=120000);
 return true;
end $$;
revoke all on all functions in schema licitaflow_sentinela from public,anon,authenticated;
do $$begin
 if to_regnamespace('cron') is not null then
  perform cron.unschedule(jobid) from cron.job where jobname='licitaflow-sentinela';
  perform cron.schedule('licitaflow-sentinela','* * * * *','select licitaflow_sentinela.disparar()');
 end if;
end $$;
commit;
