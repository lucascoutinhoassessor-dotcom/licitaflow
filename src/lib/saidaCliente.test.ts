import { afterEach, describe, expect, it, vi } from 'vitest'
import { confirmarSaidaDaSessao, mostrarAtalhoDeEntrada, sairDaAreaCliente } from './saidaCliente'

afterEach(() => vi.useRealTimers())

describe('saída da sessão no cliente', () => {
  it('usa só a sessão atual e abre a entrada canônica somente depois da confirmação', async () => {
    let liberar!: (valor: { error: unknown }) => void
    const signOut = vi.fn(() => new Promise<{error:unknown}>(r => { liberar = r }))
    const abrir = vi.fn()
    const acao = sairDaAreaCliente(async () => { await confirmarSaidaDaSessao(signOut); return true }, abrir)
    await Promise.resolve()
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(abrir).not.toHaveBeenCalled()
    liberar({ error: null })
    await acao
    expect(abrir).toHaveBeenCalledTimes(1)
    expect(abrir).toHaveBeenCalledWith('/cliente/entrar?voltar=%2Fapp')
  })
  it('não navega se o SDK devolve erro ou rejeita', async () => {
    const erro = new Error('indisponível')
    const abrir = vi.fn()
    for (const fn of [async () => ({ error: erro }), async () => { throw erro }]) {
      await expect(confirmarSaidaDaSessao(fn)).rejects.toBe(erro)
      await sairDaAreaCliente(() => confirmarSaidaDaSessao(fn).then(() => true, () => false), abrir)
      expect(abrir).not.toHaveBeenCalled()
    }
  })
  it('libera a interface depois de 15s sem interpretar silêncio como saída', async () => {
    vi.useFakeTimers()
    const abrir = vi.fn()
    let liberar!: (r: {error:unknown}) => void
    const signOut = vi.fn(() => new Promise<{error:unknown}>(r => { liberar = r }))
    const acao = sairDaAreaCliente(() => confirmarSaidaDaSessao(signOut).then(() => true, () => false), abrir)
    await vi.advanceTimersByTimeAsync(14_999)
    expect(abrir).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await acao
    expect(abrir).not.toHaveBeenCalled()
    liberar({ error: null })
    await vi.advanceTimersByTimeAsync(1)
    expect(abrir).not.toHaveBeenCalled()
  })
  it('não sugere o atalho na entrada, recuperação, checkout ou Master', () => {
    for (const p of ['/cliente/app', '/cliente/app/processos/1', '/app/']) expect(mostrarAtalhoDeEntrada(p)).toBe(true)
    for (const p of ['/cliente/entrar', '/cliente/redefinir-senha', '/checkout', '/master', '/app-outro', '/']) expect(mostrarAtalhoDeEntrada(p)).toBe(false)
  })
})
