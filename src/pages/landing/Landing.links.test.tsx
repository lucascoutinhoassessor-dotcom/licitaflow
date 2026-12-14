import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { expect, it, vi } from 'vitest'
import { conteudoPadrao } from '@/lib/conteudoSite'
import Landing, { PaginaLanding } from './Landing'

vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/hooks/useDiasTeste', () => ({ useDiasTeste: () => 0 }))
vi.mock('@/hooks/useConteudoSite', () => ({ useConteudoSite: () => ({ conteudo: conteudoPadrao(), carregando: true }) }))
vi.mock('@/components/InstalarApp', () => ({ InstalarApp: () => null }))

it('abre checkout e painel editáveis na aba atual, inclusive sob /cliente', () => {
  const c = conteudoPadrao()
  c.secoes = []
  c.menu.cadastro = { texto: 'Garantir meu acesso', link: '/cliente/checkout?cupom=TESTE' }
  c.menu.links = [
    { texto: 'Abrir painel', link: 'https://licitaforce.com.br/cliente/app' },
    { texto: 'Externo', link: 'https://publico.example/' },
  ]
  const html = renderToStaticMarkup(<StaticRouter basename="/cliente" location="/cliente/"><PaginaLanding conteudo={c} /></StaticRouter>)
  const link = (texto: string) => html.match(new RegExp('<a[^>]*>' + texto + '</a>'))?.[0]
  expect(link('Garantir meu acesso')).toMatch(/href="\/cliente\/checkout\?cupom=TESTE"/)
  expect(link('Abrir painel')).toMatch(/href="\/cliente\/app"/)
  expect(link('Abrir painel')).not.toContain('target=')
  expect(link('Externo')).toContain('target="_blank"')
})

it('mantém acesso à conta visível antes do conteúdo público responder', () => {
  const html = renderToStaticMarkup(<StaticRouter location="/"><Landing /></StaticRouter>)
  expect(html).toContain('role="status"')
  expect(html).toContain('href="/cliente/entrar?voltar=%2Fapp"')
  expect(html).toContain('Entrar no LicitaForce')
})
