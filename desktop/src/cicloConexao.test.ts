import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
function preparar() {
  const conta = {
    org: { id: 'o1' }, atualizarPortais: vi.fn().mockResolvedValue(true),
    sinalDeVida: vi.fn().mockResolvedValue(undefined), ajustes: async () => null,
    saudeRegistros: () => ({}), enviarFila: async () => 0, enviarRegistros: async () => 0,
    erroAmigavel: (e) => e.message,
  }
  const app = { requestSingleInstanceLock: () => true, getVersion: () => '0.0.0', setAppUserModelId: vi.fn(), on: vi.fn(), whenReady: () => new Promise(() => {}) }
  const mocks = {
    electron: { app }, 'node:os': { hostname: () => 'qa' }, 'node:path': require('node:path'),
    './reinicio.cjs': { criarReinicio: () => ({ estado: {} }) },
    './conectores/comprasgov.cjs': { id: 'comprasgov', entradas: {} },
    './conectores/generico.cjs': {}, './conexao.cjs': require('./conexao.cjs'),
  }
  const mod = { exports: {} as any }
  runInNewContext(readFileSync(new URL('./main.cjs', import.meta.url), 'utf8') + '\nnuvem = conta; estrategias = {simulacao:true}; estadoUi = () => ({}); module.exports = { ciclo, status }', {
    require: (nome) => mocks[nome] ?? {}, process: { env: {}, on: vi.fn() }, __dirname: '/teste', conta, module: mod,
  })
  return { ...mod.exports, conta }
}

it('sai do estado conectado quando o servidor falha e limpa o timeout ao reconectar', async () => {
  const t = preparar()
  t.conta.sinalDeVida.mockRejectedValueOnce(new Error('upstream request timeout'))
  await t.ciclo()
  expect(t.status.conectado).toBe(false)
  expect(t.status.erro).toBe('upstream request timeout')
  await t.ciclo()
  expect(t.status.conectado).toBe(true)
  expect(t.status.erro).toBe('')
  t.conta.atualizarPortais.mockResolvedValueOnce(false)
  await t.ciclo()
  expect(t.status.conectado).toBe(false)
})

it('um ciclo lento não inicia outro ciclo simultâneo e a falha libera a próxima tentativa', async () => {
  const t = preparar()
  let falhar: (e: Error) => void
  t.conta.sinalDeVida.mockImplementationOnce(() => new Promise((_, reject) => { falhar = reject }))
  const pendente = t.ciclo()
  await Promise.resolve()
  await t.ciclo()
  expect(t.conta.sinalDeVida).toHaveBeenCalledTimes(1)
  falhar!(new Error('upstream request timeout'))
  await pendente
  await t.ciclo()
  expect(t.conta.sinalDeVida).toHaveBeenCalledTimes(2)
  expect(t.status.conectado).toBe(true)
})
