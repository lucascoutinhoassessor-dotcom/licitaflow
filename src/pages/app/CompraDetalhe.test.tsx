import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes } from 'react-router-dom'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CompraDetalhe from './CompraDetalhe'
import type { AtasCompra } from '@/lib/atas'
import type { CompraFederal, ItemCompraFederal } from '@/lib/compraFederal'

vi.mock('@/lib/supabase', () => ({ supabase: {}, fetchComSessao: vi.fn() }))
vi.mock('@/hooks/useModulos', () => ({ useModulos: () => ({ estado: () => 'liberado' }), useRecursos: () => ({ estado: (id: string) => id === 'recurso-arquivos-edital' ? 'bloqueado' : 'liberado' }) }))

const idCompra = '15200405001792026'
const controle = '12345678000199-1-179/2026'
const item = (numero: number, numeroPortal: number): ItemCompraFederal => ({
  numero, numeroPortal, descricao: `Descrição ${numero}`, resumo: null, tipo: null, quantidade: null,
  unidade: null, valorEstimado: null, sigiloso: false, situacao: null, criterio: null, beneficio: null,
  grupo: null, marca: null, resultados: [],
})

function render(itens: ItemCompraFederal[], params = '', atas?: AtasCompra) {
  const qc = new QueryClient()
  const compra: CompraFederal = {
    idCompra, controle, objeto: null, orgao: 'Órgão de teste', unidade: null, uf: null, municipio: null,
    modalidade: 'Pregão', numero: '179', ano: 2026, srp: true, situacao: null, valorEstimado: null,
    valorHomologado: null, abertura: null, encerramento: null, publicacao: null, itens,
  }
  qc.setQueryData(['compra-federal', idCompra], compra)
  qc.setQueryData(['atas-compra', controle], atas ?? { controle, documentos: [], ocorrencias: [] })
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
  it('começa com os itens e a classificação recolhidos, e mostra os concorrentes oficiais sem abrir um portal', () => {
    const primeiro = item(8, 4)
    primeiro.resultados.push({
      fornecedor: 'Empresa Reserva S.A.', cnpj: null, ordem: 2, valorUnitario: 900, valorTotal: 900,
      quantidade: 1, porte: null, meEpp: false, desconto: null, situacao: null,
    })
    const fechado = render([primeiro, item(9, 5)])
    expect(fechado).toContain('1 concorrente encontrado')
    expect(fechado).not.toContain('Licitantes identificados · item 8')
    const html = render([primeiro, item(9, 5)], '?item=8')
    // O item pedido abre, mas a classificação fica num detalhe fechado até o usuário clicar.
    expect(html).toMatch(/<details class="group\/painel[^"]*">/)
    expect(html).toContain('Licitantes identificados · item 8')
    expect(html).toContain('Empresa Reserva S.A.')
    expect(html).not.toContain('2º colocado')
    expect(html).toContain('A ordem abaixo não é a classificação oficial.')
    expect(html).toContain('Ordem no resultado: 2')
    expect(html).not.toContain('<iframe')
  })

  it('abre o item exato do histórico quando seu número no PNCP é diferente', () => {
    const html = render([item(1, 2), item(2, 3)], '?itemPortal=2')
    expect(html).toContain('Licitantes identificados · item 1')
    expect(html).toContain('Isso não significa que não houve concorrentes')
    expect(html).not.toContain('Classificação dos concorrentes · item 2')
  })
})

it('abre o item com 1º desclassificado, 2º vencedor e 3º classificado, separados da homologação PNCP', () => {
  const alvo = item(1, 1)
  const cnpj = '48943133000128'
  alvo.quantidade = 4
  alvo.unidade = 'Balde'
  alvo.resultados.push({ fornecedor: 'Venceu Segundo Ltda.', cnpj, ordem: 1, valorUnitario: 290, valorTotal: 1160, quantidade: 4, porte: null, meEpp: false, desconto: null, situacao: null })
  const html = render([alvo], '?itemPortal=1', { controle, documentos: [], ocorrencias: [], itens: [{
    tipo: 'item', numero: 1, fonte: 'portal', empresas: [
      { cnpj: '27176482000191', nome: 'Desclassificada Primeiro Ltda.', valor: 280, situacao: 'desclassificacao', motivo: 'Não atendeu ao termo.', colocacao: 1 },
      { cnpj, nome: 'Venceu Segundo Ltda.', valor: 295, situacao: 'classificada', motivo: null, colocacao: 2, adjudicada: true },
      { cnpj: '64655198000124', nome: 'Classificada Terceiro Ltda.', valor: 310, situacao: 'classificada', motivo: null, colocacao: 3 },
    ],
  }] })
  for (const [posicao, nome, selo] of [[1, 'Desclassificada Primeiro Ltda.', 'Desclassificada'], [2, 'Venceu Segundo Ltda.', 'Vencedora'], [3, 'Classificada Terceiro Ltda.', 'Classificada']] as const) {
    expect(html).toMatch(new RegExp(`${posicao}º colocado na disputa[^<]*</span>.*?${nome}.*?${selo}`))
  }
  expect(html.indexOf('1º colocado na disputa')).toBeLessThan(html.indexOf('2º colocado na disputa'))
  expect(html.indexOf('2º colocado na disputa')).toBeLessThan(html.indexOf('3º colocado na disputa'))
  expect(html).toContain('Homologado (unit.)')
  expect(html).toContain('Total homologado')
  expect(html).toContain('Ordem no resultado: 1')
  expect(html).not.toContain('295,00')
})

it('liga o item à classificação do grupo sem atribuir as posições do grupo ao item', () => {
  const alvo = { ...item(1, 1), grupo: 1 }
  const html = render([alvo], '?itemPortal=1', { controle, documentos: [], ocorrencias: [], itens: [{
    tipo: 'grupo', numero: 1, fonte: 'portal', empresas: [
      { cnpj: '27176482000191', nome: 'Empresa do Grupo', valor: 500, situacao: 'desclassificacao', motivo: null, colocacao: 1 },
    ],
  }] })
  expect(html).toContain('href="#grupo-licitantes-1"')
  expect(html).toContain('elas não viram posições individuais')
  // O grupo começa recolhido e as posições dele não aparecem no item.
  expect(html).toContain('Classificação dos concorrentes · grupo 1')
  const cartaoItem = html.slice(html.indexOf('<article'))
  expect(cartaoItem).toContain('Licitantes identificados · item 1')
  expect(cartaoItem).not.toContain('Empresa do Grupo')
  expect(html).not.toContain('1º colocado na disputa')
})
