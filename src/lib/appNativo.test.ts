import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { avisarNaoLidasAoApp, cancelarAppNativo, esquecerRegistroApp, registrarAppNativo, tokenDoApp } from './appNativo'

const nav: Record<string, unknown> = {}
const janela: Record<string, unknown> = {}
beforeEach(() => {
  nav.userAgent = 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile LicitaForceApp/1.0.0'
  delete janela.LFSite
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('window', janela)
  esquecerRegistroApp()
})
afterEach(() => vi.unstubAllGlobals())

const ok = () => vi.fn(async () => new Response('{}', { status: 200 }))

describe('avisos no app Android', () => {
  it('fora do app não há token', () => {
    janela.LFSite = { tokenPush: () => 'x'.repeat(40) }
    nav.userAgent = 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile'
    expect(tokenDoApp()).toBe('')
  })

  it('registra o aparelho uma vez por conta e token', async () => {
    janela.LFSite = { tokenPush: () => 'tok'.repeat(10) }
    const f = ok()
    expect(await registrarAppNativo('u1', 'acesso', f)).toBe(true)
    expect(await registrarAppNativo('u1', 'acesso', f)).toBe(false)
    expect(f).toHaveBeenCalledTimes(1)
    const [url, op] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/push')
    expect(JSON.parse(String(op.body))).toEqual({ acao: 'inscrever-app', token: 'tok'.repeat(10) })
    expect((op.headers as Record<string, string>).Authorization).toBe('Bearer acesso')
    expect(await registrarAppNativo('u2', 'outro', f)).toBe(true)
  })

  it('sem token ainda não chama nada', async () => {
    janela.LFSite = { tokenPush: () => '' }
    const f = ok()
    expect(await registrarAppNativo('u1', 'acesso', f)).toBe(false)
    expect(f).not.toHaveBeenCalled()
  })

  it('ao sair, cancela o aparelho', async () => {
    janela.LFSite = { tokenPush: () => 'tok'.repeat(10) }
    const f = ok()
    expect(await cancelarAppNativo('acesso', f)).toBe(true)
    expect(JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body)).acao).toBe('cancelar-app')
  })

  it('o número do ícone segue o sino', () => {
    const naoLidas = vi.fn()
    janela.LFSite = { naoLidas }
    avisarNaoLidasAoApp(1)
    avisarNaoLidasAoApp(-1)
    expect(naoLidas).toHaveBeenCalledTimes(1)
    expect(naoLidas).toHaveBeenCalledWith(1)
  })
})
