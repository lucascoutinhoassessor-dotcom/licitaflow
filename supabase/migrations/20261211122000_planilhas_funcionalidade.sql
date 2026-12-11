begin;
-- LicitaForce · Tela "Planilhas" (Negócios → Planilhas) controlada pelo master.
-- A curva ABC e as planilhas de engenharia saíram do Cotador e ganharam tela própria. As duas passam a ser
-- funcionalidades como as outras, em Master → Funcionalidades: Oculto, Em breve, Plano/cliente ou Liberado.
--   'planilhas'                    → a tela (curva ABC dos itens de cada processo);
--   'recurso-planilhas-engenharia' → as planilhas de engenharia dentro dela (BDI, cronograma, Excel/PDF).
-- Até aqui as planilhas de engenharia eram um piloto fixo no código para o Ambiente interno. Para não perder esse
-- acesso, as duas nascem em Plano/cliente com essa organização (se ela existir neste banco); o resto fica oculto
-- até o master liberar. Não sobrescreve uma escolha que o master já tenha feito. Pode rodar mais de uma vez.
insert into public.plataforma_modulos(id, estado, orgs_teste)
select v.id, 'teste', coalesce((select array_agg(o.id) from public.organizations o where o.id = 'caec5ad6-4acf-4d9f-be48-54a394ae57b2'::uuid), '{}')
from (values ('planilhas'), ('recurso-planilhas-engenharia')) v(id)
on conflict (id) do nothing;
commit;
