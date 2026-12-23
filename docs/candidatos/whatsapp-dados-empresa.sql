-- CANDIDATO. Não colocar em supabase/migrations: depende de piloto-whatsapp-individual.sql.
-- Permite ao assistente do grupo individual responder sobre certidões, agenda, processos e finanças.
-- Não libera nada sozinho: cada assunto nasce desligado e só o Master liga, por pessoa e empresa.
-- Os nomes das empresas da própria conta respondem a quem é membro dela, como na tela Empresas.
-- A contagem de empresas da plataforma responde apenas a quem é administrador da plataforma.
begin;

create table licitaflow_central.whatsapp_dados_permitidos (
 org uuid not null references public.organizations(id) on delete cascade,
 empresa uuid not null references public.empresas(id) on delete cascade,
 usuario uuid not null references auth.users(id) on delete cascade,
 assunto text not null check(assunto in ('certidoes','agenda','processos','projecoes')),
 autorizado boolean not null,
 administrador uuid not null,
 atualizado timestamptz not null default now(),
 primary key(org,empresa,usuario,assunto)
);
alter table licitaflow_central.whatsapp_dados_permitidos enable row level security;
revoke all on licitaflow_central.whatsapp_dados_permitidos from public,anon,authenticated,service_role;

-- O que a própria conta permite: vínculo da pessoa, módulo do plano e, em finanças, dono ou administrador.
create function licitaflow_central.whatsapp_dado_disponivel(p_org uuid,p_empresa uuid,p_usuario uuid,p_assunto text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select from public.memberships m
  join public.organizations o on o.id=m.org_id and not o.suspensa and o.plano<>'cancelado'
  join public.empresas e on e.id=p_empresa and e.org_id=m.org_id and e.ativa
  where m.org_id=p_org and m.user_id=p_usuario and not public.teste_encerrado(o.id)
   and case p_assunto
    when 'certidoes' then public.modulo_liberado(o.id,'documentos')
    when 'agenda' then public.modulo_liberado(o.id,'prazos')
    when 'processos' then public.modulo_liberado(o.id,'processos')
    when 'projecoes' then m.papel in ('owner','admin') and public.modulo_liberado(o.id,'financeiro')
    else false end)
$$;
revoke all on function licitaflow_central.whatsapp_dado_disponivel(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

-- Sem assunto, só lista. Com assunto, liga ou desliga e devolve a lista atualizada.
create function public.master_central_whatsapp_dados(
 p_org uuid,p_empresa uuid,p_usuario uuid,p_assunto text default null,p_autorizado boolean default null
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(public.is_platform_admin(),false) or auth.uid() is null then return null; end if;
 if not exists(select from public.memberships where org_id=p_org and user_id=p_usuario)
  or not exists(select from public.empresas where id=p_empresa and org_id=p_org) then return null; end if;
 if p_assunto is not null then
  if p_autorizado is null or p_assunto not in ('certidoes','agenda','processos','projecoes') then return null; end if;
  if p_autorizado and not licitaflow_central.whatsapp_dado_disponivel(p_org,p_empresa,p_usuario,p_assunto) then return null; end if;
  insert into licitaflow_central.whatsapp_dados_permitidos(org,empresa,usuario,assunto,autorizado,administrador)
  values(p_org,p_empresa,p_usuario,p_assunto,p_autorizado,auth.uid())
  on conflict(org,empresa,usuario,assunto) do update
   set autorizado=excluded.autorizado,administrador=excluded.administrador,atualizado=now();
  insert into licitaflow_central.politica_log(administrador,empresa,plano,usuario,ferramenta,autorizado)
  select auth.uid(),p_empresa,o.plano,p_usuario,'whatsapp:'||p_assunto,p_autorizado from public.organizations o where o.id=p_org;
 end if;
 return (select jsonb_agg(jsonb_build_object('assunto',a.id,'autorizado',coalesce(d.autorizado,false),
   'disponivel',licitaflow_central.whatsapp_dado_disponivel(p_org,p_empresa,p_usuario,a.id)) order by a.ordem)
  from (values('certidoes',1),('agenda',2),('processos',3),('projecoes',4)) a(id,ordem)
  left join licitaflow_central.whatsapp_dados_permitidos d
   on (d.org,d.empresa,d.usuario,d.assunto)=(p_org,p_empresa,p_usuario,a.id));
end $$;
revoke all on function public.master_central_whatsapp_dados(uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.master_central_whatsapp_dados(uuid,uuid,uuid,text,boolean) to authenticated;

-- Leitura do servidor, presa à pergunta em andamento. Empresa e pessoa vêm da autorização do Master,
-- nunca da mensagem. A cota já foi contada quando a pergunta foi reservada.
create function public.central_whatsapp_dados(p_token text,p_interacao uuid,p_assunto text,p_filtro text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare g licitaflow_central.piloto_whatsapp_individual; r jsonb; v jsonb; v_inicio timestamptz; v_fim timestamptz;
 v_dia date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if not coalesce(public.central_revalidar_interacao(p_token,p_interacao),false) then return null; end if;
 select w.* into g from licitaflow_central.conector(p_token) c
  join licitaflow_central.interacoes i on i.id=p_interacao and i.conector_id=c.id
  join licitaflow_central.piloto_whatsapp_individual w on w.revisao=c.piloto_whatsapp_revisao
   and (w.org,w.empresa,w.grupo,w.instancia)=(c.org_id,c.empresa_id,c.grupo,c.instancia)
  join licitaflow_central.participantes p on p.conector_id=c.id and p.user_id=w.usuario
   and p.identificador_hash=i.ator_hash and not p.painel and p.revogado_em is null
  where i.criado_em>now()-interval '2 minutes';
 if g.grupo is null then return null; end if;

 if p_assunto='plataforma' then
  if not exists(select from public.platform_admins where user_id=g.usuario) then return jsonb_build_object('estado','nao_liberado'); end if;
  -- Mesmas contas da Visão geral do Master.
  return jsonb_build_object('estado','consultado','assunto',p_assunto,
   'organizacoes',(select count(*) from public.organizations),
   'empresas',(select count(*) from public.empresas),
   'usuarios',(select count(*) from auth.users),
   'pagantes',(select count(*) from public.organizations where not suspensa
     and plano in (select id from public.plataforma_planos where mensal_centavos>0)),
   'em_teste',(select count(*) from public.organizations where plano='trial' and trial_ate>=current_date and not suspensa),
   'suspensas',(select count(*) from public.organizations where suspensa));
 end if;

 if p_assunto='empresas' then
  if not exists(select from public.memberships where org_id=g.org and user_id=g.usuario) then return jsonb_build_object('estado','nao_liberado'); end if;
  return jsonb_build_object('estado','consultado','assunto',p_assunto,
   'total',(select count(*) from public.empresas where org_id=g.org and ativa),
   'lista',(select coalesce(jsonb_agg(jsonb_build_object('nome',l.razao_social,'deste_grupo',l.id=g.empresa) order by (l.id=g.empresa) desc,l.razao_social,l.id),'[]'::jsonb)
    from (select id,left(razao_social,120) razao_social from public.empresas where org_id=g.org and ativa
     order by (id=g.empresa) desc,razao_social,id limit 8) l),
   'plataforma',case when exists(select from public.platform_admins where user_id=g.usuario) then (select count(*) from public.empresas) end);
 end if;

 if not coalesce((select d.autorizado from licitaflow_central.whatsapp_dados_permitidos d
    where (d.org,d.empresa,d.usuario,d.assunto)=(g.org,g.empresa,g.usuario,p_assunto)),false)
  or not licitaflow_central.whatsapp_dado_disponivel(g.org,g.empresa,g.usuario,p_assunto)
  then return jsonb_build_object('estado','nao_liberado'); end if;

 if p_assunto='certidoes' then
  if coalesce(p_filtro,'todas') not in ('todas','vencidas','a_vencer','sem_validade') then return null; end if;
  with x as (
   select d.id,left(d.nome,120) nome,d.validade from public.documentos d
   where d.org_id=g.org and d.empresa_id=g.empresa and d.categoria='certidao' and d.processo_id is null
    and coalesce(d.tipo,'') not in ('modelo_padronizado','identidade_proposta')
    and case coalesce(p_filtro,'todas') when 'vencidas' then d.validade<v_dia
     when 'a_vencer' then d.validade between v_dia and v_dia+15 when 'sem_validade' then d.validade is null else true end
  )
  select jsonb_build_object('total',(select count(*) from x),'lista',(select coalesce(jsonb_agg(
    jsonb_build_object('nome',l.nome,'validade',l.validade) order by l.validade nulls last,l.id),'[]'::jsonb)
   from (select * from x order by validade nulls last,id limit 8) l)) into r;
 elsif p_assunto='agenda' then
  if coalesce(p_filtro,'proximos_7') not in ('hoje','amanha','proximos_7') then return null; end if;
  v_inicio:=(v_dia+case when p_filtro='amanha' then 1 else 0 end)::timestamp at time zone 'America/Sao_Paulo';
  v_fim:=(v_dia+case coalesce(p_filtro,'proximos_7') when 'hoje' then 1 when 'amanha' then 2 else 7 end)::timestamp at time zone 'America/Sao_Paulo';
  with ps as (
   select p.id,p.processo_id,p.tipo,left(p.titulo,120) titulo,p.data_hora quando,p.concluido from public.prazos p
   where p.org_id=g.org and p.empresa_id=g.empresa and p.contrato_id is null and p.tipo<>'certidao'
    and (p.processo_id is null or exists(select from public.processos pr
      where pr.id=p.processo_id and pr.org_id=g.org and pr.empresa_id=g.empresa))
  ), x as (
   select 'p:'||p.id k,p.titulo,p.quando from ps p where not p.concluido and p.quando>=v_inicio and p.quando<v_fim
   union all
   select 's:'||pr.id,left(pr.objeto,120),pr.data_abertura from public.processos pr
   where pr.org_id=g.org and pr.empresa_id=g.empresa and pr.arquivado_em is null
    and pr.data_abertura>=v_inicio and pr.data_abertura<v_fim
    and not exists(select from ps p where p.tipo='sessao' and p.processo_id=pr.id)
  )
  select jsonb_build_object('total',(select count(*) from x),'lista',(select coalesce(jsonb_agg(
    jsonb_build_object('titulo',l.titulo,'quando',l.quando) order by l.quando,l.k),'[]'::jsonb)
   from (select * from x order by quando,k limit 8) l)) into r;
 elsif p_assunto='processos' then
  if coalesce(p_filtro,'ativos') not in ('ativos','parados','proposta','disputa','habilitacao','recurso') then return null; end if;
  with x as (
   select pr.id,left(pr.objeto,120) titulo,pr.etapa,pr.updated_at,
    case when pr.etapa in ('captacao','analise','proposta') then pr.data_limite_proposta
     when pr.etapa='disputa' then pr.data_abertura end limite
   from public.processos pr
   where pr.org_id=g.org and pr.empresa_id=g.empresa and pr.arquivado_em is null
    and pr.etapa in ('captacao','analise','proposta','disputa','habilitacao','recurso')
    and (coalesce(p_filtro,'ativos')='ativos' or (p_filtro='parados' and pr.updated_at<now()-interval '7 days') or pr.etapa=p_filtro)
  )
  select jsonb_build_object('total',(select count(*) from x),
   'etapas',(select coalesce(jsonb_object_agg(e.etapa,e.n),'{}'::jsonb) from (select etapa,count(*) n from x group by etapa) e),
   'lista',(select coalesce(jsonb_agg(jsonb_build_object('titulo',l.titulo,'etapa',l.etapa,'limite',l.limite)
      order by l.limite nulls last,l.updated_at desc,l.id),'[]'::jsonb)
     from (select * from x order by limite nulls last,updated_at desc,id limit 6) l)) into r;
 elsif p_assunto='projecoes' then
  v:=licitaflow_central.financeiro_empresa(g.org,'America/Sao_Paulo',g.empresa);
  if v is null then return null; end if;
  r:=jsonb_build_object('faturado',v->'faturado','recebido',v->'recebido','previsto',v->'previsto','atrasado',v->'atrasado');
 else return null; end if;
 return jsonb_build_object('estado','consultado','assunto',p_assunto,'filtro',p_filtro,'hoje',v_dia)||r;
end $$;
revoke all on function public.central_whatsapp_dados(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.central_whatsapp_dados(text,uuid,text,text) to service_role;

-- O portal pedido ("no Comprasnet") acompanha a conversa, como os outros filtros públicos.
do $$
declare v text:=pg_get_functiondef('licitaflow_central.filtros_memoria(text,jsonb)'::regprocedure);
 antes text:=' when ''requer_termo'' then';
begin
 if (length(v)-length(replace(v,antes,'')))<>length(antes) then raise exception 'Memória diferente da esperada'; end if;
 execute replace(v,antes,' when ''portal'' then f=''oportunidades'' and v #>> ''{}'' in (''comprasnet'',''pcp'',''licitacoes-e'',''licitanet'',''bll'',''bnc'',''bbmnet'',''licitardigital'',''banrisul'')'||chr(10)||antes);
end $$;

commit;
