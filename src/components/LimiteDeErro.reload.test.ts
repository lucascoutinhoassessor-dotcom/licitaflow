import { afterEach, expect, it, vi } from 'vitest'
import { recarregarParaVersaoNova } from './LimiteDeErro'
import { iniciarOperacaoCritica } from '@/lib/operacaoCritica'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('não reinicia o laço após 30 segundos na mesma versão', () => {
  vi.useFakeTimers()
  const valores = new Map<string, string>()
  const reload = vi.fn()
  vi.stubGlobal('window', { location: { reload } })
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => valores.get(k) ?? null, setItem: (k: string, v: string) => valores.set(k, v) })
  expect(recarregarParaVersaoNova()).toBe(true)
  vi.advanceTimersByTime(60_000)
  expect(recarregarParaVersaoNova()).toBe(false)
  expect(reload).toHaveBeenCalledTimes(1)
})

it('sem armazenamento não inicia recarregamentos automáticos repetidos', () => {
  const reload = vi.fn()
  vi.stubGlobal('window', { location: { reload } })
  vi.stubGlobal('sessionStorage', { getItem: () => { throw Error('indisponível') } })
  expect(recarregarParaVersaoNova()).toBe(false)
  expect(reload).not.toHaveBeenCalled()
})

it('preserva uma operação crítica em andamento', () => {
  const reload = vi.fn()
  vi.stubGlobal('window', { location: { reload } })
  const concluir = iniciarOperacaoCritica('pagamento')
  try { expect(recarregarParaVersaoNova()).toBe(false) }
  finally { concluir() }
  expect(reload).not.toHaveBeenCalled()
})
