-- Aditiva. Sem canais/planos concedidos ou mudanca no caminho em uso.
begin;
create table licitaflow_central.turnos_motor (
 interacao_id uuid primary key references licitaflow_central.interacoes(id),
 ferramentas text[] not null default '{}',
 check (cardinality(ferramentas) <= 3)
);
alter table licitaflow_central.turnos_motor enable row level security;
revoke all on licitaflow_central.turnos_motor from public,anon,authenticated,service_role;

-- Catalogo implementado, nao catalogo visual. O link publico de edital deriva
-- unicamente de uma busca autorizada de oportunidades; nao acessa leitor privado.
create function licitaflow_central.leitura_motor(c licitaflow_central.conectores, ator text, f text)
returns boolean language sql stable security definer set search_path='' as $$
 select case when f in ('oportunidades','edital')
 then public.modulo_liberado(c.org_id,'oportunidades') and licitaflow_central.pode(c,ator,'oportunidades')
 when f='precos' then public.modulo_liberado(c.org_id,'historico-precos') and licitaflow_central.pode(c,ator,'precos')
 else false end
$$;

create function public.central_abrir_turno(p_token text,p_evento text,p_ator text,p_instancia text,p_grupo text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; k uuid; fs text[];
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or c.grupo is distinct from p_grupo or c.instancia is distinct from p_instancia then return null; end if;
 fs:=array(select f from unnest(array['oportunidades','edital','precos']) f where licitaflow_central.leitura_motor(c,p_ator,f));
 if cardinality(fs)=0 then return null; end if;
 k:=public.central_reservar_interacao(p_token,p_evento,p_ator,fs[1]);
 if k is null then return null; end if;
 insert into licitaflow_central.turnos_motor(interacao_id) values(k);
 return jsonb_build_object('interacao',k,'org',c.org_id,'empresa',c.empresa_id,'ferramentas',fs);
end $$;

create function public.central_selar_leituras(p_token text,p_interacao uuid,p_ferramentas text[],p_operacao text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; i licitaflow_central.interacoes;
begin
 if p_operacao is distinct from 'leitura' or coalesce(cardinality(p_ferramentas),0) not between 1 and 3
    or (select count(distinct f) from unnest(p_ferramentas) f)<>cardinality(p_ferramentas) then return false; end if;
 select * into c from licitaflow_central.conector(p_token);
 select * into i from licitaflow_central.interacoes where id=p_interacao and conector_id=c.id
   and org_id=c.org_id and empresa_id=c.empresa_id and assistente_id=c.assistente_id and criado_em>now()-interval '2 minutes';
 if i.id is null or exists(select 1 from unnest(p_ferramentas) f where not licitaflow_central.leitura_motor(c,i.ator_hash,f))
   then return false; end if;
 update licitaflow_central.turnos_motor set ferramentas=p_ferramentas where interacao_id=i.id and cardinality(ferramentas)=0;
 return found;
end $$;

create function public.central_revalidar_leitura(p_token text,p_interacao uuid,p_ferramenta text,p_operacao text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_operacao='leitura',false) and exists(
  select 1 from licitaflow_central.conector(p_token) c
  join licitaflow_central.interacoes i on i.id=p_interacao and i.conector_id=c.id and i.assistente_id=c.assistente_id and i.org_id=c.org_id and i.empresa_id=c.empresa_id
  join licitaflow_central.turnos_motor t on t.interacao_id=i.id
  where i.criado_em>now()-interval '2 minutes' and p_ferramenta=any(t.ferramentas)
    and not exists(select 1 from unnest(t.ferramentas) f where not licitaflow_central.leitura_motor(c,i.ator_hash,f))
 )
$$;

revoke all on function licitaflow_central.leitura_motor(licitaflow_central.conectores,text,text) from public,anon,authenticated,service_role;
revoke all on function public.central_abrir_turno(text,text,text,text,text),public.central_selar_leituras(text,uuid,text[],text),public.central_revalidar_leitura(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.central_abrir_turno(text,text,text,text,text),public.central_selar_leituras(text,uuid,text[],text),public.central_revalidar_leitura(text,uuid,text,text) to anon;
alter table licitaflow_central.marcos drop constraint marcos_fase_check;
alter table licitaflow_central.marcos add constraint marcos_fase_check check(fase in ('processada','consulta_executada','resposta_sem_consulta','resposta_gerada','envio_solicitado','envio_aceito','falha_processamento','falha_envio'));

create or replace function public.central_marco_interacao(p_token text,p_interacao uuid,p_fase text,p_externo text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; t licitaflow_central.tentativas;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or not public.central_revalidar_interacao(p_token,p_interacao) then return false; end if;
 -- Bloqueio por interacao: arbitra as tentativas concorrentes de envio.
 perform id from licitaflow_central.interacoes where id=p_interacao and conector_id=c.id for update;
 if not found or not public.central_revalidar_interacao(p_token,p_interacao) then return false; end if;
 if p_fase is null or p_fase not in ('processada','consulta_executada','resposta_sem_consulta','resposta_gerada','envio_solicitado','envio_aceito','falha_processamento','falha_envio') then return false; end if;
 if exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase=p_fase) then return false; end if;
 if p_fase<>'envio_aceito' and p_externo is not null then return false; end if;
 if p_fase in ('consulta_executada','resposta_sem_consulta') and not exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase='processada') then return false; end if;
 if p_fase='resposta_gerada' and not exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase in ('consulta_executada','resposta_sem_consulta')) then return false; end if;
 if p_fase not in ('processada','falha_processamento') and exists(select 1 from licitaflow_central.turnos_motor where interacao_id=p_interacao) and not exists(
    select 1 from licitaflow_central.turnos_motor tm, unnest(tm.ferramentas) ft
    where tm.interacao_id=p_interacao and public.central_revalidar_leitura(p_token,p_interacao,ft,'leitura')
 ) then return false; end if;
 if p_fase='envio_solicitado' then
  if not exists(select from licitaflow_central.marcos where interacao_id=p_interacao and fase='resposta_gerada') then return false; end if;
  insert into licitaflow_central.tentativas(interacao_id,conector_id) values(p_interacao,c.id);
 elsif p_fase in ('envio_aceito','falha_envio') then
  select * into t from licitaflow_central.tentativas where interacao_id=p_interacao and conector_id=c.id for update;
  if not found then return false; end if;
  if p_fase='envio_aceito' then
   if p_externo is null or p_externo !~ '^[A-Za-z0-9_-]{4,128}$' or t.id_externo is not null then return false; end if;
   update licitaflow_central.tentativas set id_externo=p_externo where id=t.id;
  end if;
 end if;
 insert into licitaflow_central.marcos(interacao_id,fase) values(p_interacao,p_fase);
 return true;
end $$;

-- Mostra evidência de uma consulta unitária, efetivamente entregue ao participante
-- no canal atual. Um aceite do provedor ou um turno misto não comprova a ferramenta.
create or replace function licitaflow_central.ficha(a licitaflow_central.assistentes,n text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'org_id',a.org_id,'empresa_id',a.empresa_id,'empresa_nome',n,
  'nome',a.nome,'status',a.status,'personalidade',a.personalidade,'instrucoes',a.instrucoes,'limite_diario',a.limite_diario,
  'ferramentas',a.ferramentas,'proativas',a.proativas,'versao',a.versao,'runtime_versao',null,
  'atualizado_em',a.atualizado_em,
  'catalogo_execucao', (select coalesce(jsonb_object_agg(k,jsonb_build_object('leitura',true)),'{}'::jsonb) from (
    select distinct tm.ferramentas[1] as k
    from licitaflow_central.interacoes i
    join licitaflow_central.turnos_motor tm on tm.interacao_id=i.id and cardinality(tm.ferramentas)=1
    join licitaflow_central.conectores c on c.id=i.conector_id and c.assistente_id=i.assistente_id and c.empresa_id=i.empresa_id and c.org_id=i.org_id
    join public.whatsapp_grupos g on g.org_id=c.org_id and g.grupo_jid=c.grupo and g.status='criado'
    join public.organizations o on o.id=c.org_id and not o.suspensa and o.plano<>'cancelado'
    join public.empresas e on e.id=c.empresa_id and e.org_id=c.org_id and e.ativa
    join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='consulta_executada'
    join licitaflow_central.tentativas t on t.interacao_id=i.id and t.conector_id=c.id
    join licitaflow_central.recibos r on r.tentativa_id=t.id and r.conector_id=c.id and r.destinatario_hash=i.ator_hash
    where i.assistente_id=a.id and a.status='ativo' and c.revogado_em is null and c.expira_em>now()
      and i.criado_em>=greatest(a.atualizado_em,now()-interval '24 hours')
      and not public.teste_encerrado(o.id) and licitaflow_central.leitura_motor(c,i.ator_hash,tm.ferramentas[1])
  ) confirmadas)
 )
$$;
commit;
