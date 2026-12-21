-- Expansão explícita de leitura pública: nenhum plano, canal ou usuário é liberado aqui.
begin;
alter table licitaflow_central.assistentes drop constraint assistentes_ferramentas_check;
alter table licitaflow_central.assistentes add constraint assistentes_ferramentas_check
 check(ferramentas <@ array['oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca']);
alter table licitaflow_central.limite_plano drop constraint limite_plano_ferramenta_check;
alter table licitaflow_central.limite_plano add constraint limite_plano_ferramenta_check
 check(ferramenta in ('oportunidades','radar','certidoes','processos','precos','projecoes','adicionar_funil','notificacao_proativa','pca'));
create or replace function licitaflow_central.pode(c licitaflow_central.conectores,p_ator text,p_ferr text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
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
 )
$$;
create or replace function licitaflow_central.leitura_motor(c licitaflow_central.conectores, ator text, f text)
returns boolean language sql stable security definer set search_path='' as $$
 select case when f in ('oportunidades','edital')
 then public.modulo_liberado(c.org_id,'oportunidades') and licitaflow_central.pode(c,ator,'oportunidades')
 when f='precos' then public.modulo_liberado(c.org_id,'historico-precos') and licitaflow_central.pode(c,ator,'precos')
 when f='pca' then licitaflow_central.pode(c,ator,'pca')
 else false end
$$;

create or replace function public.central_abrir_turno(p_token text,p_evento text,p_ator text,p_instancia text,p_grupo text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c licitaflow_central.conectores; k uuid; fs text[];
begin
 select * into c from licitaflow_central.conector(p_token);
 if c.id is null or c.grupo is distinct from p_grupo or c.instancia is distinct from p_instancia then return null; end if;
 fs:=array(select f from unnest(array['oportunidades','edital','precos','pca']) f where licitaflow_central.leitura_motor(c,p_ator,f));
 if cardinality(fs)=0 then return null; end if;
 k:=public.central_reservar_interacao(p_token,p_evento,p_ator,fs[1]);
 if k is null then return null; end if;
 insert into licitaflow_central.turnos_motor(interacao_id) values(k);
 return jsonb_build_object('interacao',k,'org',c.org_id,'empresa',c.empresa_id,'ferramentas',fs);
end $$;

commit;
