import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Resultado } from './FornecedoresResultado'
import { resultadoFornecedoresPublico } from '@/lib/fornecedoresPublico.js'
import { csvFornecedores, linhaDoExterno, type BuscaFornecedores } from '@/lib/fornecedoresIA'
vi.mock('@/lib/supabase', () => ({ supabase: {}, mensagemErro: (e: Error) => e.message }))
vi.mock('@/providers/OrgProvider', () => ({ useOrgOpcional: () => null }))
const legado = {
  fontes: [
    { id: 'web', nome: 'Gemini', status: 'falhou', detalhe: 'API_KEY=PRIVATE_TEST_VALUE; cota de requests' },
    { id: 'governo', nome: 'Painel de Preços (Compras.gov.br)', status: 'consultada', detalhe: '1 empresa(s) com vendas ao governo.' },
  ],
  avisos: ['Ranking pela nota calculada. Configure Gemini e API_KEY=PRIVATE_TEST_VALUE.'],
  resumo: 'Mantive os dados públicos confirmados.',
  itens: [], fornecedores: [], estrategia: [], marcas_sugeridas: [], mensagem_cotacao: '', com_ia: false,
  links: [{ fonte: 'portal', nome: 'Catálogo público', escopo: 'nacional', idioma: 'pt', url: 'https://public.example/catalogo', motivo: 'Chave PRIVATE_TEST_VALUE', traduzido: true }],
}
describe('resultado público de fornecedores', () => {
  it('resultado legado não renderiza avisos internos nem perde fonte pública', () => {
    const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><Resultado busca={{ titulo: 'Papelaria', created_at: '2026-01-01', resultado: legado } as BuscaFornecedores} /></QueryClientProvider>)
    expect(html).toContain('Pesquisa na internet')
    expect(html).toContain('Painel de Preços (Compras.gov.br)')
    expect(html).toContain('Catálogo público')
    expect(html).toContain('Classificação pela nota calculada.')
    expect(html).not.toMatch(/Gemini|PRIVATE_TEST_VALUE|API_KEY|cota de requests/i)
  })

  it('exportação mantém endereço de fornecedor e retira URLs técnicas', () => {
    const r = resultadoFornecedoresPublico({ externos: [
      { nome: 'Fornecedor público', certificacoes: [], site: 'https://public.example/fabricante', fonte_url: 'https://public.example/ficha' },
      { nome: 'Fornecedor sem link', certificacoes: [], site: 'https://generativelanguage.googleapis.com/pesquisa', fonte_url: 'https://public.example/?api_key=PRIVATE_TEST_VALUE' },
    ] })
    const csv = csvFornecedores(r.externos.map(linhaDoExterno))
    expect(csv).toContain('https://public.example/ficha')
    expect(csv).not.toMatch(/googleapis|PRIVATE_TEST_VALUE|api_key/i)
    expect(csv).toContain('Fornecedor sem link')
  })
})
