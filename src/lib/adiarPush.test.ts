import { describe, expect, it } from 'vitest'
import { adiado, lerAdiamento, proximoAdiamento } from './adiarPush'

describe('adiamento do pedido de notificações', () => {
  const agora = Date.parse('2026-12-11T12:00:00Z')
  const dia = 864e5
  it('cresce a cada "Agora não": 3, 7 e depois 30 dias', () => {
    const a1 = proximoAdiamento(null, agora)
    expect(a1).toEqual({ ate: agora + 3 * dia, vezes: 1 })
    const a2 = proximoAdiamento(a1, agora)
    expect(a2.ate).toBe(agora + 7 * dia)
    const a3 = proximoAdiamento(a2, agora)
    expect(a3.ate).toBe(agora + 30 * dia)
    expect(proximoAdiamento(a3, agora).ate).toBe(agora + 30 * dia)
  })
  it('vale até a data e ignora valores estragados', () => {
    expect(adiado({ ate: agora + 1, vezes: 1 }, agora)).toBe(true)
    expect(adiado({ ate: agora - 1, vezes: 1 }, agora)).toBe(false)
    expect(adiado(null, agora)).toBe(false)
    expect(lerAdiamento('xyz')).toBeNull()
    expect(lerAdiamento('{"ate":"amanhã"}')).toBeNull()
    expect(lerAdiamento(null)).toBeNull()
  })
})
