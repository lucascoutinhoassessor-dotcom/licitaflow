import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EtiquetaFuncionalidade } from './EtiquetaFuncionalidade'
import { RecursoLiberado } from './RecursoLiberado'
import { FiltroLiberado } from './FiltroLiberado'

const mock = vi.hoisted(() => ({ estado: 'liberado', etiqueta: 'beta' as 'beta' | 'novo' | undefined }))
vi.mock('@/hooks/useModulos', () => ({
  useRecursos: () => ({ estado: () => mock.estado }),
  useFiltrosLiberados: () => ({ estado: () => mock.estado }),
  useEtiquetasFuncionalidades: () => () => mock.etiqueta,
}))

const layouts = [RecursoLiberado, FiltroLiberado] as const

describe('etiquetas não interferem nos controles de acesso originais', () => {
  beforeEach(() => { mock.estado = 'liberado'; mock.etiqueta = 'beta' })
  it('renderiza Beta, Novo e sem etiqueta, sem interação extra', () => {
    expect(renderToStaticMarkup(<EtiquetaFuncionalidade tipo="beta" />)).toContain('Beta')
    expect(renderToStaticMarkup(<EtiquetaFuncionalidade tipo="novo" />)).toContain('Novo')
    expect(renderToStaticMarkup(<EtiquetaFuncionalidade />)).toBe('')
  })
  for (const Tela of layouts) {
    it(`mostra apenas em ${Tela.name} efetivamente liberado`, () => {
      const markup = () => renderToStaticMarkup(<Tela id="recurso-diagnostico"><button>Controle</button></Tela>)
      expect(markup()).toContain('Beta')
      expect(markup()).toContain('<button>Controle</button>')
      mock.estado = 'em_breve'
      expect(markup()).toMatch(/<span class="[^"]*amber[^"]*">Em breve<\/span>/)
      expect(markup()).toContain('disabled=""')
      expect(markup()).not.toContain('Beta')
      mock.estado = 'oculto'
      expect(markup()).toBe('')
    })
  }
})
