import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AvisoNavegadorInstagram, LinkAcessoLanding, oferecerPainelNaLanding } from './AcessoLanding'

it('abre a rota canônica em mesma aba, sem passar pelo redirecionamento /app ou /entrar', () => {
  const painel = renderToStaticMarkup(<LinkAcessoLanding painel>Abrir painel</LinkAcessoLanding>)
  const entrar = renderToStaticMarkup(<LinkAcessoLanding>Entrar</LinkAcessoLanding>)
  expect(painel).toContain('href="/cliente/app"')
  expect(entrar).toContain('href="/cliente/entrar"')
  expect(painel + entrar).not.toContain('target=')
})

it('não navega da prévia do Master e só orienta quem está no Instagram', () => {
  expect(renderToStaticMarkup(<LinkAcessoLanding previa>Entrar</LinkAcessoLanding>)).not.toContain('href')
  expect(renderToStaticMarkup(<AvisoNavegadorInstagram agente="Mozilla/5.0 Instagram 400.0.0.0 Android" />)).toContain('menu do Instagram')
  expect(renderToStaticMarkup(<AvisoNavegadorInstagram agente="Mozilla/5.0 Chrome" />)).toBe('')
})

it('troca a CTA de contratação genérica pelo painel só com sessão, preservando links e cupons', () => {
  expect(oferecerPainelNaLanding('/checkout', true)).toBe(true)
  expect(oferecerPainelNaLanding('/cliente/cadastro/', true)).toBe(true)
  expect(oferecerPainelNaLanding('/checkout', false)).toBe(false)
  expect(oferecerPainelNaLanding('/checkout', true, true)).toBe(false)
  expect(oferecerPainelNaLanding('/checkout?cupom=EQUIPE', true)).toBe(false)
  expect(oferecerPainelNaLanding('https://example.com/checkout', true)).toBe(false)
})
