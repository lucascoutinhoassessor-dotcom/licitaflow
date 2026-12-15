import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('o sinal do desktop só publica carimbo válido de leitura confirmada, sem inventar leitura pelo login', () => {
  const source = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')
  const app = {
    requestSingleInstanceLock: () => true, getVersion: () => '0.0.0', setAppUserModelId: vi.fn(), on: vi.fn(),
    whenReady: () => new Promise(() => {}),
  }
  const mocks = {
    electron: { app }, 'node:os': { hostname: () => 'qa' },
    'node:path': { join: (...args: string[]) => args.join('/') },
    './reinicio.cjs': { criarReinicio: () => ({ estado: {} }) },
  }
  const estado = (ultima: string | null) => runInNewContext(source + `
    estrategias = {simulacao: true};
    portais.set('comprasgov', {logado: true, ctx: {estado: new Map()}});
    vigiaStatus.ultimaLeitura = ultima;
    estadoMaquina()`, {
    require: (name: keyof typeof mocks) => mocks[name] ?? {},
    process: { env: {}, on: vi.fn() }, __dirname: '/teste', ultima,
  })
  const carimbo = new Date(Date.now() - 60_000).toISOString()
  expect(estado(carimbo).ultima_leitura_confirmada_em).toBe(carimbo)
  for (const invalido of [null, '', 'inválida', new Date(Date.now() + 60_000).toISOString()]) {
    expect(estado(invalido)).not.toHaveProperty('ultima_leitura_confirmada_em')
  }
})

it('a abertura do portal no processo principal revalida a licença e não cria janela se bloqueado ou indisponível', async () => {
  const source = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')
  type Handler = (_event: unknown, payload: unknown) => Promise<unknown>
  const handlers = new Map<string, Handler>()
  const novaJanela = vi.fn(function Janela() { throw new Error('Janela simulada, nenhuma visita ao portal') })
  const conta = {
    pendentes: () => 0,
    estadoPortal: vi.fn().mockReturnValue('oculto'),
    atualizarPortais: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
    checarPortal: vi.fn((portal: string) => {
      if (portal !== 'bnc') throw new Error('Este portal não está liberado para a sua conta.')
    }),
  }
  const app = {
    requestSingleInstanceLock: () => true, getVersion: () => '0.0.0', setAppUserModelId: vi.fn(), on: vi.fn(),
    whenReady: () => new Promise(() => {}),
  }
  const mocks = {
    electron: { app, BrowserWindow: novaJanela, ipcMain: { handle: (nome: string, cb: Handler) => handlers.set(nome, cb) } },
    'node:os': { hostname: () => 'qa' },
    'node:path': { join: (...args: string[]) => args.join('/') },
    './reinicio.cjs': { criarReinicio: () => ({ estado: {} }) },
    "./conectores/comprasgov.cjs": { id: "comprasgov", entradas: {} },
    "./conectores/generico.cjs": Object.fromEntries(["bll", "bnc", "licitanet", "pcp"].map(id => [id, { id, nome: id, entradas: {} }])),
  }
  runInNewContext(source + '\nnuvem = conta; registrarIpc()', {
    require: (name: keyof typeof mocks) => mocks[name] ?? {},
    process: { env: {}, on: vi.fn() }, __dirname: '/teste', conta,
  })
  const abrir = handlers.get('abrirPortal')
  expect(abrir).toBeTypeOf('function')
  await expect(abrir!(null, { id: 'bll' })).rejects.toThrow('Não foi possível confirmar')
  await expect(abrir!(null, { id: 'bll' })).rejects.toThrow('não está liberado')
  expect(novaJanela).not.toHaveBeenCalled()
  await expect(abrir!(null, { id: 'bnc' })).rejects.toThrow('Janela simulada')
  expect(novaJanela).toHaveBeenCalledTimes(1)
  expect(conta.atualizarPortais).toHaveBeenNthCalledWith(1, true)
})
