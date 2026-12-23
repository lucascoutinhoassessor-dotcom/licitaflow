import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CabecalhoPagina } from '@/components/ui'
import { EtiquetaDaTela, ProvedorEtiquetaDaTela } from './EtiquetaDaTela'

const mock = vi.hoisted(() => ({ tags: {} as Record<string, 'beta' | 'novo'> }))
vi.mock('@/hooks/useModulos', () => ({ useEtiquetasFuncionalidades: () => (id: string) => mock.tags[id] }))

const tela = (rota: string) => renderToStaticMarkup(<MemoryRouter initialEntries={[rota]}><ProvedorEtiquetaDaTela>
  <CabecalhoPagina titulo="Tela" /><h2>Próprio<EtiquetaDaTela /></h2>
</ProvedorEtiquetaDaTela></MemoryRouter>)

describe('a tela mostra a mesma etiqueta definida no Master', () => {
  beforeEach(() => { mock.tags = {} })
  it('mostra Beta em azul nos dois tipos de título', () => {
    mock.tags = { 'recurso-agente-sentinela': 'beta' }
    const html = tela('/app/agentes/sentinela')
    expect(html.match(/>Beta</g)).toHaveLength(2)
    expect(html).toContain('sky')
    expect(html).not.toContain('amber')
  })
  it('sem etiqueta no Master não escreve nada, nem vaza de outra tela', () => {
    mock.tags = { agentes: 'beta', 'recurso-agente-sentinela': 'beta' }
    expect(tela('/app/agentes/radar')).not.toContain('>Beta<')
  })
  it('no Jurídico a peça tem precedência e o atalho da Central também vale', () => {
    mock.tags = { 'recurso-agente-juridico': 'beta' }
    expect(tela('/app/juridico/recurso')).toContain('>Beta<')
    mock.tags['recurso-juridico-recurso'] = 'novo'
    expect(tela('/app/juridico/recurso')).toContain('>Novo<')
  })
  it('fora do app do cliente o título fica sem selo', () => {
    expect(renderToStaticMarkup(<CabecalhoPagina titulo="Master" />)).not.toContain('Beta')
  })
})
