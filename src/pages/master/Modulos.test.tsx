import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import Modulos from './Modulos'

vi.mock('@/lib/supabase', () => ({ supabase: {}, mensagemErro: String }))

function tela(registros: Record<string, unknown>) {
  const qc = new QueryClient()
  qc.setQueryData(['admin-modulos'], registros)
  return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><Modulos /></MemoryRouter></QueryClientProvider>)
}
const reg = (estado: string, etiqueta: string | null = null) => ({ estado, orgs_teste: [], planos: [], etiqueta })

it('permite etiquetar função liberada por padrão que nunca foi salva no Master', () => {
  const html = tela({ juridico: reg('liberado', 'beta') })
  expect(html).toContain('aria-label="Etiqueta de Saúde financeira do órgão"')
  expect(html).toContain('aria-label="Etiqueta de Jurídico"')
})
it('não oferece etiqueta para função oculta nem quando o banco não tem a coluna', () => {
  expect(tela({ juridico: reg('liberado'), 'recurso-agente-termometro': reg('oculto') })).not.toContain('Etiqueta de Saúde financeira do órgão')
  expect(tela({ juridico: { estado: 'liberado', orgs_teste: [] } })).not.toContain('Etiqueta de ')
})
