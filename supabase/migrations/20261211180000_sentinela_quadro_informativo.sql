-- Quadro informativo do Compras.gov.br lido pelo vigia do programa Pregão ao Vivo: avisos, esclarecimentos e
-- impugnações de cada compra em que a empresa participa. O programa grava em pav_eventos com tipo 'aviso' e
-- dados.fonte = 'quadro' (desktop/src/vigiaQuadro.cjs).
--
-- O gatilho receber_chat_conector passa a avisar (sino, push e linha do tempo do processo) cada informativo novo
-- e cada resposta nova do órgão. A primeira leitura de uma compra vem marcada como dados.historico e só entra no
-- histórico. Diferente do chat, a data do informativo pode ser antiga (uma resposta publicada hoje a um pedido de
-- semanas atrás), então o quadro não usa a janela de 30 minutos: quem decide o que é novo é o programa.

create or replace function licitaflow_sentinela.receber_chat_conector() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.pav_sessoes; titulo text; link text; mensagem text; com_processo boolean := false; quadro boolean; nivel text;
begin
 quadro := new.tipo='aviso' and new.dados->>'fonte'='quadro';
 if quadro then
  if coalesce((new.dados->>'historico')::boolean,false) then return null; end if;
 else
  if new.tipo not in('convocacao','situacao') and not new.cita_cliente and not(new.tipo='mensagem' and lower(coalesce(new.autor,'')) in('pregoeiro','agente de contratação','agente de contratacao','sistema')) then return null; end if;
  -- Só mensagens recentes avisam: a primeira leitura de uma compra não dispara o histórico antigo.
  if new.quando<now()-interval '30 minutes' or new.quando>now()+interval '2 minutes' then return null; end if;
 end if;
 select * into s from public.pav_sessoes where id=new.sessao_id and org_id=new.org_id;
 if not found or s.situacao not in('acompanhando','vigia') then return null; end if;
 if exists(select 1 from public.organizations o where o.id=s.org_id and (o.suspensa or public.teste_encerrado(o.id))) then return null; end if;
 if s.processo_id is not null then
  -- Processo vinculado: respeita o monitoramento desligado ou o processo arquivado.
  if not exists(select 1 from public.processos p where p.id=s.processo_id and p.org_id=s.org_id and p.monitorar and p.arquivado_em is null) then return null; end if;
  com_processo := true;
 end if;
 titulo:=case
  when quadro and new.dados->>'resposta'='nova' then 'Resposta publicada no quadro informativo'
  when quadro and new.dados->>'categoria'='esclarecimento' then 'Novo esclarecimento no quadro informativo'
  when quadro and new.dados->>'categoria'='impugnacao' then 'Nova impugnação no quadro informativo'
  when quadro then 'Novo aviso no quadro informativo'
  when new.tipo='convocacao' then 'Convocação do pregoeiro' when new.cita_cliente then 'Sua empresa foi citada no chat' when new.tipo='situacao' then 'Mudança na sessão' else 'Mensagem do órgão no chat' end;
 nivel:=case when new.tipo='convocacao' or new.cita_cliente or (quadro and new.dados->>'categoria'='impugnacao') then 'alto' else 'medio' end;
 link:=case when com_processo then '/app/processos/'||s.processo_id::text else '/app/pregao-ao-vivo' end;
 mensagem:=left(case when com_processo or s.titulo is null then new.texto else s.titulo||': '||new.texto end,1000);
 if com_processo then
  insert into public.processo_eventos(org_id,processo_id,tipo,titulo,descricao,dados,origem)
  values(s.org_id,s.processo_id,'sentinela',titulo,new.texto,jsonb_build_object('tipo',case when quadro then 'quadro_informativo' else 'chat_conector' end,'evento_id',new.id,'sessao_id',s.id,'autor',new.autor,'quando',new.quando,'prazo',new.prazo,'vigia',s.situacao='vigia','nivel',nivel,'categoria',new.dados->>'categoria'),'agente');
 end if;
 insert into public.notificacoes(org_id,user_id,tipo,titulo,mensagem,link)
 select s.org_id,m.user_id,'sentinela',titulo,mensagem,link from public.memberships m left join public.push_agentes_preferencias pref on pref.user_id=m.user_id where m.org_id=s.org_id and coalesce(pref.sentinela,true);
 insert into licitaflow_sentinela.chat_push(evento_id,inscricao_id,org_id,processo_id,payload)
 select new.id,i.id,s.org_id,s.processo_id,jsonb_build_object('titulo',titulo,'texto',left(mensagem,180),'url',link,'tag','sentinela-chat-'||new.id::text)
 from public.memberships m join public.push_inscricoes i on i.user_id=m.user_id left join public.push_agentes_preferencias pref on pref.user_id=m.user_id
 where m.org_id=s.org_id and coalesce(pref.sentinela,true) on conflict do nothing;
 return null;
end $$;
