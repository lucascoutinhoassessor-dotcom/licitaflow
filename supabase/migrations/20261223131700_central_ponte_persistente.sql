-- Aplicar somente após as migrações da Central. Nenhum canal nasce ativo.
begin;
alter table licitaflow_central.participantes add column painel boolean not null default false;
create table licitaflow_central.rotas (
 grupo text primary key, org_id uuid not null references public.organizations,
 empresa_id uuid not null references public.empresas, conector_id uuid references licitaflow_central.conectores,
 central boolean not null default false, atualizado timestamptz default now()
);
create table licitaflow_central.eventos (
 grupo text not null, evento text not null, central boolean not null,
 conector_id uuid, criado timestamptz default now(), primary key(grupo,evento)
);
create table licitaflow_central.contextos (
 conector_id uuid references licitaflow_central.conectores on delete cascade,
 usuario uuid not null references auth.users on delete cascade, ator text not null,
 turno uuid references licitaflow_central.interacoes on delete cascade,
 dados jsonb not null check(octet_length(dados::text)<=6000), expira timestamptz not null,
 primary key(conector_id,usuario,ator)
);
alter table licitaflow_central.turnos_motor add column pendente jsonb;
create table licitaflow_central.chamadas (
 interacao_id uuid references licitaflow_central.interacoes on delete cascade,
 tentativa integer check(tentativa in (1,2)), inicio timestamptz not null default now(), fim timestamptz,
 http int check(http between 100 and 599), motivo text check(length(motivo)<=50),
 entrada int check(entrada>=0), saida int check(saida>=0), raciocinio int check(raciocinio>=0),
 primary key(interacao_id,tentativa)
);
alter table licitaflow_central.rotas enable row level security;
alter table licitaflow_central.eventos enable row level security;
alter table licitaflow_central.contextos enable row level security;
alter table licitaflow_central.chamadas enable row level security;
revoke all on licitaflow_central.rotas,licitaflow_central.eventos,licitaflow_central.contextos,licitaflow_central.chamadas from public,anon,authenticated,service_role;
create index central_contexto_expira on licitaflow_central.contextos(expira);
create index central_eventos_tempo on licitaflow_central.eventos(criado);
create index central_chamadas_tempo on licitaflow_central.chamadas(inicio);

-- Apenas o servidor calcula o identificador do participante e o segredo do canal.
create function public.central_vincular(p_org uuid,p_empresa uuid,p_grupo text,p_instancia text,p_token text,p_sal text,p_usuarios jsonb,p_ativa boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; id_c uuid; item jsonb; fs text[]; old_c uuid;
begin
 select * into a from licitaflow_central.assistentes where org_id=p_org and empresa_id=p_empresa for update;
 if not found or not exists(select 1 from public.whatsapp_grupos where org_id=p_org and grupo_jid=p_grupo and status='criado') then return false;end if;
 select conector_id into old_c from licitaflow_central.rotas where grupo=p_grupo for update;
 if old_c is not null then
   update licitaflow_central.conectores set revogado_em=now() where id=old_c and org_id=p_org and empresa_id=p_empresa;
   if not found then raise exception 'Vínculo de outra empresa';end if;
 end if;
 if p_ativa then
   if a.status<>'ativo' or public.consultora_acesso(p_grupo) is null or p_token !~ '^[0-9a-f]{64}$'
     or jsonb_array_length(p_usuarios) not between 1 and 100 then raise exception 'Vínculo inválido';end if;
   insert into licitaflow_central.conectores(assistente_id,org_id,empresa_id,instancia,grupo,segredo_sha256,expira_em,sal)
    values(a.id,p_org,p_empresa,p_instancia,p_grupo,sha256(convert_to(p_token,'UTF8')),now()+interval '365 days',p_sal) returning id into id_c;
   for item in select * from jsonb_array_elements(p_usuarios) loop
     if not exists(select 1 from public.memberships m join public.profiles p on m.user_id=p.id where m.org_id=p_org and m.user_id=(item->>'id')::uuid and licitaflow_whatsapp.telefone(p.telefone) is not null) then raise exception 'Participante inválido';end if;
     fs:=array(select f from jsonb_array_elements_text(item->'ferramentas') f where f=any(a.ferramentas) and f in ('oportunidades','precos','pca') and exists(select 1 from licitaflow_central.limite_plano l join public.organizations o on o.plano=l.plano where o.id=p_org and l.ferramenta=f));
     if cardinality(fs)=0 then raise exception 'Sem ferramentas';end if;
     insert into licitaflow_central.participantes(conector_id,user_id,identificador_hash,ferramentas) values(id_c,(item->>'id')::uuid,item->>'hash',fs);
     if item->>'painel' is not null then
       insert into licitaflow_central.participantes(conector_id,user_id,identificador_hash,ferramentas,painel)
       values(id_c,(item->>'id')::uuid,item->>'painel',fs,true);
     end if;
   end loop;
 end if;
 insert into licitaflow_central.rotas(grupo,org_id,empresa_id,conector_id,central) values(p_grupo,p_org,p_empresa,id_c,p_ativa)
 on conflict(grupo) do update set central=excluded.central,conector_id=excluded.conector_id,empresa_id=excluded.empresa_id,org_id=excluded.org_id,atualizado=now();
 return true;
end $$;
-- Chave derivada de uma versão aleatória gerada no servidor, revogável sem tocar na ponte.
alter table licitaflow_central.conectores add column sal text;
create function public.central_rota(p_grupo text,p_org uuid,p_evento text,p_tipo text,p_numero text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r licitaflow_central.rotas; e licitaflow_central.eventos; c licitaflow_central.conectores; u uuid; a licitaflow_central.assistentes;
begin
 select * into r from licitaflow_central.rotas where grupo=p_grupo and org_id=p_org for share;
 if p_tipo='pergunta' then
  if p_evento is null or p_evento !~ '^[A-Za-z0-9_-]{4,128}$' then return null;end if;
  insert into licitaflow_central.eventos(grupo,evento,central,conector_id) values(p_grupo,p_evento,coalesce(r.central,false),r.conector_id) on conflict do nothing;
 end if;
 if p_tipo in ('pergunta','resultado') then
   select * into e from licitaflow_central.eventos where grupo=p_grupo and evento=p_evento;
   if found and (e.central is distinct from coalesce(r.central,false) or e.conector_id is distinct from r.conector_id) then return jsonb_build_object('bloqueado',true);end if;
 end if;
 if not coalesce(r.central,false) then return jsonb_build_object('central',false);end if;
 select * into c from licitaflow_central.conectores where id=r.conector_id and org_id=p_org and empresa_id=r.empresa_id and grupo=p_grupo and revogado_em is null and expira_em>now();
 select * into a from licitaflow_central.assistentes where id=c.assistente_id and status='ativo';
 if c.id is null or a.id is null or public.consultora_acesso(p_grupo) is null then return jsonb_build_object('bloqueado',true);end if;
 if p_tipo in ('pergunta','sessao','recibo') then
  select (array_agg(m.user_id))[1] into u from public.memberships m join public.profiles p on p.id=m.user_id where m.org_id=p_org
   and regexp_replace(licitaflow_whatsapp.telefone(p.telefone),'^(55[0-9]{2})9([0-9]{8})$','\1\2')=regexp_replace(p_numero,'^(55[0-9]{2})9([0-9]{8})$','\1\2')
   having count(*)=1;
  if u is null or not exists(select 1 from licitaflow_central.participantes where conector_id=c.id and user_id=u and not painel and revogado_em is null) then return jsonb_build_object('bloqueado',true);end if;
 end if;
 return jsonb_build_object('central',true,'sal',c.sal,'canal',c.id,'empresa',c.empresa_id,'usuario',u,'nome',a.nome,
 'tom',case when lower(a.personalidade) in ('formal','consultivo','objetivo') then lower(a.personalidade) else 'objetivo' end);
end $$;

-- Identidade confirmada pelo endpoint de autenticação do backend. A API pública não recebe sal ou chave.
create function public.central_chat_acesso(p_empresa uuid,p_usuario uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('empresa',c.empresa_id,'org',c.org_id,'grupo',c.grupo,'instancia',c.instancia,'sal',c.sal,'canal',c.id)
 from licitaflow_central.rotas r join licitaflow_central.conectores c on c.id=r.conector_id
 join licitaflow_central.participantes u on u.conector_id=c.id and u.user_id=p_usuario and u.painel and u.revogado_em is null
 join public.memberships m on m.user_id=p_usuario and m.org_id=c.org_id
 where r.central and c.empresa_id=p_empresa and r.empresa_id=p_empresa and c.revogado_em is null and c.expira_em>now()
$$;
create function public.central_memoria(p_token text,p_interacao uuid,p_acao text,p_dados jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; i licitaflow_central.interacoes; u uuid; d jsonb;
begin
 select * into c from licitaflow_central.conector(p_token);
 select * into i from licitaflow_central.interacoes where id=p_interacao and conector_id=c.id and org_id=c.org_id and empresa_id=c.empresa_id and criado_em>now()-interval '2 minutes';
 if not found or not licitaflow_central.pode(c,i.ator_hash,i.ferramenta) then return null;end if;
 select user_id into u from licitaflow_central.participantes where conector_id=c.id and identificador_hash=i.ator_hash and revogado_em is null;
 if u is null then return null;end if;
 if p_acao='ler' then
   select dados into d from licitaflow_central.contextos where conector_id=c.id and usuario=u and ator=i.ator_hash and expira>now();
   return d;
 elsif p_acao='preparar' then
   if jsonb_typeof(p_dados)<>'object' or octet_length(p_dados::text)>6000 or (p_dados-array['em','filtros','itens','ultima','salvos'])<>'{}'::jsonb then return null; end if;
   update licitaflow_central.turnos_motor set pendente=p_dados where interacao_id=i.id;
   return 'true'::jsonb;
 elsif p_acao='confirmar' and exists(select 1 from licitaflow_central.marcos m
   join licitaflow_central.participantes p on p.conector_id=c.id and p.identificador_hash=i.ator_hash
   where m.interacao_id=i.id and ((p.painel and m.fase='resposta_gerada') or (not p.painel and m.fase='envio_aceito'))) then
   select pendente into d from licitaflow_central.turnos_motor where interacao_id=i.id for update;
   if d is not null then
     insert into licitaflow_central.contextos as x(conector_id,usuario,ator,turno,dados,expira)
      values(c.id,u,i.ator_hash,i.id,d,now()+interval '24 hours') on conflict(conector_id,usuario,ator)
      do update set dados=d,turno=i.id,expira=excluded.expira where (x.dados->>'em')::bigint <= (d->>'em')::bigint;
     update licitaflow_central.turnos_motor set pendente=null where interacao_id=i.id;
   end if;
   return 'true'::jsonb;
 end if;
 return null;
end $$;

create function licitaflow_central.apagar_contexto() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='participantes' then
  delete from licitaflow_central.contextos where conector_id=old.conector_id and usuario=old.user_id;
 elsif tg_table_name='conectores' then delete from licitaflow_central.contextos where conector_id=old.id;
 elsif tg_table_name='memberships' then delete from licitaflow_central.contextos x using licitaflow_central.conectores c where x.conector_id=c.id and c.org_id=old.org_id and x.usuario=old.user_id;
 else delete from licitaflow_central.contextos x using licitaflow_central.conectores c where x.conector_id=c.id and c.assistente_id=old.id;
 end if;
 return null;
end $$;
create trigger limpar_participante after update or delete on licitaflow_central.participantes for each row execute function licitaflow_central.apagar_contexto();
create trigger limpar_canal after update or delete on licitaflow_central.conectores for each row execute function licitaflow_central.apagar_contexto();
create trigger limpar_membro after delete or update of papel on public.memberships for each row execute function licitaflow_central.apagar_contexto();
create trigger limpar_assistente after update or delete on licitaflow_central.assistentes for each row execute function licitaflow_central.apagar_contexto();

-- Lançamento físico separado da consulta comercial. Máximo de duas tentativas e três em voo por organização.
create function public.central_fisica(p_token text,p_interacao uuid,p_num int,p_fim boolean,p_http int default null,p_motivo text default null,p_uso jsonb default '{}')
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; i licitaflow_central.interacoes; cot licitaflow_central.cota_modelo; teto int;
begin
 select * into c from licitaflow_central.conector(p_token);
 select * into i from licitaflow_central.interacoes where id=p_interacao and conector_id=c.id and org_id=c.org_id and empresa_id=c.empresa_id;
 if not found or p_num not in (1,2) then return false;end if;
 if p_fim then
   update licitaflow_central.chamadas set fim=now(),http=p_http,motivo=p_motivo,
    entrada=(p_uso->>'entrada')::int,saida=(p_uso->>'saida')::int,raciocinio=(p_uso->>'raciocinio')::int
    where interacao_id=i.id and tentativa=p_num and fim is null;
   return found;
 end if;
 perform 1 from licitaflow_central.cota_serializador where id for update;
 select * into cot from licitaflow_central.cota_modelo where interacao_id=i.id;
 if not found or i.criado_em<now()-interval '55 seconds' or not licitaflow_central.pode(c,i.ator_hash,i.ferramenta)
   or (cot.provedor='google' and not public.ia_gemini_liberado(c.org_id,'agentes')) then return false;end if;
 if p_num=2 and not exists(select 1 from licitaflow_central.chamadas where interacao_id=i.id and tentativa=1 and fim is not null
    and motivo in ('transporte','temporaria','plano_invalido','incompleta','tempo')) then return false; end if;
 select limite_mensal into teto from public.ia_chaves_agentes where ativa and provedor=cot.provedor;
 if teto is null or (select count(*) from licitaflow_central.chamadas t join licitaflow_central.interacoes j on j.id=t.interacao_id
  where j.org_id=i.org_id and j.dia_brasilia>=cot.mes)>=teto then return false;end if;
 if (select count(*) from licitaflow_central.chamadas t join licitaflow_central.interacoes j on j.id=t.interacao_id
  where j.org_id=i.org_id and t.fim is null and t.inicio>=now()-interval '55 seconds')>=3 then return false;end if;
 if exists(select 1 from licitaflow_central.cota_adicional l where l.tokens_mes is not null and l.ferramenta='' and
    case l.escopo when 'plano' then l.chave=cot.plano_observado when 'organizacao' then l.chave=i.org_id::text
     when 'empresa' then l.chave=i.empresa_id::text when 'assistente' then l.chave=i.assistente_id::text else false end
    and (select coalesce(sum(coalesce(t.entrada,0)+coalesce(t.saida,0)+coalesce(t.raciocinio,0)),0)
     from licitaflow_central.chamadas t join licitaflow_central.interacoes j on j.id=t.interacao_id
     where j.org_id=i.org_id and j.dia_brasilia>=cot.mes and (l.escopo not in ('empresa','assistente') or j.empresa_id=i.empresa_id))>=l.tokens_mes) then return false;end if;
 insert into licitaflow_central.chamadas(interacao_id,tentativa) values(i.id,p_num) on conflict do nothing;
 return found;
end $$;
create function public.central_estado_canal(p_token text,p_evento text,p_ator text,p_citado text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c licitaflow_central.conectores;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null then return null;end if;
 return jsonb_build_object('ativa',exists(select from licitaflow_central.contextos where conector_id=c.id and ator=p_ator and expira>now()+interval '23 hours 30 minutes'),
 'resposta',exists(select from licitaflow_central.tentativas where conector_id=c.id and id_externo=p_citado),
 'interacao',(select id from licitaflow_central.interacoes where conector_id=c.id and evento_entrada=p_evento));
end $$;
create function public.master_central_canal(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid;
begin
 if not public.is_platform_admin() then raise exception 'Acesso negado';end if;
 select org_id into o from public.empresas where id=p_empresa;
 return jsonb_build_object('central',exists(select 1 from licitaflow_central.rotas where empresa_id=p_empresa and central),
 'plano',(select plano from public.organizations where id=o),
 'grupo',(select grupo_jid from public.whatsapp_grupos where org_id=o and status='criado' limit 1),
 'habilitadas',array(select l.ferramenta from licitaflow_central.limite_plano l join public.organizations z on z.plano=l.plano where z.id=o union all select 'tarefa' from licitaflow_central.tarefa_escrita_plano t join public.organizations z on z.plano=t.plano where z.id=o),
 'equipe',(select jsonb_agg(jsonb_build_object('id',m.user_id,'nome',p.nome,'chat',exists(select 1 from licitaflow_central.participantes pc where pc.conector_id=r.conector_id and pc.user_id=m.user_id and pc.painel and pc.revogado_em is null),'telefone',licitaflow_whatsapp.telefone(p.telefone) is not null,
   'painel',array(select ferramenta from licitaflow_central.leituras_privadas where empresa_id=p_empresa and user_id=m.user_id and autorizado union all select 'tarefa' from licitaflow_central.tarefa_escrita_pessoa where empresa_id=p_empresa and user_id=m.user_id and autorizado union all select 'adicionar_funil' from licitaflow_central.funil_escrita_pessoa where empresa_id=p_empresa and user_id=m.user_id and autorizado),'ferramentas',coalesce(u.ferramentas,'{}')))
   from public.memberships m join public.profiles p on p.id=m.user_id
   left join licitaflow_central.rotas r on r.org_id=o and r.empresa_id=p_empresa and r.central
   left join licitaflow_central.participantes u on u.conector_id=r.conector_id and u.user_id=m.user_id and not u.painel and u.revogado_em is null
   where m.org_id=o),
 'metricas',(select jsonb_build_object('fisicas',count(*),'repeticoes',count(*)filter(where tentativa=2),
 'falhas',count(*)filter(where motivo is not null),'tokens',sum(coalesce(entrada,0)+coalesce(saida,0)), 'raciocinio',sum(raciocinio))
 from licitaflow_central.chamadas ch join licitaflow_central.interacoes i on i.id=ch.interacao_id where i.empresa_id=p_empresa and inicio>now()-interval '30 days'));
end $$;
revoke all on function public.master_central_canal(uuid) from public,anon;
grant execute on function public.master_central_canal(uuid) to authenticated;
do $$ declare op regprocedure;
begin
 for op in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('central_vincular','central_chat_acesso','central_rota','central_memoria','central_fisica','central_estado_canal') loop
  execute format('revoke all on function %s from public,anon,authenticated',op);
  execute format('grant execute on function %s to service_role',op);
 end loop;
 for op in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('central_abrir_turno','central_marco_interacao','central_selar_leituras','central_revalidar_leitura','central_registrar_recibo',
 'central_registrar_sinal','central_reservar_modelo','central_modelo_transporte','central_modelo_utilizado') loop
  execute format('grant execute on function %s to service_role',op);
 end loop;
 if to_regclass('cron.job') is not null then
  perform cron.schedule('central-limpar-contexto','*/15 * * * *',
    'delete from licitaflow_central.contextos where expira<=now();
     update licitaflow_central.turnos_motor t set pendente=null from licitaflow_central.interacoes i where t.interacao_id=i.id and pendente is not null and i.criado_em<now()-interval ''10 minutes'';
     delete from licitaflow_central.eventos where criado<now()-interval ''30 days'';');
 end if;
end $$;
commit;
