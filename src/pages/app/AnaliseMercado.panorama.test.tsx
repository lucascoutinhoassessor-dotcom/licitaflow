import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { expect, it, vi } from 'vitest'
import AnaliseMercado, { DetalhesPanorama } from './AnaliseMercado'
import { MERCADO_HISTORICO_VERIFICADO } from '@/lib/mercadoPanoramaHistorico'
import { resumirPanoramaAmostra } from '@/lib/mercadoPanorama'
import { resumirIndicadoresPanorama } from '@/lib/mercadoPanoramaIndicadores'

vi.mock('@tanstack/react-query',()=>({ useQuery:()=>({ data:undefined }) }))
vi.mock('@/hooks/useModulos',()=>({ useModulos:()=>({ estados:{} }) }))
const render = (qs='') => renderToStaticMarkup(<StaticRouter location={'/app/analise-mercado'+qs}><AnaliseMercado /></StaticRouter>)

it('abre no panorama com mapa, gráfico mensal, subtotal e indicadores sem mostrar catálogo aberto',()=>{
  const h=render('?de=2026-01-01&ate=2026-12-10')
  for(const texto of ['Valor homologado por estado','Subtotal verificado','Valor homologado por mês','20 dias observados','30 dias observados','157.471','Correspondências','Catálogo','Estados','Órgãos','Empresas','Marcas','Cobertura parcial','Ver correspondências','Ver estados','Ver órgãos','Ver marcas','Meses sem cobertura não aparecem como zero.']) expect(h).toContain(texto)
  expect(h).not.toContain('id="catalogo-mercado"')
  expect(h).not.toContain('Valor total nacional')
})
it('não usa os indicadores gerais quando não há cobertura para o recorte',()=>{
  const h=render('?de=2026-12-01&ate=2026-12-10&uf=RJ')
  expect(h).toContain('Sem dados mensais verificados')
  expect(h).not.toContain('Indicadores do recorte')
  expect(h).not.toContain('R$ 0,00')
})

it('mostra dados, navegação e limites de cobertura nos detalhes dos cartões',()=>{
  const f={de:'2026-11-01',ate:'2026-11-20',uf:'RJ'}
  const panorama=resumirPanoramaAmostra(f,MERCADO_HISTORICO_VERIFICADO.panorama)
  const indicadores=resumirIndicadoresPanorama(f,MERCADO_HISTORICO_VERIFICADO.indicadores)
  expect(panorama.itens).toBeGreaterThan(0)
  expect(indicadores?.orgaosPorUf).toEqual([{uf:'RJ',orgaos:indicadores?.orgaos}])
  const ver = (angulo: 'itens'|'estados'|'orgaos'|'marcas') => renderToStaticMarkup(
    <DetalhesPanorama angulo={angulo} panorama={panorama} indicadores={indicadores} aoFiltrar={vi.fn()} aoPesquisar={vi.fn()} />,
  )
  expect(ver('itens')).toContain('Buscar correspondências por produto ou serviço')
  expect(ver('estados')).toContain('Rio de Janeiro')
  expect(ver('estados')).not.toContain('Minas Gerais')
  expect(ver('orgaos')).toContain('Buscar órgãos por produto ou serviço')
  expect(ver('marcas')).toContain('panorama geral não traz os nomes')
  expect(ver('marcas')).toContain('Buscar marcas por produto')
})

it.each([
  ['2024-12', '56.400'],
  ['2025-12', '47.139'],
])('exibe o lote verificado de %s sem anunciar cobertura inteira', (mes, quantidade) => {
  const h = render(`?de=${mes}-01&ate=${mes}-31`)
  expect(h).toContain(quantidade)
  expect(h).toContain('31 dias observados')
  expect(h).toContain('Cobertura parcial')
  expect(h).not.toContain('Valor total nacional')
})
