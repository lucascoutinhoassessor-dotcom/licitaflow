-- Chat público do Compras.gov.br lido pela extensão do Chrome.
--
-- A página pública "Acompanhar Contratação" mostra o chat do pregoeiro sem login, mas o portal só entrega as
-- mensagens depois da verificação (hCaptcha) feita na própria página. A extensão abre a página no navegador do
-- cliente, copia as mensagens que a página baixa e o site grava em pav_eventos numa sessão 'vigia' (a mesma do
-- programa do Windows). Os avisos continuam saindo do gatilho receber_chat_conector.
--
-- 1. pav_sessoes.extensao_lida_em: última leitura feita pela extensão (diferente do sinal do programa).
-- 2. sentinela_canais passa a informar o código da compra no Compras.gov.br (tirado do link de origem do PNCP)
--    e a última leitura pela extensão, para o site oferecer a leitura no processo certo.

alter table public.pav_sessoes add column if not exists extensao_lida_em timestamptz;

create or replace function public.sentinela_canais(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare saida jsonb;
begin
 if not(public.is_member(p_org) or public.is_platform_admin()) then raise exception 'Acesso negado'; end if;
 select coalesce(jsonb_object_agg(p.id::text,jsonb_build_object('publico',(e.estado->'chat')-'mensagens','conector',s.dados,
   'compra',substring(e.estado->>'link_origem' from '[?&]compra=(\d{17})(?:&|$)'),
   'extensao_lida_em',(select max(px.extensao_lida_em) from public.pav_sessoes px where px.org_id=p_org and px.processo_id=p.id))),'{}') into saida
 from public.processos p left join licitaflow_sentinela.editais e on e.controle=p.pncp_controle
 left join lateral(select jsonb_build_object('situacao',ps.situacao,'sinal_em',ps.sinal_em,'vigia',ps.situacao='vigia',
   'ultima_mensagem',(select max(ev.quando) from public.pav_eventos ev where ev.sessao_id=ps.id and ev.org_id=p_org and ev.tipo in('mensagem','convocacao')),
   'online',ps.computador_id is not null and ((ps.situacao='acompanhando' and ps.sinal_em>now()-interval '2 minutes') or (ps.situacao='vigia' and ps.sinal_em>now()-interval '20 minutes'))) dados
  from public.pav_sessoes ps where ps.org_id=p_org and ps.processo_id=p.id order by ps.sinal_em desc limit 1) s on true
 where p.org_id=p_org and p.monitorar and p.arquivado_em is null;
 return saida;
end $$;
revoke all on function public.sentinela_canais(uuid) from public,anon;
grant execute on function public.sentinela_canais(uuid) to authenticated;
