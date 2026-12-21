import { describe, expect, it } from 'vitest'
import { etiquetaLiberada, etiquetaValida } from './etiquetasFuncionalidades'

describe('etiquetas são apresentação e falham fechadas', () => {
  it.each(['beta','novo'])('aceita apenas o texto editorial %s em função liberada', etiqueta => {
    expect(etiquetaValida(etiqueta)).toBe(true)
    expect(etiquetaLiberada({ processos: etiqueta }, { processos: 'liberado' }, 'processos')).toBe(etiqueta)
  })
  it.each(['oculto','em_breve','teste','beta','novo',undefined])('não mostra a etiqueta de estado %s', estado => {
    expect(etiquetaLiberada({ processos: 'beta' }, estado ? { processos: estado } : {}, 'processos')).toBeUndefined()
  })
  it('não fabrica etiqueta em cache inválido, liberação incompleta ou ausência de seleção', () => {
    for(const mapa of [undefined, {}, { processos: null }, { processos: 'foo' }]) {
      expect(etiquetaLiberada(mapa, { processos: 'liberado' }, 'processos')).toBeUndefined()
    }
    expect(etiquetaLiberada({ processos: 'beta' }, undefined, 'processos')).toBeUndefined()
    expect(etiquetaLiberada({ processos: 'beta' }, null, 'processos')).toBeUndefined()
  })
})
