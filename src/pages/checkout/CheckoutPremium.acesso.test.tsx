import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import CheckoutPremium from './CheckoutPremium'

const { conta } = vi.hoisted(() => ({
  conta: { user: { id: 'user-teste', email: 'teste@example.test' } as { id: string; email: string } | null },
}))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: conta.user, carregando: false }) }))
vi.mock('@/hooks/useCatalogoPlanos', () => ({ useCatalogoPlanos: () => ({ data: [{ id: 'profissional', ativo: true, mensal_centavos: 10000, anual_centavos: 100000, nome: 'Profissional' }] }) }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({ data: queryKey[0] === 'checkout-conta' ? { org: 'org-teste', assinatura: { status: 'ativa' } } : undefined }),
  useQueryClient: () => ({}),
}))
function checkout() {
  return renderToStaticMarkup(<StaticRouter basename="/cliente" location="/cliente/checkout"><CheckoutPremium /></StaticRouter>)
}
beforeEach(() => { conta.user = { id: 'user-teste', email: 'teste@example.test' } })
it('plano ativo leva ao painel canônico na mesma aba sem checkout duplicado', () => {
  const html = checkout()
  expect(html).toContain('Seu plano já está ativo')
  expect(html).toMatch(/<a href="\/cliente\/app"[^>]*>Ir para o LicitaForce<\/a>/)
  expect(html).not.toContain('CPF ou CNPJ')
})
it('estado antigo de cobrança não mostra plano ativo depois de sair da sessão', () => {
  conta.user = null
  expect(checkout()).not.toContain('Seu plano já está ativo')
  expect(checkout()).toContain('Finalize sua assinatura')
})
