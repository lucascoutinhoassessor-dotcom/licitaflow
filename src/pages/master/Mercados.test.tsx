import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), auth: { getSession: vi.fn() } } }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ org: { id: 'org-1', nome: 'Empresa' }, podeAdministrar: true }) }))

const { default: MercadosMaster } = await import('./Mercados')
const { default: MercadosInicio } = await import('../mercados/Inicio')

const fontes = [
  { id: 'caixa-sp', modulo: 'imoveis', nome: 'CAIXA · SP', tipo: 'caixa', url: 'https://x', ativo: true, ultima_coleta: '2026-12-04T10:00:00Z', ultima_tentativa: null, solicitada_em: null, erro: null, registros: 3790 },
  { id: 'caixa-rj', modulo: 'imoveis', nome: 'CAIXA · RJ', tipo: 'caixa', url: 'https://x', ativo: true, ultima_coleta: null, ultima_tentativa: null, solicitada_em: null, erro: 'Não foi possível atualizar: a fonte não respondeu (403).', registros: 0 },
]
const modulos = [
  { id: 'imoveis', nome: 'Casas e imóveis', descricao: 'Imóveis', termos: 'imovel', ativo: true, incluso: false, coleta_ativa: true, venda_ativa: true, preco_centavos: 9900, dias: 30 },
  { id: 'leiloes-judiciais', nome: 'Leilões judiciais', descricao: '', termos: 'leilao', ativo: false, incluso: false, coleta_ativa: true, venda_ativa: false, preco_centavos: null, dias: 30 },
  { id: 'veiculos', nome: 'Veículos', descricao: '', termos: 'veiculo', ativo: true, incluso: true, coleta_ativa: true, venda_ativa: false, preco_centavos: null, dias: 30 },
]

function render(no: React.ReactNode, dados: [unknown[], unknown][]) {
  const qc = new QueryClient()
  for (const [k, v] of dados) qc.setQueryData(k, v)
  const html = renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={qc}>{no}</QueryClientProvider></MemoryRouter>)
  qc.clear()
  return html
}

describe('mercados remodelados', () => {
  it('master mostra indicadores, cartões interativos com interruptores e esconde Veículos', () => {
    const html = render(<MercadosMaster />, [[['admin-mercados'], { modulos, fontes, acessos: [{ org_id: 'org-1', modulo: 'imoveis', valido_ate: '2099-01-01T00:00:00Z' }] }], [['admin-orgs'], [{ id: 'org-1', nome: 'Empresa Teste' }]]])
    expect(html).toContain('Mercados visíveis')
    expect(html).toContain('Área no painel do usuário')
    expect(html).toContain('1 de 2')
    expect(html).toContain('3.790 anúncios')
    expect(html).toContain('Fontes com problema')
    expect(html).toContain('role="switch"')
    expect(html).toMatch(/Venda · R\$\s99,00/)
    expect(html).toContain('Atualizar anúncios')
    expect(html).toContain('>Fontes<')
    expect(html).not.toContain('>Veículos<')
  })
  it('vitrine separa meus mercados, mostra a plataforma de origem e o preço', () => {
    const catalogo = [
      { ...modulos[0], acesso: true, fontes: fontes.map(({ nome, ultima_coleta, registros, erro }) => ({ nome, ultima_coleta, registros, erro })) },
      { ...modulos[1], acesso: false, venda_ativa: true, preco_centavos: 4990, fontes: [] },
    ]
    const html = render(<MercadosInicio />, [[['mercados-catalogo', 'org-1'], catalogo]])
    expect(html).toContain('Meus mercados')
    expect(html).toContain('Caixa Econômica Federal')
    expect(html).toContain('3.790 anúncios')
    expect(html).toContain('Plataformas de origem em integração')
    expect(html).toContain('Contratar')
  })
})
