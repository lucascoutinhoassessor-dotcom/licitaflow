-- Candidato isolado: nenhuma semente, nenhuma integração com entregas, IA ou WhatsApp.
begin;

-- Os gates de escrita são distintos do plano e das permissões de leitura já existentes.
create table licitaflow_central.tarefa_escrita_plano (
 plano text primary key check (plano in ('trial','essencial','profissional','assessoria'))
);
create table licitaflow_central.tarefa_escrita_pessoa (
 assistente_id uuid not null,
 org_id uuid not null,
 empresa_id uuid not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 autorizado boolean not null default false,
 primary key (assistente_id,user_id),
 foreign key (assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id)
);
create table licitaflow_central.tarefa_intencoes (
 id uuid primary key default gen_random_uuid(),
 assistente_id uuid not null,
 org_id uuid not null,
 empresa_id uuid not null,
 processo_id uuid not null,
 ator uuid not null,
 titulo text check (titulo is null or char_length(titulo) between 1 and 120),
 expira_em timestamptz not null,
 estado text not null default 'previa' check (estado in ('previa','negada','expirada','descartada','gravada')),
 tarefa_id uuid unique,
 foreign key (assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id),
 check ((estado='previa') = (titulo is not null)),
 check ((estado='gravada') = (tarefa_id is not null))
);
create index central_tarefa_intencoes_abertas on licitaflow_central.tarefa_intencoes(assistente_id,ator,expira_em)
 where estado='previa';
create table licitaflow_central.tarefa_escrita_auditoria (
 id uuid primary key default gen_random_uuid(),
 intencao_id uuid not null,
 org_id uuid not null, empresa_id uuid not null, processo_id uuid not null, ator uuid not null,
 resultado text not null check (resultado in ('previa','negada','expirada','descartada','gravada')),
 tarefa_id uuid,
 em timestamptz not null default clock_timestamp(),
 unique(intencao_id,resultado)
);
alter table licitaflow_central.tarefa_escrita_plano enable row level security;
alter table licitaflow_central.tarefa_escrita_pessoa enable row level security;
alter table licitaflow_central.tarefa_intencoes enable row level security;
alter table licitaflow_central.tarefa_escrita_auditoria enable row level security;
revoke all on licitaflow_central.tarefa_escrita_plano, licitaflow_central.tarefa_escrita_pessoa,
 licitaflow_central.tarefa_intencoes, licitaflow_central.tarefa_escrita_auditoria from public,anon,authenticated,service_role;

-- Exclusivo de RPCs humanas autenticadas. Revogação concluída antes da confirmação invalida a intenção.
create function licitaflow_central.tarefa_escopo(p_org uuid,p_empresa uuid,p_processo uuid)
returns uuid language plpgsql set search_path='' as $$
declare a uuid; u uuid:=auth.uid();
begin
 if u is null then return null; end if;
 select a0.id into a from licitaflow_central.assistentes a0
 join public.memberships m on m.org_id=a0.org_id and m.user_id=u and m.papel in ('owner','admin','membro')
 join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
 join public.organizations o on o.id=e.org_id and not o.suspensa and o.plano<>'cancelado'
 join licitaflow_central.tarefa_escrita_plano pl on pl.plano=o.plano
 join licitaflow_central.tarefa_escrita_pessoa g on (g.assistente_id,g.org_id,g.empresa_id)=(a0.id,a0.org_id,a0.empresa_id)
   and g.user_id=u and g.autorizado
 join public.processos pr on pr.id=p_processo and pr.org_id=e.org_id and pr.empresa_id=e.id and pr.arquivado_em is null
 where a0.org_id=p_org and a0.empresa_id=p_empresa and a0.status='ativo' and 'processos'=any(a0.ferramentas)
   and public.modulo_liberado(o.id,'processos') is true and public.teste_encerrado(o.id) is false
 for update of a0 for share of m,e,o,pl,g,pr;
 return a;
end $$;

create function public.central_tarefa_prever(p_org uuid,p_empresa uuid,p_processo uuid,p_titulo text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid; u uuid:=auth.uid(); i uuid; vence timestamptz; titulo text:=btrim(p_titulo); processo text;
begin
 if u is null or titulo is null or char_length(titulo) not between 1 and 120
    or titulo ~ '[[:cntrl:]]' then return jsonb_build_object('estado','negada'); end if;
 a:=licitaflow_central.tarefa_escopo(p_org,p_empresa,p_processo);
 if a is null then return jsonb_build_object('estado','negada'); end if;
 if (select count(*) from licitaflow_central.tarefa_intencoes x
     where x.assistente_id=a and x.ator=u and x.estado='previa' and x.expira_em>clock_timestamp()) >= 5
 then return jsonb_build_object('estado','limite'); end if;
 vence:=clock_timestamp()+interval '5 minutes';
 insert into licitaflow_central.tarefa_intencoes(assistente_id,org_id,empresa_id,processo_id,ator,titulo,expira_em)
 values(a,p_org,p_empresa,p_processo,u,titulo,vence) returning id into i;
 insert into licitaflow_central.tarefa_escrita_auditoria(intencao_id,org_id,empresa_id,processo_id,ator,resultado)
 values(i,p_org,p_empresa,p_processo,u,'previa');
 select left(p.objeto,160) into processo from public.processos p where p.id=p_processo;
 return jsonb_build_object('estado','previa','intencao_id',i,'expira_em',vence,'titulo',titulo,
   'empresa_id',p_empresa,'processo_id',p_processo,'processo',processo);
end $$;

create function public.central_tarefa_confirmar(p_org uuid,p_empresa uuid,p_intencao uuid,p_confirmar boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i licitaflow_central.tarefa_intencoes; u uuid:=auth.uid(); a uuid; t uuid; final text;
begin
 if u is null or p_confirmar is distinct from true then return jsonb_build_object('estado','negada'); end if;
 select x.* into i from licitaflow_central.tarefa_intencoes x
 where x.id=p_intencao and x.org_id=p_org and x.empresa_id=p_empresa and x.ator=u for update;
 if i.id is null then return jsonb_build_object('estado','negada'); end if;
 if i.estado in ('negada','expirada','descartada') then return jsonb_build_object('estado',i.estado); end if;
 a:=licitaflow_central.tarefa_escopo(p_org,p_empresa,i.processo_id);
 if i.estado='gravada' then
   if a=i.assistente_id and exists(select 1 from public.tarefas x where x.id=i.tarefa_id and x.org_id=p_org
       and x.processo_id=i.processo_id and x.created_by=u)
   then return jsonb_build_object('estado','gravada','tarefa_id',i.tarefa_id,'repetida',true); end if;
   return jsonb_build_object('estado','negada');
 end if;
 if a is distinct from i.assistente_id then final:='negada';
 elsif i.expira_em<=clock_timestamp() then final:='expirada';
 else
   insert into public.tarefas(org_id,processo_id,titulo,created_by)
   values(p_org,i.processo_id,i.titulo,u) returning id into t;
   -- O retorno e a auditoria dependem da mesma transação e da linha efetivamente gravada.
   if t is null or not exists(select 1 from public.tarefas x where x.id=t and x.org_id=p_org
        and x.processo_id=i.processo_id and x.created_by=u and x.titulo=i.titulo)
   then raise exception 'tarefa não gravada'; end if;
   final:='gravada';
 end if;
 update licitaflow_central.tarefa_intencoes set estado=final,titulo=null,tarefa_id=t where id=i.id;
 insert into licitaflow_central.tarefa_escrita_auditoria(intencao_id,org_id,empresa_id,processo_id,ator,resultado,tarefa_id)
 values(i.id,p_org,p_empresa,i.processo_id,u,final,t);
 if t is null then return jsonb_build_object('estado',final); end if;
 return jsonb_build_object('estado','gravada','tarefa_id',t,'repetida',false);
end $$;

-- Descartar não exige a permissão de escrita, apenas a autoria e o recorte originais.
create function public.central_tarefa_descartar(p_org uuid,p_empresa uuid,p_intencao uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i licitaflow_central.tarefa_intencoes;
begin
 if auth.uid() is null then return jsonb_build_object('estado','negada'); end if;
 update licitaflow_central.tarefa_intencoes x set estado='descartada',titulo=null
 where x.id=p_intencao and x.org_id=p_org and x.empresa_id=p_empresa and x.ator=auth.uid() and x.estado='previa'
 returning x.* into i;
 if i.id is null then return jsonb_build_object('estado','negada'); end if;
 insert into licitaflow_central.tarefa_escrita_auditoria(intencao_id,org_id,empresa_id,processo_id,ator,resultado)
 values(i.id,i.org_id,i.empresa_id,i.processo_id,i.ator,'descartada');
 return jsonb_build_object('estado','descartada');
end $$;

revoke all on function licitaflow_central.tarefa_escopo(uuid,uuid,uuid),
 public.central_tarefa_prever(uuid,uuid,uuid,text),public.central_tarefa_confirmar(uuid,uuid,uuid,boolean),public.central_tarefa_descartar(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_tarefa_prever(uuid,uuid,uuid,text),
 public.central_tarefa_confirmar(uuid,uuid,uuid,boolean),public.central_tarefa_descartar(uuid,uuid,uuid) to authenticated;
commit;
