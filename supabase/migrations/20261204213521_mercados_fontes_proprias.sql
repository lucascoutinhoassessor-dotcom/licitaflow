begin;

-- Mercados avulsos nunca reutilizam o índice de licitações.
update public.mercados_modulos set editais=false, updated_at=now() where editais;
update public.mercados_modulos set descricao='Veículos e lotes à venda nos leilões da Receita Federal. Consulte as condições de cada lote no portal oficial.' where id='veiculos';

insert into public.mercados_modulos(id,nome,descricao,termos,ativo,incluso,coleta_ativa,venda_ativa)
values('receita-federal','Leilões da Receita Federal','Lotes de mercadorias apreendidas: eletrônicos, veículos e outros bens, direto do portal oficial.','receita federal',false,false,true,false)
on conflict(id) do nothing;

-- Aplicar depois de publicar o coletor que entende a resposta oficial da Receita.
insert into public.mercados_fontes(id,modulo,nome,tipo,url,ativo,solicitada_em)
values
('receita-federal-lotes','receita-federal','Receita Federal','json','https://www25.receita.fazenda.gov.br/sle-sociedade/api/portal',true,now()),
('receita-federal-veiculos','veiculos','Receita Federal','json','https://www25.receita.fazenda.gov.br/sle-sociedade/api/portal',true,now())
on conflict(id) do nothing;

commit;
