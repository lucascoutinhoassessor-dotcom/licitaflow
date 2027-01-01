import { afterEach, expect, it, vi } from 'vitest'
import { guardarOrigemVenda, origemVenda } from './origemVenda'
afterEach(() => vi.unstubAllGlobals())
it('guarda o código do link por 30 dias e ignora o que não é do CallBotAI', () => {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) })
  guardarOrigemVenda('?sck=outra-coisa', 0); expect(origemVenda(0)).toBeUndefined()
  guardarOrigemVenda('?plano=x&sck=cb-cmsale0000000000000001', 0)
  guardarOrigemVenda('?plano=x', 5)
  expect(origemVenda(29 * 864e5)).toBe('cb-cmsale0000000000000001')
  expect(origemVenda(31 * 864e5)).toBeUndefined()
})
