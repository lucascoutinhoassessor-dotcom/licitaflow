import { describe, expect, it, vi } from 'vitest'
import { abrirPortalPelaPonte } from './abrir-portal.js'

describe('botão do Compras.gov.br no Vigia', () => {
  it.each([
    [true, false, false],
    [false, false, true],
    [true, true, true],
  ])('usa o modo correto (login local %s, login recusado %s)', (logado, recusado, entrar) => {
    const ponte = { portalLogado: () => logado, abrirPortalModo: vi.fn(), abrirPortal: vi.fn() }
    abrirPortalPelaPonte(ponte, recusado)
    expect(ponte.abrirPortalModo).toHaveBeenCalledTimes(1)
    expect(ponte.abrirPortalModo).toHaveBeenCalledWith(entrar)
    expect(ponte.abrirPortal).not.toHaveBeenCalled()
  })

  it('a ponte antiga continua chamável e abrir em navegador não lança erro', () => {
    const ponte = { abrirPortal: vi.fn() }
    abrirPortalPelaPonte(ponte, false)
    expect(ponte.abrirPortal).toHaveBeenCalledTimes(1)
    expect(() => abrirPortalPelaPonte(null, false)).not.toThrow()
  })
})
