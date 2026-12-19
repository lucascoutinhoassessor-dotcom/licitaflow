import { describe, expect, it } from 'vitest'
import { MARCA_ID, lerMarcasInvisiveis, marcaInvisivel } from './marcaDagua'

describe('marca secreta', () => {
  it('é invisível e volta ao identificador', () => {
    const texto = `© 2026 LicitaForce${marcaInvisivel()}`
    expect(texto.replace(/[\u200B\u200C\u2060]/g, '')).toBe('© 2026 LicitaForce')
    expect(lerMarcasInvisiveis(texto)).toEqual([MARCA_ID])
  })

  it('não acha marca em texto comum', () => {
    expect(lerMarcasInvisiveis('© 2026 Outro site')).toEqual([])
  })
})
