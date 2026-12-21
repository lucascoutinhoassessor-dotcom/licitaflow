import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import IAsPlataforma from './IAsPlataforma'
import CentralInteligenciaDesativada from './CentralInteligenciaDesativada'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }))
vi.mock('@/components/AssistenteComercial', () => ({ AssistenteComercialMaster: () => null }))
vi.mock('@/components/master/GeminiPorCliente', () => ({ default: () => null }))
vi.mock('@/components/master/PassoAPassoFornecedores', () => ({ default: () => null }))
vi.mock('@/components/master/FilaIAs', () => ({ default: () => null }))

const montarMaster = (rota: string) => renderToStaticMarkup(
  <MemoryRouter initialEntries={[rota]}>
    <QueryClientProvider client={new QueryClient()}><IAsPlataforma /></QueryClientProvider>
  </MemoryRouter>,
)

it('informa que a Central está desativada sem formulário, operação ou credenciais', () => {
  const html = renderToStaticMarkup(<CentralInteligenciaDesativada />)
  expect(html).toContain('role="region"')
  expect(html).toContain('Central de Inteligência')
  expect(html).toContain('Desativada')
  expect(html).not.toMatch(/<(?:form|button|input|select|textarea|a)(?:[>\s])/)
})

it('aparece no Master → IA dos agentes sem depender das configurações antigas', () => {
  expect(montarMaster('/master/ias-agentes')).toContain('central-inteligencia-titulo')
})

it('não aparece no Master → IA do assistente dos clientes', () => {
  expect(montarMaster('/master/ias')).not.toContain('central-inteligencia-titulo')
})
