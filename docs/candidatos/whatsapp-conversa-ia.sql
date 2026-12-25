-- Depois de aplicar (ou reaplicar) este arquivo, rode supabase/migrations/20261225140000_modalidade_whatsapp.sql.
-- CANDIDATO. Não colocar em supabase/migrations: depende de piloto-whatsapp-individual.sql e whatsapp-dados-empresa.sql.
-- Memória da conversa, ações confirmadas e registro da última mensagem do assistente do WhatsApp.
-- Pode ser aplicado mais de uma vez. Não libera nada: valem as mesmas liberações por assunto do Master.
begin;

-- Uma conversa por canal e pessoa. Some após 7 dias sem uso, ao revogar o canal ou ao desligar um assunto.
create table if not exists licitaflow_central.whatsapp_conversas (
 conector_id uuid not null references licitaflow_central.conectores(id) on delete cascade,
 ator text not null,
 dados jsonb not null check(jsonb_typeof(dados)='object' and octet_length(dados::text)<=60000),
 atualizado timestamptz not null default now(),
 primary key(conector_id,ator)
);
alter table licitaflow_central.whatsapp_conversas enable row level security;
revoke all on licitaflow_central.whatsapp_conversas from public,anon,authenticated,service_role;

create or replace function licitaflow_central.apagar_whatsapp_conversa() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='conectores' then delete from licitaflow_central.whatsapp_conversas where conector_id=new.id;
 else delete from licitaflow_central.whatsapp_conversas x using licitaflow_central.conectores c
  where c.id=x.conector_id and c.org_id=new.org and c.empresa_id=new.empresa; end if;
 return null;
end $$;
revoke all on function licitaflow_central.apagar_whatsapp_conversa() from public,anon,authenticated,service_role;
drop trigger if exists whatsapp_conversa_canal on licitaflow_central.conectores;
create trigger whatsapp_conversa_canal after update of revogado_em on licitaflow_central.conectores
 for each row when (new.revogado_em is not null) execute function licitaflow_central.apagar_whatsapp_conversa();
drop trigger if exists whatsapp_conversa_assunto on licitaflow_central.whatsapp_dados_permitidos;
create trigger whatsapp_conversa_assunto after update of autorizado on licitaflow_central.whatsapp_dados_permitidos
 for each row when (old.autorizado and not new.autorizado) execute function licitaflow_central.apagar_whatsapp_conversa();

-- Autorização individual por trás da pergunta em andamento. Nunca usa empresa ou pessoa vindas da mensagem.
create or replace function licitaflow_central.whatsapp_grant(p_token text,p_interacao uuid)
returns licitaflow_central.piloto_whatsapp_individual language sql stable security definer set search_path='' as $$
 select w.* from licitaflow_central.conector(p_token) c
  join licitaflow_central.interacoes i on i.id=p_interacao and i.conector_id=c.id
  join licitaflow_central.piloto_whatsapp_individual w on w.revisao=c.piloto_whatsapp_revisao
   and (w.org,w.empresa,w.grupo,w.instancia)=(c.org_id,c.empresa_id,c.grupo,c.instancia)
  join licitaflow_central.participantes p on p.conector_id=c.id and p.user_id=w.usuario
   and p.identificador_hash=i.ator_hash and not p.painel and p.revogado_em is null
  where i.criado_em>now()-interval '2 minutes' and coalesce(public.central_revalidar_interacao(p_token,p_interacao),false)
$$;
revoke all on function licitaflow_central.whatsapp_grant(text,uuid) from public,anon,authenticated,service_role;

-- Sem dados, lê a conversa e a orientação do Master. Com dados, grava.
create or replace function public.central_whatsapp_conversa(p_token text,p_interacao uuid,p_dados jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g licitaflow_central.piloto_whatsapp_individual; i licitaflow_central.interacoes; r jsonb;
begin
 g:=licitaflow_central.whatsapp_grant(p_token,p_interacao);
 if g.grupo is null then return null; end if;
 select * into i from licitaflow_central.interacoes where id=p_interacao;
 if p_dados is null then
  select jsonb_build_object('nome',a.nome,'personalidade',a.personalidade,'instrucoes',a.instrucoes,'dados',
    (select x.dados from licitaflow_central.whatsapp_conversas x where x.conector_id=i.conector_id and x.ator=i.ator_hash and x.atualizado>now()-interval '7 days'))
   into r from licitaflow_central.assistentes a where a.id=i.assistente_id;
  return r;
 end if;
 if jsonb_typeof(p_dados)<>'object' or octet_length(p_dados::text)>60000 then return null; end if;
 insert into licitaflow_central.whatsapp_conversas as x(conector_id,ator,dados) values(i.conector_id,i.ator_hash,p_dados)
  on conflict(conector_id,ator) do update set dados=excluded.dados,atualizado=now();
 delete from licitaflow_central.whatsapp_conversas where atualizado<now()-interval '7 days';
 return 'true'::jsonb;
end $$;
revoke all on function public.central_whatsapp_conversa(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_conversa(text,uuid,jsonb) to service_role;

-- Funil, tarefa ou compromisso, já confirmado pela pessoa na conversa. Leitor não altera nada.
create or replace function public.central_whatsapp_acao(p_token text,p_interacao uuid,p_tipo text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g licitaflow_central.piloto_whatsapp_individual; v_assunto text; v_id uuid; v_quando timestamptz; v_controle text;
begin
 g:=licitaflow_central.whatsapp_grant(p_token,p_interacao);
 v_assunto:=case p_tipo when 'funil' then 'processos' when 'tarefa' then 'agenda' when 'compromisso' then 'agenda' end;
 if g.grupo is null or v_assunto is null or jsonb_typeof(p_dados)<>'object' or octet_length(p_dados::text)>4000 then return null; end if;
 if not exists(select from public.memberships where org_id=g.org and user_id=g.usuario and papel in ('owner','admin','membro'))
  or not coalesce((select d.autorizado from licitaflow_central.whatsapp_dados_permitidos d
    where (d.org,d.empresa,d.usuario,d.assunto)=(g.org,g.empresa,g.usuario,v_assunto)),false)
  or not licitaflow_central.whatsapp_dado_disponivel(g.org,g.empresa,g.usuario,v_assunto)
  then return jsonb_build_object('estado','nao_liberado'); end if;

 if p_tipo='funil' then
  v_controle:=p_dados->>'controle';
  if v_controle is null or v_controle !~ '^\d{14}-1-\d{1,9}/\d{4}$' or length(trim(coalesce(p_dados->>'objeto','')))<3 then return null; end if;
  select id into v_id from public.processos where empresa_id=g.empresa and pncp_controle=v_controle;
  if v_id is not null then return jsonb_build_object('estado','ja_existia','id',v_id); end if;
  begin
   insert into public.processos(org_id,empresa_id,objeto,numero,orgao_nome,orgao_cnpj,uf,municipio,valor_estimado,data_limite_proposta,pncp_controle,link_edital,modalidade,created_by)
   values(g.org,g.empresa,left(p_dados->>'objeto',2000),left(p_dados->>'numero',40),left(p_dados->>'orgao',200),left(v_controle,14),
    left(p_dados->>'uf',2),left(p_dados->>'municipio',80),nullif(p_dados->>'valor','')::numeric,nullif(p_dados->>'encerramento','')::timestamptz,
    v_controle,left(p_dados->>'link',300),'outra',g.usuario) returning id into v_id;
  exception when unique_violation then return jsonb_build_object('estado','ja_existia');
   when raise_exception then return jsonb_build_object('estado','limite'); end;
  insert into public.processo_eventos(org_id,processo_id,tipo,titulo,origem,autor_id)
   values(g.org,v_id,'nota','Incluído pelo assistente do WhatsApp','agente',g.usuario);
  update public.radar_sugestoes set status='adicionada',processo_id=v_id,decidido_em=now(),decidido_por=g.usuario
   where empresa_id=g.empresa and controle=v_controle and status='nova';
 else
  v_quando:=nullif(p_dados->>'quando','')::timestamptz;
  if length(trim(coalesce(p_dados->>'titulo','')))<3 or (p_tipo='compromisso' and v_quando is null) then return null; end if;
  if p_tipo='tarefa' then
   insert into public.tarefas(org_id,titulo,vencimento,responsavel_id,created_by)
    values(g.org,left(p_dados->>'titulo',300),v_quando,g.usuario,g.usuario) returning id into v_id;
  else
   insert into public.prazos(org_id,empresa_id,titulo,data_hora,tipo,responsavel_id,origem)
    values(g.org,g.empresa,left(p_dados->>'titulo',300),v_quando,'outro',g.usuario,'agente') returning id into v_id;
  end if;
 end if;
 return jsonb_build_object('estado','feito','id',v_id);
end $$;
revoke all on function public.central_whatsapp_acao(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_acao(text,uuid,text,jsonb) to service_role;

-- O que aconteceu com a última mensagem recebida, para o Master. Sem texto, número ou pessoa.
create table if not exists licitaflow_central.whatsapp_ultimo_evento (
 grupo text not null, etapa text not null check(etapa ~ '^[a-z_]{2,40}$'), em timestamptz not null default now(), primary key(grupo,etapa)
);
alter table licitaflow_central.whatsapp_ultimo_evento enable row level security;
revoke all on licitaflow_central.whatsapp_ultimo_evento from public,anon,authenticated,service_role;
-- Com etapa, registra; sem etapa, devolve as mais recentes.
create or replace function public.central_whatsapp_evento(p_grupo text,p_etapa text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_etapa is not null then
  if not exists(select from licitaflow_central.piloto_whatsapp_individual where grupo=p_grupo) then return null; end if;
  insert into licitaflow_central.whatsapp_ultimo_evento(grupo,etapa) values(p_grupo,p_etapa) on conflict(grupo,etapa) do update set em=now();
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('etapa',l.etapa,'em',l.em) order by l.em desc),'[]'::jsonb)
  from (select etapa,em from licitaflow_central.whatsapp_ultimo_evento where grupo=p_grupo order by em desc limit 5) l);
end $$;
revoke all on function public.central_whatsapp_evento(text,text) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_evento(text,text) to service_role;

commit;
