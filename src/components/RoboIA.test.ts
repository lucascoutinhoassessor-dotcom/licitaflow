import { describe, expect, it } from 'vitest'
import { ajusteParaCaber } from './RoboIA'

// Celular 375x812 com o menu de baixo de 64 px: a área do robô termina 72 px acima do fim da tela.
const area = { left: 8, top: 8, right: 367, bottom: 740 }

describe('robô sempre visível no celular', () => {
  it('robô dentro da área não se mexe', () => {
    expect(ajusteParaCaber(area, { left: 300, top: 600, right: 360, bottom: 660 })).toEqual({ dx: 0, dy: 0 })
  })
  it('robô por cima do menu de baixo sobe até ficar acima dele', () => {
    expect(ajusteParaCaber(area, { left: 300, top: 760, right: 360, bottom: 820 })).toEqual({ dx: 0, dy: -80 })
  })
  it('posição vinda de uma tela maior volta para dentro', () => {
    expect(ajusteParaCaber(area, { left: 900, top: -50, right: 960, bottom: 10 })).toEqual({ dx: -593, dy: 58 })
  })
})
