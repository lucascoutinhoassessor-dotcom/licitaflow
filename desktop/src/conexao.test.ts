import { afterEach, expect, it, vi } from 'vitest'
import conexao from './conexao.cjs'

afterEach(() => vi.useRealTimers())

it('libera o ciclo e cancela uma chamada pendurada mesmo se o transporte ignora o cancelamento', async () => {
  vi.useFakeTimers()
  let sinal: AbortSignal
  const fetcher = conexao.criarFetchComLimite((_input, init) => {
    sinal = init.signal
    return new Promise(() => {})
  })
  const resultado = expect(fetcher('https://db.example/rest/v1/pav_sessoes')).rejects.toMatchObject({ name: 'TimeoutError' })
  await vi.advanceTimersByTimeAsync(15000)
  await resultado
  expect(sinal!.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('respeita cancelamento da conta e não envia uma chamada já cancelada', async () => {
  const transporte = vi.fn()
  const fetcher = conexao.criarFetchComLimite(transporte)
  const controller = new AbortController()
  controller.abort(new Error('Conta alterada'))
  await expect(fetcher('https://db.example', { signal: controller.signal })).rejects.toThrow('Conta alterada')
  expect(transporte).not.toHaveBeenCalled()
})

it('não repete uma escrita que recebeu erro e libera recursos quando a resposta chega', async () => {
  vi.useFakeTimers()
  const resposta = new Response('upstream request timeout', { status: 504 })
  const transporte = vi.fn().mockResolvedValue(resposta)
  const fetcher = conexao.criarFetchComLimite(transporte)
  await expect(fetcher('https://db.example', { method: 'POST', body: '{}' })).resolves.toBe(resposta)
  expect(transporte).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('distingue servidor lento de credenciais incorretas', () => {
  expect(conexao.mensagemErroDeConexao(new Error('upstream request timeout'))).toContain('servidor do LicitaForce')
  expect(conexao.mensagemErroDeConexao({ name: 'TimeoutError', message: '' })).toContain('servidor do LicitaForce')
  expect(conexao.mensagemErroDeConexao({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' })).toContain('servidor do LicitaForce')
  expect(conexao.mensagemErroDeConexao(new Error('Invalid login credentials'))).toBe(null)
})
