import { describe, expect, it, vi } from 'vitest'
import r from './reinicio.cjs'

function montar(ocupadaIni = false) {
  let t = 1_000_000
  let ocupada = ocupadaIni
  const timers: Array<{ fn: () => void; em: number; id: number }> = []
  let seq = 0
  const relogio = {
    setTimeout: (fn: () => void, ms: number) => { const id = ++seq; timers.push({ fn, em: t + ms, id }); return id },
    clearTimeout: (id: number) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1) },
  }
  const instalar = vi.fn(), aoMudar = vi.fn()
  const reinicio = r.criarReinicio({ ocupada: () => ocupada, instalar, aoMudar, agora: () => t, relogio })
  const passar = (ms: number) => {
    t += ms
    for (const x of [...timers].filter((x) => x.em <= t)) { timers.splice(timers.indexOf(x), 1); x.fn() }
  }
  return { reinicio, instalar, aoMudar, passar, ocupar: (v: boolean) => { ocupada = v } }
}

describe('contagem da atualização', () => {
  it('mostra a contagem de 60 s e reinicia no fim', () => {
    const m = montar()
    m.reinicio.conferir()
    expect(m.aoMudar).toHaveBeenCalledWith({ comecou: true })
    expect(m.reinicio.estado.reiniciarEm).toBe(1_000_000 + r.ESPERA_MS)
    m.reinicio.conferir() // conferências seguintes não recomeçam a contagem
    expect(m.reinicio.estado.reiniciarEm).toBe(1_000_000 + r.ESPERA_MS)
    m.passar(59_000)
    expect(m.instalar).not.toHaveBeenCalled()
    m.passar(1_000)
    expect(m.instalar).toHaveBeenCalledTimes(1)
  })

  it('com a máquina de lances ligada espera ela parar e só então conta', () => {
    const m = montar(true)
    m.reinicio.conferir()
    expect(m.reinicio.estado.aguardandoMaquina).toBe(true)
    expect(m.reinicio.estado.reiniciarEm).toBeNull()
    m.passar(10 * 60_000)
    expect(m.instalar).not.toHaveBeenCalled()
    m.ocupar(false)
    m.reinicio.conferir()
    expect(m.reinicio.estado.aguardandoMaquina).toBe(false)
    m.passar(r.ESPERA_MS)
    expect(m.instalar).toHaveBeenCalledTimes(1)
  })

  it('máquina ligada no meio da contagem cancela o reinício', () => {
    const m = montar()
    m.reinicio.conferir()
    m.passar(30_000)
    m.ocupar(true)
    m.passar(30_000)
    expect(m.instalar).not.toHaveBeenCalled()
    expect(m.reinicio.estado.aguardandoMaquina).toBe(true)
  })

  it('adiar some com a contagem por 10 minutos', () => {
    const m = montar()
    m.reinicio.conferir()
    m.reinicio.adiar()
    expect(m.reinicio.estado.reiniciarEm).toBeNull()
    m.passar(r.ESPERA_MS)
    expect(m.instalar).not.toHaveBeenCalled()
    m.passar(5 * 60_000); m.reinicio.conferir()
    expect(m.reinicio.estado.reiniciarEm).toBeNull()
    m.passar(5 * 60_000); m.reinicio.conferir()
    expect(m.reinicio.estado.reiniciarEm).not.toBeNull()
    m.passar(r.ESPERA_MS)
    expect(m.instalar).toHaveBeenCalledTimes(1)
  })
})
