-- Veículos deixa de ser incluso no plano de licitações e vira um mercado contratado à parte, na área /mercados.
-- O conteúdo continua sendo os editais abertos de veículos (base de licitações), e não anúncios: a nova coluna
-- "editais" marca os mercados que pesquisam os editais em vez das plataformas de anúncios.
-- Preço e venda ficam a cargo do master (passo "Vitrine e venda").
begin;

alter table public.mercados_modulos add column if not exists editais boolean not null default false;

update public.mercados_modulos
   set incluso = false, editais = true,
       descricao = 'Editais abertos de compra de veículos, ônibus, caminhões, motos e frotas em todo o Brasil.',
       updated_at = now()
 where id = 'veiculos';

commit;
