begin;
-- Project reference is a non-secret opaque pin, not proof of billing status.
create table licitaflow_central.cota_gratuita_projeto(
 id boolean primary key default true check(id),
 projeto_ref text not null check(projeto_ref ~ '^[a-zA-Z0-9_-]{12,128}$')
);
create table licitaflow_central.cota_gratuita_modelos(
 modelo text primary key check(modelo in ('gemini-3.8-flash','gemini-3.5-flash-lite')),
 rpm int not null check(rpm between 1 and 1000),
 tpm int not null check(tpm between 1 and 10000000),
 rpd int not null check(rpd between 1 and 100000),
 simultaneas int not null check(simultaneas between 1 and 30),
 ativa boolean not null default false,
 principal boolean not null default false,
 bloqueada_ate timestamptz
);
create unique index cota_gratuita_so_um_principal on licitaflow_central.cota_gratuita_modelos(principal) where principal;
create table licitaflow_central.cota_gratuita_tentativas(
 id uuid primary key default gen_random_uuid(),
 interacao_id uuid not null,
 org_id uuid not null,
 modelo text not null references licitaflow_central.cota_gratuita_modelos(modelo),
 tentativa int not null check(tentativa between 1 and 2),
 tokens_entrada int not null check(tokens_entrada between 1 and 10000000),
 admitida_em timestamptz not null, expira_em timestamptz not null,
 concluida_em timestamptz, http_status int check(http_status between 100 and 599),
 unique(interacao_id,tentativa)
);
create index cota_gratuita_janela on licitaflow_central.cota_gratuita_tentativas(admitida_em);
create table licitaflow_central.cota_gratuita_espera(
 org_id uuid primary key, interacao_id uuid not null,
 criada_em timestamptz not null
);
alter table licitaflow_central.cota_gratuita_projeto enable row level security;
alter table licitaflow_central.cota_gratuita_modelos enable row level security;
alter table licitaflow_central.cota_gratuita_tentativas enable row level security;
alter table licitaflow_central.cota_gratuita_espera enable row level security;
revoke all on licitaflow_central.cota_gratuita_projeto,licitaflow_central.cota_gratuita_modelos,
 licitaflow_central.cota_gratuita_tentativas,licitaflow_central.cota_gratuita_espera from public,anon,authenticated,service_role;

create function public.master_central_cota_gratuita_configurar(p_projeto_ref text,p_modelo text,p_rpm int,p_tpm int,p_rpd int,p_simultaneas int,p_ativa boolean,p_principal boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare p licitaflow_central.cota_gratuita_projeto;
begin
 if auth.uid() is null or not public.is_platform_admin() then raise exception 'Acesso restrito ao Master' using errcode='42501'; end if;
 if coalesce(p_projeto_ref,'') !~ '^[a-zA-Z0-9_-]{12,128}$' or coalesce(p_modelo,'') not in ('gemini-3.8-flash','gemini-3.5-flash-lite')
   or not coalesce(p_rpm between 1 and 1000 and p_tpm between 1 and 10000000
   and p_rpd between 1 and 100000 and p_simultaneas between 1 and 30,false)
   or p_ativa is null or p_principal is null then return false; end if;
 insert into licitaflow_central.cota_gratuita_projeto(id,projeto_ref) values(true,p_projeto_ref) on conflict do nothing;
 select * into p from licitaflow_central.cota_gratuita_projeto where id for update;
 if p.projeto_ref is distinct from p_projeto_ref then return false; end if;
 if p_principal and p_ativa then update licitaflow_central.cota_gratuita_modelos set principal=false where principal and modelo<>p_modelo; end if;
 insert into licitaflow_central.cota_gratuita_modelos(modelo,rpm,tpm,rpd,simultaneas,ativa,principal)
 values(p_modelo,p_rpm,p_tpm,p_rpd,p_simultaneas,p_ativa,p_principal and p_ativa)
 on conflict(modelo) do update set rpm=excluded.rpm,tpm=excluded.tpm,rpd=excluded.rpd,
  simultaneas=excluded.simultaneas,ativa=excluded.ativa,principal=excluded.principal;
 return true;
end $$;

create function licitaflow_central.cota_gratuita_org(p_token text,p_interacao uuid)
returns uuid language sql stable security definer set search_path='' as $$
 select c.org_id from licitaflow_central.conector(p_token) c
 join licitaflow_central.interacoes i on i.id=p_interacao and i.conector_id=c.id
   and i.org_id=c.org_id and i.empresa_id=c.empresa_id and i.assistente_id=c.assistente_id
 join licitaflow_central.turnos_motor t on t.interacao_id=i.id
 join licitaflow_central.marcos m on m.interacao_id=i.id and m.fase='processada'
 where i.criado_em>now()-interval '2 minutes' and public.ia_gemini_liberado(c.org_id,'agentes')
 and licitaflow_central.pode(c,i.ator_hash,i.ferramenta)
$$;

create function public.central_modelos_gratuitos(p_token text,p_interacao uuid,p_projeto_ref text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('modelo',m.modelo,'principal',m.principal)
   order by m.principal desc,m.modelo),'[]'::jsonb)
 from licitaflow_central.cota_gratuita_modelos m,licitaflow_central.cota_gratuita_projeto p
 where p.projeto_ref=p_projeto_ref and m.ativa and licitaflow_central.cota_gratuita_org(p_token,p_interacao) is not null
$$;

create function licitaflow_central.cota_gratuita_janelas(v_em timestamptz,v_modelo text default null)
returns table(rpm bigint,tpm bigint,rpd bigint,simultaneas bigint) language sql stable security definer set search_path='' as $$
 select count(*) filter(where t.admitida_em>v_em-interval '60 seconds'),
  coalesce(sum(t.tokens_entrada) filter(where t.admitida_em>v_em-interval '60 seconds'),0),
  count(*) filter(where t.admitida_em>=date_trunc('day',v_em,'America/Los_Angeles')),
  count(*) filter(where (t.concluida_em is null or t.http_status is null) and t.expira_em>v_em)
 from licitaflow_central.cota_gratuita_tentativas t
 where t.admitida_em>=least(date_trunc('day',v_em,'America/Los_Angeles'),v_em-interval '60 seconds')
  and (v_modelo is null or t.modelo=v_modelo)
$$;

create function public.central_reservar_cota_gratuita(p_token text,p_interacao uuid,p_projeto_ref text,p_modelo text,p_tokens_entrada int,p_tentativa int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid; p licitaflow_central.cota_gratuita_projeto; cfg licitaflow_central.cota_gratuita_modelos;
 limites record; g record; m record; v timestamptz; r uuid; vez uuid; aguarde timestamptz;
 negar constant jsonb:='{"estado":"indisponivel"}';
begin
 if not coalesce(p_tokens_entrada between 1 and 10000000 and p_tentativa between 1 and 2,false) then return negar; end if;
 u:=licitaflow_central.cota_gratuita_org(p_token,p_interacao);
 if u is null then return negar; end if;
 select * into p from licitaflow_central.cota_gratuita_projeto where id and projeto_ref=p_projeto_ref for update;
 if not found then return negar; end if;
 select * into cfg from licitaflow_central.cota_gratuita_modelos c where c.modelo=p_modelo and c.ativa;
 if not found or not exists(select 1 from licitaflow_central.cota_modelo c where c.interacao_id=p_interacao
     and c.org_id=u and c.provedor='google') then return negar; end if;
 if exists(select 1 from licitaflow_central.cota_gratuita_tentativas t where t.interacao_id=p_interacao and t.tentativa=p_tentativa)
   or (p_tentativa=2 and not exists(select 1 from licitaflow_central.cota_gratuita_tentativas t where t.interacao_id=p_interacao
      and t.tentativa=1 and t.http_status in (429,503))) then return negar; end if;
 select min(rpm) rpm,min(tpm) tpm,min(rpd) rpd,min(simultaneas) simultaneas into limites
   from licitaflow_central.cota_gratuita_modelos where ativa;
 if p_tokens_entrada>least(cfg.tpm,limites.tpm) then return negar; end if;
 v:=clock_timestamp();
 -- Metadata only; old admissions cannot be replayed (interactions expire in 2 minutes).
 delete from licitaflow_central.cota_gratuita_tentativas
  where id in (select id from licitaflow_central.cota_gratuita_tentativas
    where admitida_em<=v-interval '48 hours' order by admitida_em limit 256);
 delete from licitaflow_central.cota_gratuita_espera where criada_em<=v-interval '8 seconds';
 if cfg.bloqueada_ate>v then return jsonb_build_object('estado','aguardar','tentar_em',cfg.bloqueada_ate); end if;
 select * into g from licitaflow_central.cota_gratuita_janelas(v);
 select * into m from licitaflow_central.cota_gratuita_janelas(v,p_modelo);
 if g.rpd>=limites.rpd or m.rpd>=cfg.rpd then return jsonb_build_object('estado','aguardar','tentar_em',
      (((v at time zone 'America/Los_Angeles')::date+1)::timestamp at time zone 'America/Los_Angeles')); end if;
 if g.rpm>=limites.rpm or m.rpm>=cfg.rpm or g.tpm+p_tokens_entrada>limites.tpm or m.tpm+p_tokens_entrada>cfg.tpm then
   select min(t.admitida_em)+interval '60 seconds' into aguarde from licitaflow_central.cota_gratuita_tentativas t
    where t.admitida_em>v-interval '60 seconds';
   return jsonb_build_object('estado','aguardar','tentar_em',aguarde);
 end if;
 -- FIFO provisoria por organizacao: um ticket de oito segundos, sem prompt nem worker.
 insert into licitaflow_central.cota_gratuita_espera(org_id,interacao_id,criada_em) values(u,p_interacao,v) on conflict do nothing;
 select e.org_id into vez from licitaflow_central.cota_gratuita_espera e
 where not exists(select 1 from licitaflow_central.cota_gratuita_tentativas t where t.org_id=e.org_id
   and t.admitida_em>v-interval '60 seconds' and (t.concluida_em is null or t.http_status is null) and t.expira_em>v)
 order by e.criada_em,e.org_id limit 1;
 if g.simultaneas>=limites.simultaneas or m.simultaneas>=cfg.simultaneas or vez<>u
   or exists(select 1 from licitaflow_central.cota_gratuita_tentativas t where t.org_id=u and t.admitida_em>v-interval '60 seconds'
       and (t.concluida_em is null or t.http_status is null) and t.expira_em>v)
   then return jsonb_build_object('estado','aguardar','tentar_em',v+interval '1 second'); end if;
 if licitaflow_central.cota_gratuita_org(p_token,p_interacao) is distinct from u then return negar; end if;
 insert into licitaflow_central.cota_gratuita_tentativas(interacao_id,org_id,modelo,tentativa,tokens_entrada,admitida_em,expira_em)
 values(p_interacao,u,p_modelo,p_tentativa,p_tokens_entrada,v,v+interval '60 seconds') returning id into r;
 delete from licitaflow_central.cota_gratuita_espera where org_id=u;
 return jsonb_build_object('estado','reservado','reserva',r,'expira_em',v+interval '60 seconds');
end $$;

create function public.central_finalizar_cota_gratuita(p_token text,p_interacao uuid,p_reserva uuid,p_http int,p_espera_segundos int default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; v timestamptz; segundos int; model_ref text;
begin
 if p_http is not null and p_http not between 100 and 599 then return false; end if;
 select * into c from licitaflow_central.conector(p_token);
 if not found or not exists(select 1 from licitaflow_central.interacoes i where i.id=p_interacao and i.conector_id=c.id
    and i.org_id=c.org_id and i.empresa_id=c.empresa_id and i.assistente_id=c.assistente_id) then return false; end if;
 perform id from licitaflow_central.cota_gratuita_projeto where id for update;
 v:=clock_timestamp();
 update licitaflow_central.cota_gratuita_tentativas t set concluida_em=v,http_status=p_http
 where t.id=p_reserva and t.interacao_id=p_interacao and t.org_id=c.org_id and t.concluida_em is null
  and t.admitida_em>v-interval '10 minutes' returning t.modelo into model_ref;
 if not found then return false; end if;
 if p_http in (429,503) then
  segundos:=greatest(case when p_http=429 then 60 else 15 end,least(coalesce(p_espera_segundos,0),86400));
  update licitaflow_central.cota_gratuita_modelos set bloqueada_ate=greatest(bloqueada_ate,v+make_interval(secs=>segundos)) where modelo=model_ref;
 end if;
 return true;
end $$;

create function public.master_central_cota_gratuita_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p licitaflow_central.cota_gratuita_projeto; v timestamptz:=now(); lm record; u record; lista jsonb; descanso timestamptz;
begin
 if auth.uid() is null or not public.is_platform_admin() then raise exception 'Acesso restrito ao Master' using errcode='42501'; end if;
 select * into p from licitaflow_central.cota_gratuita_projeto where id;
 select min(rpm) rpm,min(tpm) tpm,min(rpd) rpd,min(simultaneas) simultaneas into lm from licitaflow_central.cota_gratuita_modelos where ativa;
 select * into u from licitaflow_central.cota_gratuita_janelas(v);
 select case when bool_and(coalesce(bloqueada_ate>v,false)) then min(bloqueada_ate) end into descanso
  from licitaflow_central.cota_gratuita_modelos where ativa;
 select coalesce(jsonb_agg(jsonb_build_object('modelo',m.modelo,'ativa',m.ativa,'principal',m.principal,'rpm',m.rpm,'tpm',m.tpm,'rpd',m.rpd,'simultaneas',m.simultaneas,
   'bloqueada_ate',case when m.bloqueada_ate>v then m.bloqueada_ate end,'limites',jsonb_build_object('rpm',m.rpm,'tpm',m.tpm,'rpd',m.rpd,'simultaneas',m.simultaneas),'uso',to_jsonb(uso)) order by m.principal desc,m.modelo),'[]'::jsonb)
 into lista from licitaflow_central.cota_gratuita_modelos m cross join lateral licitaflow_central.cota_gratuita_janelas(v,m.modelo) uso;
 return jsonb_build_object('configurada',p.id is not null,'projeto_ref',p.projeto_ref,'ativa',lm.rpm is not null,'modelo',lista->0->>'modelo','modelos',lista,
   'limites',to_jsonb(lm),'uso',to_jsonb(u),'bloqueada_ate',descanso,
   'reinicia_dia_em',(((v at time zone 'America/Los_Angeles')::date+1)::timestamp at time zone 'America/Los_Angeles'));
end $$;

revoke all on function licitaflow_central.cota_gratuita_org(text,uuid),licitaflow_central.cota_gratuita_janelas(timestamptz,text),
 public.master_central_cota_gratuita_configurar(text,text,int,int,int,int,boolean,boolean),public.master_central_cota_gratuita_status(),
 public.central_modelos_gratuitos(text,uuid,text),public.central_reservar_cota_gratuita(text,uuid,text,text,int,int),
 public.central_finalizar_cota_gratuita(text,uuid,uuid,int,int) from public,anon,authenticated,service_role;
grant execute on function public.master_central_cota_gratuita_configurar(text,text,int,int,int,int,boolean,boolean),
 public.master_central_cota_gratuita_status() to authenticated;
grant execute on function public.central_modelos_gratuitos(text,uuid,text),public.central_reservar_cota_gratuita(text,uuid,text,text,int,int),
 public.central_finalizar_cota_gratuita(text,uuid,uuid,int,int) to anon;
commit;