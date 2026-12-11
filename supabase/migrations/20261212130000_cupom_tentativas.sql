-- Cupom sem chute: limite de tentativas erradas por usuário direto no banco.
-- conferir_cupom e resgatar_cupom_dias podem ser chamados pelo PostgREST com o login do cliente, sem passar pela
-- API (que já limita por IP). Uma exceção desfaz tudo o que a chamada gravou, então o contador de tentativas só
-- sobrevive se a falha voltar como resposta: código errado, vencido, esgotado ou já usado agora devolve
-- {"erro": "..."} em vez de exceção. Falta de permissão continua sendo exceção (não revela nada sobre cupons).

create table if not exists public.cupom_tentativas (
  id bigserial primary key,
  user_id uuid,
  org_id uuid,
  codigo text,
  ok boolean not null default false,
  criado_em timestamptz not null default now()
);
create index if not exists cupom_tentativas_usuario on public.cupom_tentativas (user_id, criado_em desc);
alter table public.cupom_tentativas enable row level security;
revoke all on public.cupom_tentativas from anon, authenticated;
revoke all on sequence public.cupom_tentativas_id_seq from anon, authenticated;

create or replace function public.conferir_cupom(p_codigo text, p_org uuid, p_plano text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.cupons; v_codigo text := upper(trim(coalesce(p_codigo, ''))); v_erro text; v_falhas integer;
begin
  if not public.pode_gerir_cobranca(p_org) and not public.is_platform_admin() then raise exception 'Somente o dono ou um administrador da organização usa cupons'; end if;
  if not public.is_platform_admin() then
    select count(*) into v_falhas from public.cupom_tentativas
      where user_id = auth.uid() and not ok and criado_em > now() - interval '1 hour';
    if v_falhas >= 10 then
      return jsonb_build_object('erro', 'Muitas tentativas de cupom. Aguarde uma hora e tente de novo.');
    end if;
  end if;
  select * into c from public.cupons where codigo = v_codigo;
  if not found or not c.ativo then v_erro := 'Cupom inválido';
  elsif c.valido_ate is not null and c.valido_ate < current_date then v_erro := 'Este cupom venceu em ' || to_char(c.valido_ate, 'DD/MM/YYYY');
  elsif c.max_usos is not null and c.usos >= c.max_usos then v_erro := 'Este cupom já atingiu o limite de usos';
  elsif exists (select 1 from public.cupom_resgates r where r.cupom = c.codigo and r.org_id = p_org) then v_erro := 'Sua organização já usou este cupom';
  elsif c.tipo <> 'dias' and c.plano_id is not null and p_plano is not null and c.plano_id <> p_plano then v_erro := 'Este cupom vale só para outro plano';
  end if;
  insert into public.cupom_tentativas(user_id, org_id, codigo, ok) values (auth.uid(), p_org, left(v_codigo, 60), v_erro is null);
  if v_erro is not null then return jsonb_build_object('erro', v_erro); end if;
  return jsonb_build_object('codigo', c.codigo, 'tipo', c.tipo, 'valor', c.valor, 'plano', c.plano_id, 'descricao', c.descricao);
end $$;

create or replace function public.resgatar_cupom_dias(p_codigo text, p_org uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c jsonb; v_ate date; v_nome text; v_plano text;
begin
  c := public.conferir_cupom(p_codigo, p_org);
  if c ? 'erro' then return c; end if;
  if c->>'tipo' <> 'dias' then return jsonb_build_object('erro', 'Este cupom é de desconto: use-o ao assinar um plano'); end if;
  -- Trava o cupom contra dois resgates ao mesmo tempo além do limite.
  update public.cupons set usos = usos + 1 where codigo = c->>'codigo' and (max_usos is null or usos < max_usos);
  if not found then return jsonb_build_object('erro', 'Este cupom já atingiu o limite de usos'); end if;
  insert into public.cupom_resgates(cupom, org_id, user_id) values (c->>'codigo', p_org, auth.uid());
  perform set_config('licitaflow.liberar_campos', '1', true);
  update public.organizations set trial_ate = greatest(coalesce(trial_ate, current_date), current_date) + (c->>'valor')::int
    where id = p_org returning trial_ate, nome, plano into v_ate, v_nome, v_plano;
  perform set_config('licitaflow.liberar_campos', '', true);
  insert into public.admin_audit(ator, acao, alvo, dados) values (auth.uid(), 'cupom.resgatar', 'organizations', jsonb_build_object('codigo', c->>'codigo', 'org', p_org, 'dias', c->>'valor', 'ate', v_ate));
  return c || jsonb_build_object('ate', v_ate, 'organizacao', v_nome, 'plano_atual', v_plano);
end $$;

revoke all on function public.conferir_cupom(text, uuid, text) from public, anon;
revoke all on function public.resgatar_cupom_dias(text, uuid) from public, anon;
grant execute on function public.conferir_cupom(text, uuid, text) to authenticated, service_role;
grant execute on function public.resgatar_cupom_dias(text, uuid) to authenticated, service_role;

-- Limpeza: tentativas com mais de 30 dias não servem para nada.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'licitaflow-cupom-tentativas';
    perform cron.schedule('licitaflow-cupom-tentativas', '17 4 * * *', $c$delete from public.cupom_tentativas where criado_em < now() - interval '30 days'$c$);
  end if;
end $$;
