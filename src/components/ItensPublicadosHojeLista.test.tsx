import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import ItensPublicadosHojeLista from './ItensPublicadosHojeLista'

describe('lista sob demanda do card de itens', () => {
  it('mostra o controle de abertura sem buscar nem simular uma lista vazia', () => {
    const carregar=vi.fn()
    const html=renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
      <ItensPublicadosHojeLista escopo={['org','2026-12-21','recorte']} carregar={carregar} />
    </QueryClientProvider>)
    expect(html).toContain('<summary')
    expect(html).toContain('Ver itens publicados hoje')
    expect(html).not.toContain('Nenhum item')
    expect(carregar).not.toHaveBeenCalled()
  })
})
