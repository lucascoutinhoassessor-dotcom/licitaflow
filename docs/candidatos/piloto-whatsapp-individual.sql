-- CANDIDATO OFFLINE. Não colocar em supabase/migrations; não aplicar em produção.
begin;
create table licitaflow_central.piloto_whatsapp_individual (
  grupo text primary key check(grupo ~ '^[0-9-]{10,50}[@]g[.]us$'),
  org uuid not null references public.organizations(id),
  empresa uuid not null references public.empresas(id),
  usuario uuid not null references auth.users(id),
  instancia text not null check(instancia ~ '^[A-Za-z0-9_.-]{1,80}$'),
  revisao uuid not null default gen_random_uuid(),
  criado_por uuid not null references auth.users(id),
  criado timestamptz not null default now(),
  expira timestamptz not null,
  revogado timestamptz,
  pausado_em timestamptz,
  check(expira>criado and expira<=criado+interval '24 hours')
);
alter table licitaflow_central.piloto_whatsapp_individual enable row level security;
revoke all on licitaflow_central.piloto_whatsapp_individual from public,anon,authenticated,service_role;
alter table licitaflow_central.conectores add column piloto_whatsapp_revisao uuid;

-- Criação e revogação são ações explícitas do Master, autenticadas com a própria sessão.
-- A concessão não ativa o assistente, não toca em plano/cotas, não cria rota e não altera a Consultora.
create function public.master_central_whatsapp_piloto(
 p_org uuid,p_empresa uuid,p_usuario uuid,p_grupo text,p_instancia text,p_ativa boolean,p_expira timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
declare g licitaflow_central.piloto_whatsapp_individual;
begin
 if not coalesce(public.is_platform_admin(),false) or auth.uid() is null or p_ativa is null then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('lf-wa-piloto:'||p_grupo,0));
 select * into g from licitaflow_central.piloto_whatsapp_individual where grupo=p_grupo for update;
 if found and (g.org,g.empresa,g.usuario,g.instancia) is distinct from (p_org,p_empresa,p_usuario,p_instancia) then return false; end if;
 if not p_ativa then
  if not found then return false; end if;
  update licitaflow_central.piloto_whatsapp_individual set revogado=now() where grupo=p_grupo;
  update licitaflow_central.conectores set revogado_em=now()
   where grupo=p_grupo and org_id=p_org and empresa_id=p_empresa and piloto_whatsapp_revisao=g.revisao and revogado_em is null;
  update licitaflow_central.rotas r set central=false,atualizado=now()
   from licitaflow_central.conectores c where r.conector_id=c.id and r.grupo=p_grupo and r.org_id=p_org and r.empresa_id=p_empresa
   and c.piloto_whatsapp_revisao=g.revisao;
  return true;
 end if;
 if p_expira is null or p_expira<=now() or p_expira>now()+interval '24 hours' then return false; end if;
 if not exists(select from public.empresas e where e.id=p_empresa and e.org_id=p_org and e.ativa)
  or not exists(select from public.whatsapp_grupos w where w.grupo_jid=p_grupo and w.org_id=p_org and w.status='criado')
  or not exists(select from public.memberships m join public.profiles p on m.user_id=p.id where m.org_id=p_org and m.user_id=p_usuario
    and licitaflow_whatsapp.telefone(p.telefone) is not null)
  then return false; end if;
 -- Um segundo grant exige primeiro revogar: evita reapontar um conector existente de forma silenciosa.
 if g.revogado is null and g.revisao is not null then return false; end if;
 insert into licitaflow_central.piloto_whatsapp_individual(grupo,org,empresa,usuario,instancia,criado_por,expira)
 values(p_grupo,p_org,p_empresa,p_usuario,p_instancia,auth.uid(),p_expira)
 on conflict(grupo) do update set revisao=excluded.revisao,criado_por=excluded.criado_por,criado=excluded.criado,expira=excluded.expira,revogado=null,pausado_em=null;
 return true;
end $$;
revoke all on function public.master_central_whatsapp_piloto(uuid,uuid,uuid,text,text,boolean,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.master_central_whatsapp_piloto(uuid,uuid,uuid,text,text,boolean,timestamptz) to authenticated;

-- Somente o backend já autenticado pela credencial da ponte pode ler o telefone autorizado.
create function public.central_whatsapp_piloto_status(p_org uuid,p_empresa uuid,p_usuario uuid,p_grupo text,p_instancia text)
returns jsonb language sql stable security definer set search_path='' as $$
select jsonb_build_object('org',g.org,'empresa',g.empresa,'usuario',g.usuario,'grupo',g.grupo,'instancia',g.instancia,
 'revisao',g.revisao,'expira',g.expira,'telefone',licitaflow_whatsapp.telefone(p.telefone),'ativo',true,'ferramenta','oportunidades')
from licitaflow_central.piloto_whatsapp_individual g
join public.memberships m on m.org_id=g.org and m.user_id=g.usuario
join public.profiles p on p.id=m.user_id
join public.empresas e on e.id=g.empresa and e.org_id=g.org and e.ativa
join public.organizations o on o.id=g.org and not o.suspensa and o.plano<>'cancelado'
join public.whatsapp_grupos w on w.grupo_jid=g.grupo and w.org_id=g.org and w.status='criado'
where (g.org,g.empresa,g.usuario,g.grupo,g.instancia)=(p_org,p_empresa,p_usuario,p_grupo,p_instancia)
 and g.revogado is null and g.pausado_em is null and g.expira>now() and not public.teste_encerrado(o.id)
 and public.modulo_liberado(g.org,'oportunidades')
 and licitaflow_whatsapp.telefone(p.telefone) is not null
$$;
revoke all on function public.central_whatsapp_piloto_status(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_piloto_status(uuid,uuid,uuid,text,text) to service_role;

create function public.central_whatsapp_piloto_vincular(p_org uuid,p_empresa uuid,p_grupo text,p_instancia text,p_token text,p_sal text,p_usuarios jsonb,p_ativa boolean,p_revisao uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare a licitaflow_central.assistentes; id_c uuid; item jsonb; fs text[]; old_c uuid; g licitaflow_central.piloto_whatsapp_individual;
begin
 if p_ativa is distinct from true or jsonb_typeof(p_usuarios) is distinct from 'array'
   or jsonb_array_length(p_usuarios)<>1 or p_usuarios->0->>'painel' is not null then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('lf-wa-piloto:'||p_grupo,0));
 select * into g from licitaflow_central.piloto_whatsapp_individual
 where (grupo,org,empresa,instancia,revisao)=(p_grupo,p_org,p_empresa,p_instancia,p_revisao)
   and revogado is null and expira>now() for update;
 if not found or (p_usuarios->0->>'id')::uuid is distinct from g.usuario
    or p_usuarios->0->'ferramentas' is distinct from '["oportunidades"]'::jsonb
    or public.central_whatsapp_piloto_status(p_org,p_empresa,g.usuario,p_grupo,p_instancia) is null
 then return false; end if;
 select * into a from licitaflow_central.assistentes where org_id=p_org and empresa_id=p_empresa for update;
 if not found or not exists(select 1 from public.whatsapp_grupos where org_id=p_org and grupo_jid=p_grupo and status='criado') then return false;end if;
 select conector_id into old_c from licitaflow_central.rotas where grupo=p_grupo for update;
 if exists(select from licitaflow_central.rotas r where r.grupo=p_grupo and (r.central or r.org_id<>p_org or r.empresa_id<>p_empresa or not exists(select from licitaflow_central.conectores c where c.id=r.conector_id and c.piloto_whatsapp_revisao is not null))) then return false; end if; -- revínculo só após rollback da mesma empresa.
 if exists(select from licitaflow_central.conectores where grupo=p_grupo and revogado_em is null) then return false; end if;
 if old_c is not null then
   update licitaflow_central.conectores set revogado_em=now() where id=old_c and org_id=p_org and empresa_id=p_empresa;
   if not found then raise exception 'Vínculo de outra empresa';end if;
 end if;
 if p_ativa then
   if a.status<>'ativo' or a.proativas or public.consultora_acesso(p_grupo) is null or p_token !~ '^[0-9a-f]{64}$'
     or jsonb_array_length(p_usuarios) not between 1 and 100 then raise exception 'Vínculo inválido';end if;
   insert into licitaflow_central.conectores(assistente_id,org_id,empresa_id,instancia,grupo,segredo_sha256,expira_em,sal,piloto_whatsapp_revisao)
    values(a.id,p_org,p_empresa,p_instancia,p_grupo,sha256(convert_to(p_token,'UTF8')),g.expira,p_sal,g.revisao) returning id into id_c;
   for item in select * from jsonb_array_elements(p_usuarios) loop
     if not exists(select 1 from public.memberships m join public.profiles p on m.user_id=p.id where m.org_id=p_org and m.user_id=(item->>'id')::uuid and licitaflow_whatsapp.telefone(p.telefone) is not null) then raise exception 'Participante inválido';end if;
     fs:=array(select f from jsonb_array_elements_text(item->'ferramentas') f where f=any(a.ferramentas) and f in ('oportunidades','precos','pca'));
     if cardinality(fs)=0 then raise exception 'Sem ferramentas';end if;
     insert into licitaflow_central.participantes(conector_id,user_id,identificador_hash,ferramentas) values(id_c,(item->>'id')::uuid,item->>'hash',fs);
     if item->>'painel' is not null then
       insert into licitaflow_central.participantes(conector_id,user_id,identificador_hash,ferramentas,painel)
       values(id_c,(item->>'id')::uuid,item->>'painel',fs,true);
     end if;
   end loop;
 end if;
 insert into licitaflow_central.rotas(grupo,org_id,empresa_id,conector_id,central) values(p_grupo,p_org,p_empresa,id_c,p_ativa)
 on conflict(grupo) do update set central=excluded.central,conector_id=excluded.conector_id,atualizado=now()
 where not licitaflow_central.rotas.central and licitaflow_central.rotas.org_id=p_org and licitaflow_central.rotas.empresa_id=p_empresa
  and exists(select from licitaflow_central.conectores anterior where anterior.id=licitaflow_central.rotas.conector_id and anterior.piloto_whatsapp_revisao is not null);
 if not found then raise exception 'Rota preexistente preservada';end if;
 return true;
end $$;

create or replace function licitaflow_central.pode(c licitaflow_central.conectores,p_ator text,p_ferr text)
returns boolean language sql stable security definer set search_path='' as $$
 select case when c.piloto_whatsapp_revisao is not null then exists(
  select from licitaflow_central.piloto_whatsapp_individual g
  join licitaflow_central.rotas r on r.conector_id=c.id and r.central and r.org_id=g.org and r.empresa_id=g.empresa
  join licitaflow_central.participantes p on p.conector_id=c.id and p.user_id=g.usuario and p.identificador_hash=p_ator and not p.painel and p.revogado_em is null
  join licitaflow_central.assistentes a on a.id=c.assistente_id and a.org_id=c.org_id and a.empresa_id=c.empresa_id and a.status='ativo' and not a.proativas
  where (g.revisao,g.grupo,g.org,g.empresa,g.instancia)=(c.piloto_whatsapp_revisao,c.grupo,c.org_id,c.empresa_id,c.instancia)
    and p_ferr='oportunidades' and p_ferr=any(p.ferramentas) and p_ferr=any(a.ferramentas)
    and c.revogado_em is null and c.expira_em>now()
    and public.central_whatsapp_piloto_status(g.org,g.empresa,g.usuario,g.grupo,g.instancia) is not null
 ) else exists(
  select 1 from licitaflow_central.participantes p
  join public.memberships m on m.org_id=c.org_id and m.user_id=p.user_id
  join public.organizations o on o.id=m.org_id
  join licitaflow_central.limite_plano l on l.plano=o.plano and l.ferramenta=p_ferr
  join licitaflow_central.assistentes a on a.id=c.assistente_id and a.org_id=c.org_id and a.empresa_id=c.empresa_id
  where p.conector_id=c.id and p.identificador_hash=p_ator and p.revogado_em is null
    and p_ferr=any(p.ferramentas) and p_ferr=any(a.ferramentas)
    -- Somente consulta publica neste primeiro runtime: acao de escrita ou
    -- uma consulta restrita ainda exige validacao de todo o publico do grupo.
    and (p_ferr in ('oportunidades','precos') or (
      p_ferr='pca' and public.modulo_liberado(c.org_id,'recurso-contratacoes-futuras') and
      (not exists(select 1 from public.plataforma_modulos where id='analise-mercado') or public.modulo_liberado(c.org_id,'analise-mercado'))))
 ) end
$$;

create or replace function public.central_reservar_interacao(p_token text,p_evento text,p_ator text,p_ferramenta text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; a licitaflow_central.assistentes; k uuid; v_dia date;
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or p_evento is null or p_evento !~ '^[A-Za-z0-9_-]{4,128}$'
  or p_ator is null or p_ator !~ '^[a-f0-9]{64}$' then return null; end if;
 -- Serializa reservas/limite e faz a pausa aprovada no Master prevalecer.
 -- Mantém a cota compartilhada com a leitura privada do painel (inclusive para o piloto).
 select * into a from licitaflow_central.assistentes where id=c.assistente_id for update;
 if not found or (select id from licitaflow_central.conector(p_token)) is distinct from c.id
  or not licitaflow_central.pode(c,p_ator,p_ferramenta) then return null; end if;
 v_dia:=(now() at time zone 'America/Sao_Paulo')::date;
 if (select count(*) from licitaflow_central.interacoes i where i.assistente_id=a.id and i.dia_brasilia=v_dia)
   +(select count(*) from licitaflow_central.leituras_privadas_uso cp where cp.assistente_id=a.id and cp.dia=v_dia)>=(case when c.piloto_whatsapp_revisao is null then a.limite_diario else least(a.limite_diario,3) end) then return null; end if;
 insert into licitaflow_central.interacoes(assistente_id,org_id,empresa_id,conector_id,evento_entrada,ator_hash,ferramenta,dia_brasilia)
 values(a.id,c.org_id,c.empresa_id,c.id,p_evento,p_ator,p_ferramenta,v_dia)
 on conflict(conector_id,evento_entrada) do nothing returning id into k;
 return k;
end $$;

create or replace function public.central_rota(p_grupo text,p_org uuid,p_evento text,p_tipo text,p_numero text)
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
 if c.piloto_whatsapp_revisao is not null and not exists(select from licitaflow_central.piloto_whatsapp_individual g where g.revisao=c.piloto_whatsapp_revisao and public.central_whatsapp_piloto_status(g.org,g.empresa,g.usuario,g.grupo,g.instancia) is not null) then return jsonb_build_object('bloqueado',true);end if;
 select * into a from licitaflow_central.assistentes where id=c.assistente_id and status='ativo';
 if c.id is null or a.id is null or public.consultora_acesso(p_grupo) is null then return jsonb_build_object('bloqueado',true);end if;
 if p_tipo in ('pergunta','sessao','recibo') then
  select (array_agg(m.user_id))[1] into u from public.memberships m join public.profiles p on p.id=m.user_id where m.org_id=p_org
   and regexp_replace(licitaflow_whatsapp.telefone(p.telefone),'^(55[0-9]{2})9([0-9]{8})$','\1\2')=regexp_replace(p_numero,'^(55[0-9]{2})9([0-9]{8})$','\1\2')
   having count(*)=1;
  if u is null or not exists(select 1 from licitaflow_central.participantes where conector_id=c.id and user_id=u and not painel and revogado_em is null) then return jsonb_build_object('bloqueado',true);end if;
 end if;
 return jsonb_build_object('central',true,'sal',c.sal,'canal',c.id,'revisaoPiloto',c.piloto_whatsapp_revisao,'empresa',c.empresa_id,'usuario',u,'nome',a.nome,
 'tom',case when lower(a.personalidade) in ('formal','consultivo','objetivo') then lower(a.personalidade) else 'objetivo' end);
end $$;

create or replace function licitaflow_central.conector(p_token text)
returns licitaflow_central.conectores language sql stable security definer set search_path='' as $$
 select c from licitaflow_central.conectores c
 join licitaflow_central.assistentes a on a.id=c.assistente_id and a.org_id=c.org_id and a.empresa_id=c.empresa_id
 join public.empresas e on e.id=c.empresa_id and e.org_id=c.org_id
 join public.organizations o on o.id=c.org_id
 join public.whatsapp_grupos g on g.org_id=c.org_id and g.grupo_jid=c.grupo
 where p_token ~ '^[a-f0-9]{64}$' and c.segredo_sha256=sha256(convert_to(p_token,'UTF8'))
 and c.revogado_em is null and c.expira_em>now()
 and a.status='ativo' and e.ativa and not o.suspensa and o.plano<>'cancelado'
 and not public.teste_encerrado(o.id) and g.status='criado'
 and (c.piloto_whatsapp_revisao is null or exists(select from licitaflow_central.piloto_whatsapp_individual w
  where w.revisao=c.piloto_whatsapp_revisao and (w.org,w.empresa,w.grupo,w.instancia)=(c.org_id,c.empresa_id,c.grupo,c.instancia)
   and public.central_whatsapp_piloto_status(w.org,w.empresa,w.usuario,w.grupo,w.instancia) is not null))
$$;

revoke all on function public.central_whatsapp_piloto_vincular(uuid,uuid,text,text,text,text,jsonb,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_piloto_vincular(uuid,uuid,text,text,text,text,jsonb,boolean,uuid) to service_role;

-- O callback server-to-server usa service_role. Não altere o grant do RPC legado.
create function public.central_whatsapp_piloto_revalidar(p_token text,p_interacao uuid,p_revisao uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from licitaflow_central.conector(p_token) c
  where c.piloto_whatsapp_revisao=p_revisao and p_revisao is not null
   and public.central_revalidar_interacao(p_token,p_interacao))
$$;
revoke all on function public.central_whatsapp_piloto_revalidar(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_piloto_revalidar(text,uuid,uuid) to service_role;

create function public.master_central_whatsapp_piloto_painel(
 p_org uuid,p_empresa uuid,p_usuario uuid,p_grupo text,p_instancia text,p_operacao text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare g licitaflow_central.piloto_whatsapp_individual; c licitaflow_central.conectores; a licitaflow_central.assistentes;
begin
 if not coalesce(public.is_platform_admin(),false) or auth.uid() is null or coalesce(p_operacao,'') not in ('status','pausar','retomar') then return null;end if;
 if not exists(select from public.whatsapp_grupos w join public.empresas e on e.id=p_empresa and e.org_id=w.org_id and e.ativa
      where w.org_id=p_org and w.grupo_jid=p_grupo and w.status='criado') then return jsonb_build_object('estado','grupo_indisponivel'); end if;
 if p_operacao<>'status' then perform pg_advisory_xact_lock(hashtextextended('lf-wa-piloto:'||p_grupo,0));end if;
 select * into g from licitaflow_central.piloto_whatsapp_individual where (org,empresa,usuario,grupo,instancia)=(p_org,p_empresa,p_usuario,p_grupo,p_instancia);
 select * into a from licitaflow_central.assistentes where org_id=p_org and empresa_id=p_empresa;
 select k.* into c from licitaflow_central.conectores k join licitaflow_central.rotas r on r.conector_id=k.id
  where k.piloto_whatsapp_revisao=g.revisao and r.org_id=p_org and r.empresa_id=p_empresa and r.grupo=p_grupo;
 if p_operacao<>'status' then
  if not coalesce(c.id is not null and g.revogado is null and c.revogado_em is null and g.expira>now(),false) then return null;end if;
  update licitaflow_central.piloto_whatsapp_individual set pausado_em=case when p_operacao='pausar' then now() else null end where grupo=g.grupo and revisao=g.revisao returning * into g;
  if p_operacao='retomar' and (not coalesce(a.status='ativo' and not a.proativas and 'oportunidades'=any(a.ferramentas),false)
      or public.central_whatsapp_piloto_status(g.org,g.empresa,g.usuario,g.grupo,g.instancia) is null) then raise exception 'Retomada não autorizada';end if;
 end if;
 return jsonb_build_object(
   'estado',case when g.revisao is null then 'sem_autorizacao' when g.revogado is not null then 'revogado' when g.expira<=now() then 'expirado'
    when g.pausado_em is not null then 'pausado' when c.id is null then 'autorizado'
    when c.revogado_em is not null or not exists(select from licitaflow_central.rotas where conector_id=c.id and central)
     or not coalesce(a.status='ativo' and not a.proativas and 'oportunidades'=any(a.ferramentas),false)
     or public.central_whatsapp_piloto_status(g.org,g.empresa,g.usuario,g.grupo,g.instancia) is null then 'indisponivel' else 'vinculado' end,
   'assistenteConfigurado',coalesce(a.status='ativo' and not a.proativas and 'oportunidades'=any(a.ferramentas),false),
   'expiraEm',g.expira,
   'atividadeEm',(select max(i.criado_em) from licitaflow_central.interacoes i where i.conector_id=c.id and i.org_id=p_org and i.empresa_id=p_empresa),
   'entregaEm',(select max(r.evento_em) from licitaflow_central.recibos r where r.conector_id=c.id and r.tipo='entrega')
 );
end $$;
revoke all on function public.master_central_whatsapp_piloto_painel(uuid,uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.master_central_whatsapp_piloto_painel(uuid,uuid,uuid,text,text,text) to authenticated;
commit;
