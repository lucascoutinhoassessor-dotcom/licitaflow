import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { expect, it, vi } from 'vitest'
import AnaliseMercado, { DetalhesPanorama } from './AnaliseMercado'
import { legendaMarcas, type HistoricoMercado } from '@/lib/mercadoPanoramaHistorico'

const { resposta } = vi.hoisted(() => ({ resposta: { atual: undefined as unknown } }))
vi.mock('@tanstack/react-query',()=>({ useQuery:({queryKey}:{queryKey:string[]})=>({ data: queryKey[0]==='mercado-historico' ? resposta.atual : undefined }) }))
vi.mock('@/hooks/useModulos',()=>({ useModulos:()=>({ estados:{} }) }))
const render = (qs='') => renderToStaticMarkup(<StaticRouter location={'/app/analise-mercado'+qs}><AnaliseMercado /></StaticRouter>)

const panorama = { porUf:[{uf:'SP',valor:300,itens:30},{uf:'RJ',valor:100,itens:12}], valor:400, itens:42, de:'2026-01-05', ate:'2026-11-28',
  porMes:[{mes:'2026-01',valor:150,itens:20,dias:22},{mes:'2026-11',valor:250,itens:22,dias:20}] }
const indicadores = { compras:9, orgaos:5, dias:42, ufs:2, catalogo:7, empresas:6, marcas:null,
  orgaosPorUf:[{uf:'SP',orgaos:3},{uf:'RJ',orgaos:2}],
  partes:{esfera:[{rotulo:'Federal',valor:400}],poder:[{rotulo:'Executivo',valor:400}],modalidade:[{rotulo:'Pregão Eletrônico',valor:400}]} }
const historico: HistoricoMercado = { geral:panorama, recorte:panorama, indicadores, ultimoDia:'2026-11-28', primeiroMes:'2024-01' }

it('abre no panorama com mapa, gráfico mensal, subtotal e indicadores vindos do servidor',()=>{
  resposta.atual = historico
  const h=render('?de=2026-01-01&ate=2026-12-10')
  for(const texto of ['22 dias observados','20 dias observados','42','Dados até 28/11/2026','Valor homologado por estado','Subtotal verificado','Valor homologado por mês','Correspondências','Catálogo','Estados','Órgãos','Empresas','Marcas','Cobertura parcial','Ver correspondências','Ver estados','Ver órgãos','Ver marcas','Meses sem cobertura não aparecem como zero.','Federal','Indicadores do recorte']) expect(h).toContain(texto)
  expect(h).not.toContain('id="catalogo-mercado"')
  expect(h).not.toContain('Valor total nacional')
})
it('não inventa zeros quando o recorte não tem cobertura',()=>{
  resposta.atual = { ...historico, recorte:{porUf:[],porMes:[],valor:0,itens:0,de:null,ate:null}, indicadores:null }
  const h=render('?de=2026-08-01&ate=2026-08-31&uf=RJ')
  expect(h).toContain('Sem dados mensais verificados')
  expect(h).not.toContain('Indicadores do recorte')
  expect(h).not.toContain('R$ 0,00')
})
it('enquanto o histórico carrega, não mostra a amostra antiga',()=>{
  resposta.atual = undefined
  const h=render('?de=2026-01-01&ate=2026-12-10')
  expect(h).not.toContain('Indicadores do recorte')
  expect(h).not.toContain('Dados até')
})

it('mostra dados, navegação e limites de cobertura nos detalhes dos cartões',()=>{
  const p = { ...panorama, porUf:[panorama.porUf[1]] }
  const i = { ...indicadores, ufs:1, orgaos:2, orgaosPorUf:[{uf:'RJ',orgaos:2}] }
  const ver = (angulo: 'itens'|'estados'|'orgaos'|'marcas') => renderToStaticMarkup(
    <DetalhesPanorama angulo={angulo} panorama={p} indicadores={i} aoFiltrar={vi.fn()} aoPesquisar={vi.fn()} />,
  )
  expect(ver('itens')).toContain('Buscar correspondências por produto ou serviço')
  expect(ver('estados')).toContain('Rio de Janeiro')
  expect(ver('estados')).not.toContain('Minas Gerais')
  expect(ver('orgaos')).toContain('Buscar órgãos por produto ou serviço')
  expect(ver('marcas')).toContain('Busque um produto para ver as marcas')
  expect(ver('marcas')).toContain('Buscar marcas por produto')
})

const carga = { pdms: 20000, consultados: 5000, completa: false, publicado: null }
it('cartão de marcas: contagem publicada, carga em andamento ou busca por produto',()=>{
  expect(legendaMarcas(null)).toBe('Busque um produto para ver as marcas')
  expect(legendaMarcas(null, { total:null, itens:0, lista:[], mesesSemMarcas:2, carga })).toContain('em andamento: 25% dos produtos')
  expect(legendaMarcas(12, { total:12, itens:30, lista:[], mesesSemMarcas:0, carga:{ ...carga, completa:true } })).toBe('Marcas informadas no Compras.gov.br')
  expect(legendaMarcas(12, { total:12, itens:30, lista:[], mesesSemMarcas:1, carga:null })).toContain('parte dos meses')
  resposta.atual = { ...historico, indicadores:{ ...indicadores, marcas:2 }, marcas:{ total:2, itens:3, lista:[], mesesSemMarcas:0, carga:null } }
  const h = render('?de=2026-01-01&ate=2026-12-10')
  expect(h).toContain('Marcas informadas no Compras.gov.br')
  expect(h).not.toContain('Contagem não verificada')
})

it('lista as marcas do recorte por valor e avisa da cobertura',()=>{
  const marcas = { total:150, itens:40, mesesSemMarcas:1, carga:null,
    lista:[{ marca:'ACME', valor:1500, itens:30 }, { marca:'BETA', valor:20, itens:1 }] }
  const h = renderToStaticMarkup(<DetalhesPanorama angulo="marcas" panorama={panorama} indicadores={indicadores} marcas={marcas} aoFiltrar={vi.fn()} aoPesquisar={vi.fn()} />)
  for (const t of ['150 marcas em 40 resultados','Compras.gov.br','Um mês do recorte ainda não tem','as 2 de maior valor','ACME','30 resultados','1 resultado','Ver marcas de um produto']) expect(h).toContain(t)
  const andamento = renderToStaticMarkup(<DetalhesPanorama angulo="marcas" panorama={panorama} indicadores={indicadores} marcas={{ total:null, itens:0, lista:[], mesesSemMarcas:1, carga }} aoFiltrar={vi.fn()} aoPesquisar={vi.fn()} />)
  expect(andamento).toContain('em andamento (25% dos produtos consultados)')
})
