import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { expect, it, vi } from 'vitest'
import EmpresasDisputa from './EmpresasDisputa'
import type { AtasCompra, EmpresaItemAta } from '@/lib/atas'
vi.mock('@/hooks/useAcessoFichaEmpresa', () => ({ useAcessoFichaEmpresa: () => false }))

const registro = (cnpj: string, nome: string, parte: Partial<EmpresaItemAta> = {}): EmpresaItemAta =>
  ({ cnpj, nome, situacao: 'classificada', valor: null, motivo: null, ...parte })
const primeira = registro('11111111000111','PRIMEIRA SEM VITÓRIA',{colocacao:1})
const vencedora = registro('22222222000122','ADJUDICADA SEGUNDA',{colocacao:2,adjudicada:true})
const cara = registro('33333333000133','OFERTA MAIS CARA',{situacao:'desclassificacao',valor:450,valorOfertado:650,motivo:'Não apresentou a amostra.',marca:'Marca C',modelo:'Modelo C'})
const barata = registro('44444444000144','OFERTA MAIS BARATA',{situacao:'desclassificacao',valor:500,valorOfertado:500,motivo:'Não cumpriu o termo de referência.',marca:'Marca B',modelo:'Modelo B'})
const g1 = registro('55555555000155','GRUPO NÃO COMPARÁVEL',{situacao:'desclassificacao',valor:10})
const semPreco = registro('66666666000166','OFERTA SEM PREÇO',{situacao:'desclassificacao'})
const atas:AtasCompra = { controle:'', documentos:[],ocorrencias:[],itens:[
  {numero:12,tipo:'item',fonte:'termo-comprasgov',empresas:[{...barata,motivo:null}]},
  {numero:12,tipo:'item',fonte:'portal',empresas:[vencedora,cara,primeira,semPreco,barata]},
  {numero:12,tipo:'grupo',fonte:'portal',empresas:[g1]},
]}
const render = (a=atas) => renderToStaticMarkup(<StaticRouter location="/"><EmpresasDisputa atas={a} /></StaticRouter>)

it('identifica o vencedor explicitamente sem alterar as colocações', () => {
  const html = render()
  expect(html).toContain('1 com item vencido')
  expect(html.indexOf('PRIMEIRA SEM VITÓRIA')).toBeLessThan(html.indexOf('ADJUDICADA SEGUNDA'))
  expect(html.match(/<li[^>]*>[\s\S]*?<\/li>/g)?.find(l => l.includes('ADJUDICADA SEGUNDA'))).toContain('Vencedora')
  expect(html.match(/<li[^>]*>[\s\S]*?<\/li>/g)?.find(l => l.includes('PRIMEIRA SEM VITÓRIA'))).not.toContain('Vencedora')
})

it('ordena por preço ofertado dentro do item e não duplica motivo desconhecido', () => {
  const html = render()
  expect(html.indexOf('OFERTA MAIS BARATA')).toBeLessThan(html.indexOf('OFERTA MAIS CARA'))
  expect(html.indexOf('OFERTA MAIS CARA')).toBeLessThan(html.indexOf('OFERTA SEM PREÇO'))
  const linha = html.match(/<li[^>]*>[\s\S]*?<\/li>/g)?.find(l => l.includes('OFERTA MAIS BARATA'))
  expect(linha).toContain('Marca B')
  expect(linha).toContain('Modelo B')
  expect(linha).toContain('Não cumpriu o termo de referência.')
  expect(linha).not.toContain('Motivo não informado.')
  expect(html).toContain('dentro de cada item ou grupo')
})

it('mostra um selo só para quem venceu um item e foi desclassificada em outro', () => {
  const vicco = registro('15579052000131','VICCO GROUP LTDA')
  const html = render({ controle:'', documentos:[], ocorrencias:[], itens:[
    {numero:1,tipo:'item',fonte:'portal',empresas:[{...vicco,colocacao:1,adjudicada:true}]},
    {numero:5,tipo:'item',fonte:'portal',empresas:[{...vicco,situacao:'desclassificacao',valorOfertado:1000,motivo:'Não enviou a proposta ajustada.',marca:'ITATIAIA',modelo:'ARMARIO'}]},
  ]})
  const linha = html.match(/<li[^>]*>[\s\S]*?<\/li>/g)!.find(l => l.includes('VICCO GROUP LTDA'))!
  const [topo, detalhe] = linha.split('<details')
  expect(topo).toContain('Vencedora')
  expect(topo).not.toContain('Desclassificada')
  expect(detalhe).toContain('1 desclassificação')
  expect(detalhe).toContain('Desclassificada')
  expect(detalhe).toContain('Não enviou a proposta ajustada.')
  expect(detalhe).toContain('ITATIAIA')
})
