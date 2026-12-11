import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BuscaMercado } from './BuscaMercado'

vi.mock('@/lib/supabase', () => ({ fetchComSessao: vi.fn(), mensagemErro: (e: Error) => e.message }))

describe('busca do catálogo independente', () => {
  it('mostra fonte, ficha e categorias reais sem filtros imobiliários nos veículos', () => {
    const qc = new QueryClient()
    const filtros = { busca: '', uf: '', cidade: '', tipo: '', fonte: '', venda: '', precoMin: '', precoMax: '', descontoMin: '', financiamento: false, ordem: 'recentes' }
    qc.setQueryData(['mercados-resultados', 'master', 'veiculos', filtros, 1], { anuncios: [{ chave: '1', fonte: 'receita-federal-veiculos', titulo: 'Automóvel · Lote 1', descricao: 'Lote da Receita Federal', cidade: 'Brasília', valor: 10000, avaliacao: 20000, modalidade: 'Leilão', url: 'https://www25.receita.fazenda.gov.br/sle-sociedade/portal' }], total: 1 })
    const html = renderToStaticMarkup(<QueryClientProvider client={qc}><BuscaMercado admin modulo={{ id: 'veiculos' }} /></QueryClientProvider>)
    expect(html).toContain('Receita Federal')
    expect(html).toContain('Ver ficha')
    expect(html).toContain('Automóvel · Lote 1')
    expect(html).not.toContain('Aceita financiamento')
    expect(html).not.toContain('Tipo de imóvel')
    qc.clear()
  })
})
