import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }))
const { default: FilaIAs } = await import('./FilaIAs')

describe('Fila de IAs no master', () => {
  it('nova: começa com o Gemini e avisa o que só ele faz e o risco dos planos grátis', () => {
    const html = renderToStaticMarkup(<FilaIAs aoSalvar={async () => {}} />)
    expect(html).toContain('Fila de IAs (gratuitas)')
    expect(html).toContain('gemini-2.5-flash')
    expect(html).toContain('pesquisa fornecedores na internet')
    expect(html).toContain('usar os pedidos para treinar')
    expect(html).toContain('Adicionar IA à fila')
  })
  it('salva: mostra a ordem, os finais das chaves e nunca a chave', () => {
    const html = renderToStaticMarkup(<FilaIAs aoSalvar={async () => {}} salva={{ modelos: ['groq|llama-3.3-70b-versatile', 'google|gemini-2.5-flash'], ativa: true, final: 'ab12,cd34', limite_mensal: 100, updated_at: 'x' }} />)
    expect(html).toContain('Em uso nos agentes')
    expect(html).toContain('llama-3.3-70b-versatile')
    expect(html).toContain('Chave salva ••••ab12')
    expect(html).toContain('Chave salva ••••cd34')
    expect(html.indexOf('llama-3.3')).toBeLessThan(html.indexOf('value="gemini-2.5-flash"'))
  })
})
