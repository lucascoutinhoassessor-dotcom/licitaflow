-- Vigia do chat: o programa Pregão ao Vivo lê, em rodízio, o chat do pregoeiro de TODAS as compras em que a
-- empresa participa no Compras.gov.br (lista "minhas participações" do portal), com a sessão do próprio usuário,
-- sem precisar abrir a sala de cada uma.
--
-- 1. Nova situação 'vigia' nas sessões: só leitura do chat. Não conta no limite de salas do plano
--    (antes_sessao só conta 'acompanhando') e não liga a máquina de lances.
-- 2. Mensagem do pregoeiro avisa (sino + push) mesmo quando a compra ainda não tem processo no LicitaForce:
--    o aviso leva ao Pregão ao Vivo. Com processo, continua exigindo o monitoramento ligado.
-- 3. O resumo dos canais mostra a leitura do vigia como conector online (até 20 minutos sem leitura).

alter table public.pav_sessoes drop constraint if exists pav_sessoes_situacao_check;
alter table public.pav_sessoes add constraint pav_sessoes_situacao_check check (situacao in ('acompanhando', 'vigia', 'pausada', 'encerrada'));
-- Push de compra ainda sem processo no LicitaForce.
alter table licitaflow_sentinela.chat_push alter column processo_id drop not null;

create or replace function licitaflow_sentinela.receber_chat_conector() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.pav_sessoes; titulo text; link text; mensagem text; com_processo boolean := false;
begin
 if new.tipo not in('convocacao','situacao') and not new.cita_cliente and not(new.tipo='mensagem' and lower(coalesce(new.autor,'')) in('pregoeiro','agente de contratação','agente de contratacao','sistema')) then return null; end if;
 -- Só mensagens recentes avisam: a primeira leitura de uma compra não dispara o histórico antigo.
 if new.quando<now()-interval '30 minutes' or new.quando>now()+interval '2 minutes' then return null; end if;
 select * into s from public.pav_sessoes where id=new.sessao_id and org_id=new.org_id;
 if not found or s.situacao not in('acompanhando','vigia') then return null; end if;
 if exists(select 1 from public.organizations o where o.id=s.org_id and (o.suspensa or public.teste_encerrado(o.id))) then return null; end if;
 if s.processo_id is not null then
  -- Processo vinculado: respeita o monitoramento desligado ou o processo arquivado.
  if not exists(select 1 from public.processos p where p.id=s.processo_id and p.org_id=s.org_id and p.monitorar and p.arquivado_em is null) then return null; end if;
  com_processo := true;
 end if;
 titulo:=case when new.tipo='convocacao' then 'Convocação do pregoeiro' when new.cita_cliente then 'Sua empresa foi citada no chat' when new.tipo='situacao' then 'Mudança na sessão' else 'Mensagem do órgão no chat' end;
 link:=case when com_processo then '/app/processos/'||s.processo_id::text else '/app/pregao-ao-vivo' end;
 mensagem:=left(case when com_processo or s.titulo is null then new.texto else s.titulo||': '||new.texto end,1000);
 if com_processo then
  insert into public.processo_eventos(org_id,processo_id,tipo,titulo,descricao,dados,origem)
  values(s.org_id,s.processo_id,'sentinela',titulo,new.texto,jsonb_build_object('tipo','chat_conector','evento_id',new.id,'sessao_id',s.id,'autor',new.autor,'quando',new.quando,'prazo',new.prazo,'vigia',s.situacao='vigia','nivel',case when new.tipo='convocacao' or new.cita_cliente then 'alto' else 'medio' end),'agente');
 end if;
 insert into public.notificacoes(org_id,user_id,tipo,titulo,mensagem,link)
 select s.org_id,m.user_id,'sentinela',titulo,mensagem,link from public.memberships m left join public.push_agentes_preferencias pref on pref.user_id=m.user_id where m.org_id=s.org_id and coalesce(pref.sentinela,true);
 insert into licitaflow_sentinela.chat_push(evento_id,inscricao_id,org_id,processo_id,payload)
 select new.id,i.id,s.org_id,s.processo_id,jsonb_build_object('titulo',titulo,'texto',left(mensagem,180),'url',link,'tag','sentinela-chat-'||new.id::text)
 from public.memberships m join public.push_inscricoes i on i.user_id=m.user_id left join public.push_agentes_preferencias pref on pref.user_id=m.user_id
 where m.org_id=s.org_id and coalesce(pref.sentinela,true) on conflict do nothing;
 return null;
end $$;

create or replace function public.sentinela_canais(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare saida jsonb;
begin
 if not(public.is_member(p_org) or public.is_platform_admin()) then raise exception 'Acesso negado'; end if;
 select coalesce(jsonb_object_agg(p.id::text,jsonb_build_object('publico',(e.estado->'chat')-'mensagens','conector',s.dados)),'{}') into saida
 from public.processos p left join licitaflow_sentinela.editais e on e.controle=p.pncp_controle
 left join lateral(select jsonb_build_object('situacao',ps.situacao,'sinal_em',ps.sinal_em,'vigia',ps.situacao='vigia',
   'ultima_mensagem',(select max(ev.quando) from public.pav_eventos ev where ev.sessao_id=ps.id and ev.org_id=p_org and ev.tipo in('mensagem','convocacao')),
   'online',(ps.situacao='acompanhando' and ps.sinal_em>now()-interval '2 minutes') or (ps.situacao='vigia' and ps.sinal_em>now()-interval '20 minutes')) dados
  from public.pav_sessoes ps where ps.org_id=p_org and ps.processo_id=p.id order by ps.sinal_em desc limit 1) s on true
 where p.org_id=p_org and p.monitorar and p.arquivado_em is null;
 return saida;
end $$;
revoke all on function public.sentinela_canais(uuid) from public,anon;
grant execute on function public.sentinela_canais(uuid) to authenticated;
