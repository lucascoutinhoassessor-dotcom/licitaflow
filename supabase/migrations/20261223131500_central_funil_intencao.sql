-- Candidato independente: operação manual do painel, sem dados de modelo ou de WhatsApp.
begin;
create table licitaflow_central.funil_escrita_pessoa (
 assistente_id uuid not null, org_id uuid not null, empresa_id uuid not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 autorizado boolean not null default false,
 primary key (assistente_id,user_id),
 foreign key(assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id)
);
create table licitaflow_central.funil_intencoes (
 id uuid primary key default gen_random_uuid(),
 assistente_id uuid not null, org_id uuid not null, empresa_id uuid not null, ator uuid not null,
 sugestao_id bigint not null, controle text not null,
 fonte_hash bytea not null check(octet_length(fonte_hash)=32),
 expira_em timestamptz not null,
 estado text not null default 'previa' check(estado in ('previa','negada','expirada','descartada','adicionada','ja_existia')),
 processo_id uuid,
 foreign key(assistente_id,org_id,empresa_id) references licitaflow_central.assistentes(id,org_id,empresa_id),
 check ((estado in ('adicionada','ja_existia')) = (processo_id is not null))
);
create index central_funil_intencoes_abertas on licitaflow_central.funil_intencoes(assistente_id,ator,expira_em) where estado='previa';
create table licitaflow_central.funil_escrita_auditoria (
 intencao_id uuid not null references licitaflow_central.funil_intencoes(id),
 estado text not null check(estado in ('previa','negada','expirada','descartada','adicionada','ja_existia')),
 em timestamptz not null default clock_timestamp(),
 primary key(intencao_id,estado)
);
alter table licitaflow_central.funil_escrita_pessoa enable row level security;
alter table licitaflow_central.funil_intencoes enable row level security;
alter table licitaflow_central.funil_escrita_auditoria enable row level security;
revoke all on licitaflow_central.funil_escrita_pessoa,licitaflow_central.funil_intencoes,
 licitaflow_central.funil_escrita_auditoria from public,anon,authenticated,service_role;

create function licitaflow_central.funil_escopo(p_org uuid,p_empresa uuid)
returns uuid language plpgsql set search_path='' as $$
declare a uuid; u uuid:=auth.uid();
begin
 if u is null then return null; end if;
 select a0.id into a from licitaflow_central.assistentes a0
 join public.memberships m on m.org_id=a0.org_id and m.user_id=u and m.papel in ('owner','admin','membro')
 join public.empresas e on e.id=a0.empresa_id and e.org_id=a0.org_id and e.ativa
 join public.organizations o on o.id=e.org_id and not o.suspensa and o.plano<>'cancelado'
 join licitaflow_central.limite_plano pl on pl.plano=o.plano and pl.ferramenta='adicionar_funil'
 join licitaflow_central.funil_escrita_pessoa g on (g.assistente_id,g.org_id,g.empresa_id)=(a0.id,a0.org_id,a0.empresa_id)
   and g.user_id=u and g.autorizado
 where a0.org_id=p_org and a0.empresa_id=p_empresa and a0.status='ativo' and 'adicionar_funil'=any(a0.ferramentas)
   and public.modulo_liberado(o.id,'processos') is true and public.modulo_liberado(o.id,'oportunidades') is true
   and public.teste_encerrado(o.id) is false
 for update of a0 for share of m,e,o,pl,g;
 return a;
end $$;

-- Revalida no índice canônico local e devolve dados exclusivamente de servidor.
create function licitaflow_central.funil_fonte(p_org uuid,p_empresa uuid,p_sugestao bigint)
returns jsonb language plpgsql set search_path='' as $$
declare s public.radar_sugestoes; f public.oportunidades_indice; existente public.processos;
begin
 select * into s from public.radar_sugestoes where id=p_sugestao and org_id=p_org and empresa_id=p_empresa
   and status in ('nova','adicionada') and arquivado_em is null for update;
 if s.id is null or s.controle !~ '^\d{14}-1-\d{1,9}/\d{4}$' then return null; end if;
 select * into f from public.oportunidades_indice where controle=s.controle and situacao=1
   and encerramento>clock_timestamp() and nullif(btrim(objeto),'') is not null
   and compra->>'numeroControlePNCP'=s.controle and compra->>'modalidadeId'=modalidade::text for share;
 if f.controle is null then return null; end if;
 select * into existente from public.processos where empresa_id=p_empresa and pncp_controle=s.controle for update;
 if (existente.id is not null and (existente.org_id<>p_org or existente.arquivado_em is not null))
   or licitaflow_radar.na_lixeira(p_empresa,s.controle) then return null; end if;
 if s.status='adicionada' and (existente.id is null or s.processo_id is distinct from existente.id) then return null; end if;
 s.objeto:=f.objeto; s.orgao:=f.orgao_nome; s.uf:=f.uf; s.valor:=f.valor;
 s.compra:=f.compra; s.publicacao:=f.publicacao; s.encerramento:=f.encerramento;
 return jsonb_build_object('controle',s.controle,'objeto',left(f.objeto,160),'encerramento',f.encerramento,
   'dados',licitaflow_radar.dados_processo(s)||jsonb_build_object('orgao_cnpj',f.orgao_cnpj));
end $$;

create function public.central_funil_prever(p_org uuid,p_empresa uuid,p_sugestao bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid; f jsonb; i uuid; vence timestamptz; u uuid:=auth.uid();
begin
 a:=licitaflow_central.funil_escopo(p_org,p_empresa);
 if a is null or p_sugestao is null then return jsonb_build_object('estado','negada'); end if;
 f:=licitaflow_central.funil_fonte(p_org,p_empresa,p_sugestao);
 if f is null then return jsonb_build_object('estado','fonte_nao_confirmada'); end if;
 if (select count(*) from licitaflow_central.funil_intencoes x where x.assistente_id=a and x.ator=u
      and x.estado='previa' and x.expira_em>clock_timestamp())>=5 then return jsonb_build_object('estado','limite'); end if;
 vence:=least(clock_timestamp()+interval '5 minutes',(f->>'encerramento')::timestamptz);
 insert into licitaflow_central.funil_intencoes(assistente_id,org_id,empresa_id,ator,sugestao_id,controle,fonte_hash,expira_em)
 values(a,p_org,p_empresa,u,p_sugestao,f->>'controle',sha256(convert_to(f::text,'UTF8')),vence) returning id into i;
 insert into licitaflow_central.funil_escrita_auditoria(intencao_id,estado) values(i,'previa');
 return (f-'dados')||jsonb_build_object('estado','previa','intencao_id',i,'empresa_id',p_empresa,'expira_em',vence);
end $$;

create function public.central_funil_confirmar(p_org uuid,p_empresa uuid,p_intencao uuid,p_confirmar boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid; i licitaflow_central.funil_intencoes; f jsonb; r jsonb; p uuid; final text;
begin
 if auth.uid() is null or p_confirmar is distinct from true then return jsonb_build_object('estado','negada'); end if;
 select * into i from licitaflow_central.funil_intencoes x where x.id=p_intencao and x.ator=auth.uid()
   and (x.org_id,x.empresa_id)=(p_org,p_empresa) for update;
 if i.id is null then return jsonb_build_object('estado','negada'); end if;
 if i.estado in ('negada','expirada','descartada') then return jsonb_build_object('estado',i.estado); end if;
 a:=licitaflow_central.funil_escopo(p_org,p_empresa);
 if i.estado in ('adicionada','ja_existia') then
   if a=i.assistente_id and exists(select 1 from public.processos x where x.id=i.processo_id and x.org_id=p_org and x.empresa_id=p_empresa
      and x.pncp_controle=i.controle and x.arquivado_em is null)
   then return jsonb_build_object('estado',i.estado,'processo_id',i.processo_id,'repetida',true); end if;
   return jsonb_build_object('estado','negada');
 end if;
 if a is distinct from i.assistente_id then final:='negada';
 elsif i.expira_em<=clock_timestamp() then final:='expirada';
 else
   f:=licitaflow_central.funil_fonte(p_org,p_empresa,i.sugestao_id);
   if f is null or f->>'controle' is distinct from i.controle or sha256(convert_to(f::text,'UTF8'))<>i.fonte_hash then final:='negada';
   else
     r:=public.radar_adicionar(i.sugestao_id,f->'dados');
     p:=(r->>'processo_id')::uuid;
     if not exists(select 1 from public.processos x join public.radar_sugestoes s on s.processo_id=x.id
         where x.id=p and x.org_id=p_org and x.empresa_id=p_empresa and x.pncp_controle=i.controle and x.arquivado_em is null
           and s.id=i.sugestao_id and s.org_id=p_org and s.empresa_id=p_empresa and s.status='adicionada')
     then raise exception 'processo não vinculado'; end if;
     final:=case when (r->>'ja_existia')::boolean is true then 'ja_existia' else 'adicionada' end;
   end if;
 end if;
 update licitaflow_central.funil_intencoes set estado=final,processo_id=p where id=i.id;
 insert into licitaflow_central.funil_escrita_auditoria(intencao_id,estado) values(i.id,final);
 if p is null then return jsonb_build_object('estado',final); end if;
 return jsonb_build_object('estado',final,'processo_id',p,'repetida',false);
end $$;

create function public.central_funil_descartar(p_org uuid,p_empresa uuid,p_intencao uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i uuid;
begin
 if auth.uid() is null then return jsonb_build_object('estado','negada'); end if;
 update licitaflow_central.funil_intencoes x set estado='descartada'
 where x.id=p_intencao and (x.org_id,x.empresa_id)=(p_org,p_empresa) and x.ator=auth.uid() and x.estado='previa'
 returning x.id into i;
 if i is null then return jsonb_build_object('estado','negada'); end if;
 insert into licitaflow_central.funil_escrita_auditoria(intencao_id,estado) values(i,'descartada');
 return jsonb_build_object('estado','descartada');
end $$;

revoke all on function licitaflow_central.funil_escopo(uuid,uuid),licitaflow_central.funil_fonte(uuid,uuid,bigint),
 public.central_funil_prever(uuid,uuid,bigint),public.central_funil_confirmar(uuid,uuid,uuid,boolean),
 public.central_funil_descartar(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.central_funil_prever(uuid,uuid,bigint),public.central_funil_confirmar(uuid,uuid,uuid,boolean),
 public.central_funil_descartar(uuid,uuid,uuid) to authenticated;
commit;
