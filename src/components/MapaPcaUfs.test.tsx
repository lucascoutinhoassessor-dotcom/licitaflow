import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import MapaPcaUfs from './MapaPcaUfs'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

describe('Mapa do PCA por UF', () => {
  it('identifica as 27 UFs e distingue registros verificados de cobertura ausente', () => {
    const html = renderToStaticMarkup(<MapaPcaUfs porUf={[{id:'MG',itens:12}]} semUf={2} uf="" consultando={false} aoFiltrar={() => {}} />)
    expect(html.match(/role="button"/g)).toHaveLength(27)
    expect(html.match(/tabindex="0"/g)).toHaveLength(27)
    expect(html).toContain('Minas Gerais (MG): 12 itens verificados')
    expect(html).toContain('Bahia (BA): Sem registro no recorte')
    expect(html).toContain('2 itens sem UF informada não entram no mapa.')
    expect(html).not.toContain('Bahia (BA): 0')
  })

  it('mantém o estado ativo selecionável e oferece limpar o filtro mesmo sem resultado', () => {
    const html = renderToStaticMarkup(<MapaPcaUfs uf="BA" consultando={false} aoFiltrar={() => {}} />)
    expect(html).toContain('aria-label="Bahia (BA): Sem registro no recorte" aria-pressed="true"')
    expect(html).toContain('Minas Gerais (MG): Fora do filtro atual')
    expect(html).toContain('Limpar estado')
  })
})
