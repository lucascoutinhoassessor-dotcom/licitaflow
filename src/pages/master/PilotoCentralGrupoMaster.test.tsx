import { expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ fetchComSessao: vi.fn() }))
const { motivosParado } = await import('./PilotoCentralGrupoMaster')
const a = { empresa: 'Empresa A', limite: 15, ativo: true, proativas: false, oportunidades: true, hoje: 2 }
const continua = { estado: 'vinculado' as const, expiraEm: '2126-01-01T00:00:00Z' }
const temporaria = { estado: 'vinculado' as const, expiraEm: new Date(Date.now() + 3600_000).toISOString() }

it('não acusa problema quando o assistente pode responder', () => {
  expect(motivosParado(a, continua)).toEqual([])
  expect(motivosParado({ ...a, hoje: null }, continua)).toEqual([])
})
it('separa limite esgotado, teto temporário e configuração que bloqueia', () => {
  expect(motivosParado({ ...a, hoje: 15 }, continua)).toEqual([expect.stringContaining('limite de hoje acabou')])
  expect(motivosParado({ ...a, hoje: 3 }, temporaria)).toEqual([expect.stringContaining('só 3 perguntas')])
  expect(motivosParado({ ...a, proativas: true }, continua)).toEqual([expect.stringContaining('proativas')])
  expect(motivosParado({ ...a, ativo: false, oportunidades: false }, continua)).toHaveLength(2)
})
