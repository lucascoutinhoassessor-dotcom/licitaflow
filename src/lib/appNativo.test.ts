import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { abrirAjustesNotificacoesDoApp, estadoNotificacoesDoApp, cancelarAppNativo, esquecerRegistroApp, registrarAppNativo, tokenDoApp } from './appNativo'

const nav: Record<string, unknown> = {}
const janela: Record<string, unknown> = {}
beforeEach(() => {
  nav.userAgent = 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile LicitaForceApp/1.0.0'
  delete janela.LFSite
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('window', janela)
  esquecerRegistroApp()
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const ok = () => vi.fn(async () => new Response('{}', { status: 200 }))

describe('avisos no app Android', () => {
  it('fora do app não há token', () => {
    janela.LFSite = { tokenPush: () => 'x'.repeat(40) }
    nav.userAgent = 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile'
    expect(tokenDoApp()).toBe('')
  })

  it('não repete a inscrição recente da mesma conta e token', async () => {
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

  it('renova a inscrição depois do intervalo, inclusive após voltar ao app', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    janela.LFSite = { tokenPush: () => 'tok'.repeat(10) }
    const f = ok()
    expect(await registrarAppNativo('u1', 'acesso', f)).toBe(true)
    vi.setSystemTime(1000 + 14 * 60_000)
    expect(await registrarAppNativo('u1', 'acesso', f)).toBe(false)
    vi.setSystemTime(1000 + 15 * 60_000)
    expect(await registrarAppNativo('u1', 'acesso', f)).toBe(true)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it.each(['bloqueado', 'indisponivel', 'aguardando', 'permitido'] as const)('lê o estado nativo %s', (estado) => {
    janela.LFSite = { estadoNotificacoes: () => estado }
    expect(estadoNotificacoesDoApp()).toBe(estado)
  })

  it('não confunde um APK anterior ou uma ponte inválida com notificações permitidas', () => {
    expect(estadoNotificacoesDoApp()).toBe('app-antigo')
    expect(abrirAjustesNotificacoesDoApp()).toBe(false)
    janela.LFSite = { estadoNotificacoes: () => 'resultado estranho' }
    expect(estadoNotificacoesDoApp()).toBe('app-antigo')
  })

  it('abre os ajustes só com a ponte do app normal', () => {
    const abrirAjustesNotificacoes = vi.fn()
    janela.LFSite = { abrirAjustesNotificacoes }
    expect(abrirAjustesNotificacoesDoApp()).toBe(true)
    nav.userAgent = 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile'
    expect(estadoNotificacoesDoApp()).toBeNull()
    expect(abrirAjustesNotificacoesDoApp()).toBe(false)
    expect(abrirAjustesNotificacoes).toHaveBeenCalledTimes(1)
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
})
