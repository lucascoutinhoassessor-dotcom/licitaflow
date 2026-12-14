import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import CheckoutPremium, { CondicoesCartao, StatusPrimeiraCobranca } from './CheckoutPremium'

const { conta } = vi.hoisted(() => ({
  conta: { user: { id: 'user-teste', email: 'teste@example.test' } as { id: string; email: string } | null, orgInacessivel: false },
}))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: conta.user, carregando: false }) }))
vi.mock('@/hooks/useCatalogoPlanos', () => ({ useCatalogoPlanos: () => ({ data: [{ id: 'profissional', ativo: true, mensal_centavos: 10000, anual_centavos: 100000, nome: 'Profissional' }] }) }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({ data: queryKey[0] === 'checkout-conta'
    ? conta.orgInacessivel ? { org: null, assinatura: null, orgInacessivel: true } : { org: 'org-teste', assinatura: { status: 'ativa' } }
    : undefined }),
  useQueryClient: () => ({}),
}))
function checkout(location = '/cliente/checkout') {
  return renderToStaticMarkup(<StaticRouter basename="/cliente" location={location}><CheckoutPremium /></StaticRouter>)
}
beforeEach(() => { conta.user = { id: 'user-teste', email: 'teste@example.test' }; conta.orgInacessivel = false })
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
it('um link de outra organização pede a conta do pedido e não oferece outra compra', () => {
  conta.orgInacessivel = true
  const html = checkout('/cliente/checkout?org=org-do-pedido')
  expect(html).toContain('Trocar de conta')
  expect(html).not.toContain('CPF ou CNPJ')
})
it('preserva o pedido no retorno após o login', () => {
  conta.user = null
  const html = checkout('/cliente/checkout?org=org-do-pedido')
  expect(html).toContain('/cliente/entrar?voltar=%2Fcheckout%3Forg%3Dorg-do-pedido')
})

it('apresenta condições mensais e anuais sem depender de exibir o Pix', () => {
  const mensal = renderToStaticMarkup(<CondicoesCartao valor={39700} ciclo="mensal" />)
  const anual = renderToStaticMarkup(<CondicoesCartao ciclo="anual" />)
  expect(mensal).toMatch(/397,00/)
  expect(mensal).toContain('À vista, sem parcelamento')
  expect(mensal).toContain('Renovação mensal')
  expect(anual).toContain('Renovação anual')
  expect(anual).toContain('O valor será confirmado')
  expect(anual).not.toContain('QR Code')
})

it('separa escolha da forma, total e resumo no checkout público', () => {
  conta.user = null
  const html = checkout()
  expect(html).toContain('Finalize sua assinatura')
  expect(html).toContain('Forma de pagamento')
  expect(html).toContain('Pague com QR Code ou Copia e Cola')
  expect(html).toContain('Renovação automática no cartão')
  expect(html).toContain('Resumo da assinatura')
  expect(html).toContain('R$')
  expect(html).not.toContain('Pedido registrado')
  expect(html).not.toContain('Efí')
  expect(html).toMatch(/<div id="pagamento"[^>]*hidden/)
})

it('apresenta a espera sem confundir consulta com cobrança ou confirmação', () => {
  const markup = renderToStaticMarkup(<StaticRouter location="/checkout"><StatusPrimeiraCobranca pedido="referencia-teste" consultando={true} reconsultar={() => {}} /></StaticRouter>)
  expect(markup).toContain('Conferindo a cobrança com o Asaas')
  expect(markup).toContain('Consultar este pagamento')
  expect(markup).toContain('Ver referência')
  expect(markup).not.toContain('Pedido registrado')
  expect(markup).not.toContain('Pagamento confirmado')
})
