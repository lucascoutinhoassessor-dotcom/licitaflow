import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes } from 'react-router-dom'
import { StaticRouter } from 'react-router-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { MercadoItem } from '@/lib/cotador'
import Cotador from './Cotador'

const dados = vi.hoisted(() => ({ items: [] as unknown[] }))
vi.mock('@/hooks/useDados', () => ({
  useRegistro: () => ({ data: { id: 'teste', objeto: 'Compra de notebooks' } }),
  useLista: () => ({ data: dados.items }),
}))
vi.mock('@/providers/OrgProvider', () => ({
  useOrg: () => ({ org: { id: 'somente-teste' }, empresas: [], podeEditar: true }),
}))
vi.mock('@/hooks/useModulos', () => ({
  useRecursos: () => ({ estado: () => 'oculto' }),
  useModulos: () => ({ estado: () => 'oculto' }),
}))
vi.mock('@/lib/supabase', () => ({ supabase: {}, mensagemErro: String }))

const mercado: MercadoItem = {
  unidade: 'UN', n: 4, amostra: 4, compras_distintas: 4, metodo: 'ponderado-v3',
  minimo: 10, maximo: 16, media: 13, mediana: 13, referencia: 13, p75: 15,
  consultado_em: '2026-12-01', distribuicao: [[10, 1], [12, 1], [14, 1], [16, 1]],
}
const item = { id: 'item', descricao: 'Notebook', unidade: 'UN', quantidade: 1, valor_ref_unit: 27, custo_unit: 8, margem_min_pct: 20 }
const render = () => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <StaticRouter location="/app/agentes/cotador/teste">
      <Routes><Route path="/app/agentes/cotador/:processoId" element={<Cotador />} /></Routes>
    </StaticRouter>
  </QueryClientProvider>,
)

describe('Cotador no processo', () => {
  beforeEach(() => { dados.items = [] })
  it('mostra a referência do mercado, o TR e o piso em campos distintos', () => {
    dados.items = [{ ...item, mercado }]
    const html = render()
    expect(html).toMatch(/Estimativa do órgão\/TR:[\s\S]*?27,00/)
    expect(html).toMatch(/Referência do mercado<\/p><p[^>]*>R\$\s*13,00/)
    expect(html).toMatch(/Seu preço mínimo \(piso\)<\/p><p[^>]*>R\$\s*10,00/)
    expect(html).toContain('placeholder="15"')
    expect(html).toContain('Usar a proposta inicial sugerida')
  })
  it('não usa TR ou custo na falta de amostra e deixa o preço manual editável', () => {
    dados.items = [item]
    const html = render()
    expect(html).toContain('Sem sugestão automática')
    expect(html).toContain('Não há pelo menos 3 compras homologadas comparáveis')
    expect(html).toContain('Preço da proposta (R$)')
    expect(html).not.toContain('Usar a proposta inicial sugerida')
  })
  it('guarda a referência histórica visível quando o piso bloqueia a sugestão e preserva proposta preenchida', () => {
    dados.items = [{ ...item, mercado, custo_unit: 20, preco_proposto_unit: 14 }]
    const html = render()
    expect(html).toMatch(/Referência do mercado<\/p><p[^>]*>R\$\s*13,00/)
    expect(html).toContain('Sem sugestão automática')
    expect(html).toContain('value="14"')
    expect(html).not.toContain('Usar a proposta inicial sugerida')
    expect(html).toContain('Baixar planilha da proposta')
  })
})
