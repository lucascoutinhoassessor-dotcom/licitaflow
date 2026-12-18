import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { ConcorrentesGrupo, PainelConcorrentes } from './ConcorrentesItem'
import type { Concorrente } from '@/lib/concorrentesItem'

vi.mock('@/hooks/useAcessoFichaEmpresa', () => ({ useAcessoFichaEmpresa: () => false }))

vi.mock('@/lib/compraFederal', () => ({ consultarContatoFornecedor: vi.fn() }))

const reserva: Concorrente = {
  chave: 'reserva', nome: 'Empresa Reserva', cnpj: null, porte: null, meEpp: false, colocacao: null, ordemHomologacao: 2,
  valorUnitario: 49, valorTotal: null, situacao: 'classificada', motivo: null, fonte: 'oficial',
}

describe('classificação na própria tela', () => {
  it('mostra classificada ou desclassificada sem preço e deixa o motivo na mesma proposta', () => {
    const html = renderToStaticMarkup(<PainelConcorrentes tipo="item" numero={5} lista={[
      { ...reserva, fonte: 'portal', valorUnitario: null },
      { ...reserva, chave: 'desc', nome: 'Outra empresa', fonte: 'portal', colocacao: null, valorUnitario: null, situacao: 'desclassificacao', motivo: 'Prazo fora do edital' },
    ]} carregando={false} />)
    expect(html).toContain('Classificada')
    expect(html).toContain('Desclassificada')
    expect(html.match(/Preço não informado/g)).toHaveLength(2)
    expect(html).toContain('Motivo: Prazo fora do edital')
    expect(html).not.toContain('R$')
  })

  it('mostra a reserva direto e informa o limite do resultado homologado', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/"><PainelConcorrentes tipo="item" numero={5} lista={[reserva]} carregando={false} /></StaticRouter>)
    expect(html).toContain('Empresa Reserva')
    expect(html).not.toContain('2º colocado')
    expect(html).toContain('Ordem no resultado: 2')
    expect(html).toContain('A ordem do resultado não é a posição na disputa')
    expect(html).not.toMatch(/iframe|extensão|Sincronizar propostas/)
  })

  it('mostra empresas do item no lote sem copiar colocação ou preço unitário', () => {
    const qc = new QueryClient()
    const html = renderToStaticMarkup(<QueryClientProvider client={qc}><StaticRouter location="/"><ConcorrentesGrupo abrir tipo="lote" numero={7} carregando={false} membros={[{
      numero: 1, numeroPortal: 4, grupo: 7, resultados: [], descricao: '', resumo: null, tipo: null,
      quantidade: null, unidade: null, valorEstimado: null, sigiloso: false, situacao: null,
      criterio: null, beneficio: null, marca: null,
    }]} atas={{ controle: '', documentos: [], ocorrencias: [], itens: [{
      tipo: 'item', numero: 4, fonte: 'portal',
      empresas: [{ cnpj: '11222333000181', nome: 'Empresa do item', valor: 20, valorInicial: 25, colocacao: 2, situacao: 'classificada', motivo: null }],
    }] }} /></StaticRouter></QueryClientProvider>)
    qc.clear()
    expect(html).toContain('Empresa do item')
    expect(html).toContain('sem atribuir a elas uma posição no lote')
    expect(html).not.toContain('2º colocado')
    expect(html).not.toContain('Proposta inicial')
  })

  it('só oferece ordenação pelo preço ofertado quando há preços de propostas por item', () => {
    const lista = [reserva, { ...reserva, chave: 'preco', valorOfertado: 40, colocacao: 4, origemColocacao: 'portal' as const }]
    const render = (tipo: 'item' | 'grupo', preco = true) => renderToStaticMarkup(<StaticRouter location="/">
      <PainelConcorrentes tipo={tipo} numero={5} lista={preco ? lista : [reserva, { ...reserva, chave: 'homologado' }]} carregando={false} />
    </StaticRouter>)
    const html = render('item')
    expect(html).toContain('Ordem das propostas do item 5')
    expect(html).toContain('Menor preço ofertado')
    expect(html).toContain('4º colocado na disputa')
    expect(html).toContain('Preço ofertado (unit.)')
    expect(render('grupo')).not.toContain('Menor preço ofertado')
    expect(render('item', false)).not.toContain('Menor preço ofertado')
  })

  it('distingue fonte indisponível de classificação ainda não disponível', () => {
    const vazio = renderToStaticMarkup(<PainelConcorrentes tipo="lote" numero={7} lista={[]} carregando={false} />)
    expect(vazio).toContain('Isso não significa que não houve concorrentes')
    const falha = renderToStaticMarkup(<PainelConcorrentes tipo="lote" numero={7} lista={[]} carregando={false} tentarNovamente={() => {}} />)
    expect(falha).toContain('Não foi possível consultar todas as fontes')
    expect(falha).toContain('Tentar novamente')
    expect(falha).not.toContain('Ainda não há classificação')
  })
})
