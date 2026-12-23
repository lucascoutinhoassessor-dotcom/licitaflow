begin;
-- LicitaForce · "Saúde financeira do órgão" aparecia como "Sem configuração" em Master → Funcionalidades.
-- O controle individual (recurso-agente-termometro) nunca teve registro no banco e, sem registro, fica oculto.
-- Nasce com a mesma liberação do módulo Agentes de IA (estado, planos e clientes): não abre acesso a quem não
-- tem o módulo. Não sobrescreve uma escolha que o master já tenha feito. Pode rodar mais de uma vez.
insert into public.plataforma_modulos(id, estado, orgs_teste, planos)
select 'recurso-agente-termometro', m.estado, m.orgs_teste, m.planos
from public.plataforma_modulos m where m.id = 'agentes'
on conflict (id) do nothing;
commit;
