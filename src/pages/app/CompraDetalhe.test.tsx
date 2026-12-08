import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes } from 'react-router-dom'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CompraDetalhe from './CompraDetalhe'
import type { CompraFederal, ItemCompraFederal } from '@/lib/compraFederal'

vi.mock('@/lib/supabase', () => ({ supabase: {}, fetchComSessao: vi.fn() }))

const idCompra = '15200405001792026'
const controle = '12345678000199-1-179/2026'
const item = (numero: number, numeroPortal: number): ItemCompraFederal => ({
  numero, numeroPortal, descricao: `Descrição ${numero}`, resumo: null, tipo: null, quantidade: null,
  unidade: null, valorEstimado: null, sigiloso: false, situacao: null, criterio: null, beneficio: null,
  grupo: null, marca: null, resultados: [],
})

function render(itens: ItemCompraFederal[], params = '') {
  const qc = new QueryClient()
  const compra: CompraFederal = {
    idCompra, controle, objeto: null, orgao: 'Órgão de teste', unidade: null, uf: null, municipio: null,
    modalidade: 'Pregão', numero: '179', ano: 2026, srp: true, situacao: null, valorEstimado: null,
    valorHomologado: null, abertura: null, encerramento: null, publicacao: null, itens,
  }
  qc.setQueryData(['compra-federal', idCompra], compra)
  qc.setQueryData(['atas-compra', controle], { controle, documentos: [], ocorrencias: [] })
  qc.setQueryData(['atas-enviadas', idCompra], [])
  const html = renderToStaticMarkup(<QueryClientProvider client={qc}>
    <StaticRouter location={`/app/compras/${idCompra}${params}`}>
      <Routes><Route path="/app/compras/:idCompra" element={<CompraDetalhe />} /></Routes>
    </StaticRouter>
  </QueryClientProvider>)
  qc.clear()
  return html
}

describe('Ver compra', () => {
  it('abre de cara os concorrentes com resultado oficial sem abrir um portal', () => {
    const primeiro = item(8, 4)
    primeiro.resultados.push({
      fornecedor: 'Empresa Reserva S.A.', cnpj: null, ordem: 2, valorUnitario: 900, valorTotal: 900,
      quantidade: 1, porte: null, meEpp: false, desconto: null, situacao: null,
    })
    const html = render([primeiro, item(9, 5)])
    expect(html).toContain('Classificação dos concorrentes · item 8')
    expect(html).toContain('Empresa Reserva S.A.')
    expect(html).toContain('2º colocado')
    expect(html).not.toContain('<iframe')
  })

  it('abre o item exato do histórico quando seu número no PNCP é diferente', () => {
    const html = render([item(1, 2), item(2, 3)], '?itemPortal=2')
    expect(html).toContain('Classificação dos concorrentes · item 1')
    expect(html).toContain('Isso não significa que não houve concorrentes')
    expect(html).not.toContain('Classificação dos concorrentes · item 2')
  })
})
