begin;

-- Alinha novas gravações da reserva ao catálogo de portais do Turso.
-- Não atualiza editais existentes. A correção histórica será feita em lotes coordenados.
insert into licitaflow_coleta.portais as destino(id, dominios, nomes) values
  ('comprasnet', '["compras.gov.br","comprasnet.gov.br","serpro.gov.br"]'::jsonb, '["compras.gov.br","comprasnet"]'::jsonb),
  ('pcp', '["portaldecompraspublicas.com.br"]'::jsonb, '["portal de compras publicas"]'::jsonb),
  ('licitacoes-e', '["licitacoes-e.com.br"]'::jsonb, '["licitacoes-e"]'::jsonb),
  ('caixa', '["licitacoes.caixa.gov.br","licitacoes1.caixa.gov.br"]'::jsonb, '["licitacoes caixa","caixa economica federal"]'::jsonb),
  ('banrisul', '["banrisul.com.br","pregaobanrisul.com.br"]'::jsonb, '["banrisul"]'::jsonb),
  ('rs', '["compras.rs.gov.br"]'::jsonb, '["compras rs"]'::jsonb),
  ('bahia', '["comprasnet.ba.gov.br"]'::jsonb, '["compras bahia","bahia secretaria da administracao"]'::jsonb),
  ('amazonas', '["e-compras.am.gov.br"]'::jsonb, '["compras amazonas"]'::jsonb),
  ('goias', '["comprasnet.go.gov.br","sislog.go.gov.br"]'::jsonb, '["comprasnet goias","sislog"]'::jsonb),
  ('rj', '["compras.rj.gov.br"]'::jsonb, '["compras rj","siga rj"]'::jsonb),
  ('recife', '["recife.pe.gov.br"]'::jsonb, '["compras recife"]'::jsonb),
  ('licitanet', '["licitanet.com.br"]'::jsonb, '["licitanet"]'::jsonb),
  ('bll', '["bll.org.br","bllcompras.com"]'::jsonb, '["bll compras","bolsa de licitacoes e leiloes"]'::jsonb),
  ('elic', '["elic.sc.gov.br","portaldecompras.sc.gov.br"]'::jsonb, '["e-lic","compras santa catarina","secretaria de estado da administracao de santa catarina"]'::jsonb),
  ('procergs', '["procergs.com.br","procergs.rs.gov.br"]'::jsonb, '["procergs"]'::jsonb),
  ('mg', '["compras.mg.gov.br"]'::jsonb, '["compras minas gerais"]'::jsonb),
  ('banpara', '["banpara.b.br"]'::jsonb, '["banpara"]'::jsonb),
  ('pe', '["peintegrado.pe.gov.br"]'::jsonb, '["pe integrado","secretaria de administracao do estado de pernambuco"]'::jsonb),
  ('bnc', '["bnc.org.br"]'::jsonb, '["bolsa nacional de compras","bnc"]'::jsonb),
  ('bbmnet', '["bbmnet.com.br"]'::jsonb, '["bbmnet"]'::jsonb),
  ('licitardigital', '["licitardigital.com.br"]'::jsonb, '["licitar digital"]'::jsonb),
  ('ammlicita', '["ammlicita.org.br"]'::jsonb, '["amm licita"]'::jsonb),
  ('parana', '["compras.pr.gov.br","comprasparana.pr.gov.br"]'::jsonb, '["seap-pr","administracao e da previdencia do estado do parana"]'::jsonb),
  ('ceara', '["compras.ce.gov.br","licitacoes.ce.gov.br"]'::jsonb, '["planejamento e gestao do ceara"]'::jsonb),
  ('fortaleza', '["compras.sepog.fortaleza.ce.gov.br"]'::jsonb, '["prefeitura municipal de fortaleza"]'::jsonb),
  ('paraiba', '["centraldecompras.pb.gov.br"]'::jsonb, '["central de compras da paraiba"]'::jsonb),
  ('para', '["compras.pa.gov.br"]'::jsonb, '["compras para"]'::jsonb),
  ('sergipe', '["comprasnet.se.gov.br","aracajucompras.se.gov.br"]'::jsonb, '["compras sergipe"]'::jsonb),
  ('licitamais', '["licitamaisbrasil.com.br"]'::jsonb, '["licita + brasil","licita mais brasil"]'::jsonb),
  ('municipais', '["licitapp.com.br","dcfiorilli.com.br","balkertecnologia.com.br","emunicipio.com.br","gp.srv.br","slicx.com.br","agilicloud.com.br"]'::jsonb, '["ipm sistemas","elotech","smarapd","az informatica","e & l producoes","betha sistemas","governancabrasil","conam consultoria","publica tecnologia","megasoft","equiplano","j brasil sistemas","fiorilli","tecnosweb","embras","startgov","prodata informatica","sh3 informatica","top down consultoria","br conectado","instituto municipal de administracao publica","ibdm modernizacao","planejar consultores","digifred","contass","elmar tecnologia","abase sistemas","memory projetos","hlh assessoria","3tecnos","sonner sistemas","novoserv","4r tecnologia","sisvetor","instar tecnologia","govtec","gcaspp","tche informatica","system desenvolvimento","sigep","assesi","eddydata","contratosgov","publicenter","coplan","slicx","agili software","procede bahia","empro tecnologia","licitacon","centi"]'::jsonb),
  ('outros', '[]'::jsonb, '[]'::jsonb)
on conflict (id) do update set
  dominios = (select coalesce(jsonb_agg(distinct alias order by alias),'[]'::jsonb) from jsonb_array_elements_text(destino.dominios || excluded.dominios) a(alias)),
  nomes = (select coalesce(jsonb_agg(distinct alias order by alias),'[]'::jsonb) from jsonb_array_elements_text(destino.nomes || excluded.nomes) a(alias))
where not destino.dominios @> excluded.dominios or not destino.nomes @> excluded.nomes;

create or replace function licitaflow_coleta.portal(p_compra jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  host text := substring(lower(coalesce(p_compra->>'linkSistemaOrigem','')) from '^https?://([^/:?#]+)');
  nome text := public.oportunidades_normalizar(p_compra->>'usuarioNome');
  portal_id text;
begin
  select p.id into portal_id
  from licitaflow_coleta.portais p
  cross join lateral jsonb_array_elements_text(p.dominios) d(dominio)
  where host = d.dominio or right(host, length(d.dominio) + 1) = '.' || d.dominio
  order by length(d.dominio) desc, p.id
  limit 1;

  if portal_id is null then
    select p.id into portal_id
    from licitaflow_coleta.portais p
    cross join lateral jsonb_array_elements_text(p.nomes) n(alias)
    where position(n.alias in nome) > 0
    order by length(n.alias) desc, p.id
    limit 1;
  end if;

  return coalesce(portal_id, 'outros');
end;
$$;

commit;
