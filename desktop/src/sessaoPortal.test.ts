import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import sp from './sessaoPortal.cjs'

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (exp: number) => `${b64({ alg: 'HS256' })}.${b64({ sub: 'x', exp })}.assinatura`

function rodar(token: string | null) {
  const sessionStorage = { getItem: (k: string) => (k === 'accessToken' ? token : null) }
  return vm.runInNewContext(sp.CODIGO_SESSAO, { sessionStorage, atob: (s: string) => Buffer.from(s, 'base64').toString('binary') })
}

describe('sessão do portal lida na página', () => {
  it('sem token não há sessão', () => {
    expect(rodar(null)).toBeNull()
    expect(sp.sessaoValida(rodar(null))).toBe(false)
  })

  it('devolve marca e vencimento, nunca o token', () => {
    const t = jwt(2_000_000_000)
    const s = rodar(t)
    expect(s.exp).toBe(2_000_000_000_000)
    expect(s.marca).toMatch(/^[0-9a-z]{1,7}$/)
    expect(JSON.stringify(s)).not.toContain(t.split('.')[1])
    expect(rodar(t).marca).toBe(s.marca)
    expect(rodar(jwt(2_000_000_001)).marca).not.toBe(s.marca)
  })

  it('token válido reconhece o login; vencido ou já recusado, não', () => {
    const agora = 1_900_000_000_000
    const s = rodar(jwt(2_000_000_000))
    expect(sp.sessaoValida(s, { agora })).toBe(true)
    expect(sp.sessaoValida(rodar(jwt(1_800_000_000)), { agora })).toBe(false)
    expect(sp.sessaoValida(s, { agora, recusada: s.marca })).toBe(false)
    expect(sp.sessaoValida(s, { agora, recusada: 'outra' })).toBe(true)
  })

  it('token sem vencimento legível vale (o portal confere de verdade)', () => {
    expect(sp.sessaoValida(rodar('nao-e-jwt'))).toBe(true)
  })
})
