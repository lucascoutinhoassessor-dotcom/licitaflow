import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import HomologacoesPorModalidade, { resumoModalidade } from './HomologacoesPorModalidade'
import type { HomologacaoEmpresa } from '@/lib/analiseEmpresa'
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const compra = (i: number, valor: number | null, itens = 1): HomologacaoEmpresa => ({
  controle: `12200168000120-1-00000${i}/2025`, numero: null, data: '2025-11-15', valor,
  itens: Array.from({length:itens}, (_,i) => ({item:i+1,data:'2025-11-15',valor})),
})
const compras = [compra(1,100,2),compra(2,150),compra(3,null),compra(4,400)]
const p = [{pagina:1,totalPaginas:2,incompleto:false,data:[{controle:compras[0].controle,modalidade:6},{controle:compras[1].controle,modalidade:9},{controle:compras[2].controle,modalidade:null}]}]

describe('recorte de homologações na ficha', () => {
  it('mantém Geral e mostra apenas os totais reais do recorte escolhido', () => {
    expect(resumoModalidade(compras,p,'geral')).toMatchObject({selecionadas:compras,itens:5,valor:750,desconhecidas:1,porConsultar:1})
    expect(resumoModalidade(compras,p,'6')).toMatchObject({selecionadas:compras.slice(0,1),itens:2,valor:200,valoresNaoConfirmados:0})
    expect(resumoModalidade(compras,p,'desconhecida')).toMatchObject({selecionadas:[compras[2]],itens:1,valoresNaoConfirmados:1})
  })
  it('mostra Geral com modalidades liberadas e não oferece modalidade oculta', () => {
    const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
      <StaticRouter location="/"><HomologacoesPorModalidade org="org-teste" escopo={{liberadas:[6],restrito:true,parcial:false}} cnpj="11122233000144" de="2025-01-01" ate="2025-12-31" compras={compras} incompleto={false}/></StaticRouter>
    </QueryClientProvider>)
    expect(html).toContain('Geral · modalidades liberadas')
    expect(html).toContain('Pregão eletrônico')
    expect(html).not.toContain('Inexigibilidade')
    expect(html).not.toContain('Modalidade não confirmada')
    expect(html).toContain('4 compras com homologações confirmadas')
  })
})
