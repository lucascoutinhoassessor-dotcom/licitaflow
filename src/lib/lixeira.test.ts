import { describe, expect, it } from 'vitest'
import { textoPrazoLixeira } from './lixeira'

describe('textoPrazoLixeira', () => {
  const agora = Date.parse('2026-12-07T12:00:00Z')
  it('conta os dias que faltam para apagar de vez', () => {
    expect(textoPrazoLixeira('2026-12-07T11:00:00Z', agora)).toBe('Apagado de vez em 30 dias')
    expect(textoPrazoLixeira('2026-11-08T11:00:00Z', agora)).toBe('Apagado de vez amanhã')
    expect(textoPrazoLixeira('2026-11-01T12:00:00Z', agora)).toBe('Apagado de vez hoje')
  })
})
