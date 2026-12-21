import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/components/GuiaAtivacaoCliente', () => ({
  default: () => <aside>Libere e configure suas funções</aside>,
}))
vi.mock('@/components/QuadroInformativo', () => ({ default: () => null }))
vi.mock('@/components/PlanoDeHoje', () => ({ default: () => null }))
vi.mock('@/components/RecomendadasRadar', () => ({ default: () => null }))
vi.mock('@/components/ResumoEditaisHoje', () => ({ default: () => null }))
vi.mock('@/components/AgendaSemana', () => ({ default: () => null }))
vi.mock('@/hooks/useModulos', () => ({
  useFiltrosLiberados: () => ({ estados: null }),
  useModulos: () => ({ estados: null, falha: false }),
}))
vi.mock('@/hooks/useDados', () => ({ useLista: () => ({ data: [] }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: 1 }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { user_metadata: { nome: 'Cliente' } } }) }))
vi.mock('@/providers/OrgProvider', () => ({
  useOrg: () => ({ org: { id: 'empresa-teste' }, empresas: [], empresa: null }),
}))

import Painel from './Painel'

describe('painel inicial do cliente', () => {
  it('abre com as ações do cliente, sem montar o catálogo de liberações', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/cliente/app"><Painel /></StaticRouter>)

    expect(html).toContain('Olá')
    expect(html).toContain('Pesquisar oportunidades')
    expect(html).toContain('Abrir meus processos')
    expect(html).not.toContain('Libere e configure suas funções')
  })
})
