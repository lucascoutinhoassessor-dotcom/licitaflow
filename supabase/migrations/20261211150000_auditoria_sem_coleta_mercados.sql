-- O histórico do master (admin_audit) recebia uma linha a cada tentativa da coleta automática de Mercados
-- (ultima_tentativa, erro, registros...): ~1.400 por dia, 15 mil linhas e 16 MB em 11 dias, com o banco no limite.
-- Daqui em diante só entram fontes novas e mudanças de configuração (nome, endereço, tipo, módulo, ligada/desligada),
-- que são as ações de gente. O ruído automático já gravado sai.

drop trigger if exists mercados_fontes_audit on public.mercados_fontes;
drop trigger if exists mercados_fontes_audit_config on public.mercados_fontes;
create trigger mercados_fontes_audit after insert on public.mercados_fontes
  for each row execute function public.auditar_administracao();
create trigger mercados_fontes_audit_config after update on public.mercados_fontes
  for each row when ((old.nome, old.url, old.tipo, old.modulo, old.ativo) is distinct from (new.nome, new.url, new.tipo, new.modulo, new.ativo))
  execute function public.auditar_administracao();

delete from public.admin_audit
 where alvo = 'mercados_fontes' and acao = 'UPDATE' and ator is null
   and (dados -> 'antes' ->> 'nome', dados -> 'antes' ->> 'url', dados -> 'antes' ->> 'tipo', dados -> 'antes' ->> 'modulo', dados -> 'antes' ->> 'ativo')
       is not distinct from
       (dados -> 'depois' ->> 'nome', dados -> 'depois' ->> 'url', dados -> 'depois' ->> 'tipo', dados -> 'depois' ->> 'modulo', dados -> 'depois' ->> 'ativo');
