import { afterEach, expect, it, vi } from 'vitest'
import { useConteudoSite } from './useConteudoSite'

const m = vi.hoisted(() => ({ consulta: vi.fn(), rpc: vi.fn() }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (q: unknown) => { m.consulta(q); return { data: undefined, isLoading: true } },
}))
vi.mock('@/lib/supabase', () => ({ supabasePublico: { rpc: m.rpc } }))

function iniciar(signal = new AbortController().signal) {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- useQuery is mocked to capture the options without a React render.
  useConteudoSite()
  const q = m.consulta.mock.lastCall?.[0] as { queryFn: (p: { signal: AbortSignal }) => Promise<unknown> }
  return q.queryFn({ signal })
}

function rpcPendente() {
  const abortSignal = vi.fn((signal: AbortSignal) => new Promise((_, rejeitar) => {
    signal.addEventListener('abort', () => rejeitar(new Error('consulta abortada')), { once: true })
  }))
  m.rpc.mockReturnValue({ abortSignal })
  return abortSignal
}

afterEach(() => { vi.useRealTimers(); m.rpc.mockReset(); m.consulta.mockClear() })

it('preserva o conteúdo publicado quando a consulta responde', async () => {
  const dados = { secoes: [] }
  m.rpc.mockReturnValue({ abortSignal: vi.fn().mockResolvedValue({ data: dados, error: null }) })
  await expect(iniciar()).resolves.toEqual(dados)
  expect(m.rpc).toHaveBeenCalledWith('site_publico')
})

it('aborta consulta pública pendurada em oito segundos', async () => {
  vi.useFakeTimers()
  const abortSignal = rpcPendente()
  const rejeicao = expect(iniciar()).rejects.toThrow('demorou demais')
  await vi.advanceTimersByTimeAsync(8_000)
  await rejeicao
  expect(abortSignal.mock.calls[0][0].aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('encerra espera e limpa o relógio quando a página é abandonada', async () => {
  vi.useFakeTimers()
  rpcPendente()
  const controle = new AbortController()
  const rejeicao = expect(iniciar(controle.signal)).rejects.toThrow('interrompida')
  controle.abort()
  await rejeicao
  expect(vi.getTimerCount()).toBe(0)
})

it('libera a página em oito segundos mesmo quando o cliente ignora o cancelamento', async () => {
  vi.useFakeTimers()
  const abortSignal = vi.fn((_signal: AbortSignal) => new Promise(() => {}))
  m.rpc.mockReturnValue({ abortSignal })
  const rejeicao = expect(iniciar()).rejects.toThrow('demorou demais')
  await vi.advanceTimersByTimeAsync(8_000)
  await rejeicao
  expect(abortSignal.mock.calls[0][0].aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
