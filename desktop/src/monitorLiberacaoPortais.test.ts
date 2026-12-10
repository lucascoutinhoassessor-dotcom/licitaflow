import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import monitor from './monitor.cjs'

it('não lê conteúdo de respostas quando a licença vence no meio da operação', async () => {
  let permitido = true
  const dbg = Object.assign(new EventEmitter(), {
    attach: vi.fn(),
    sendCommand: vi.fn().mockResolvedValue({ body: '{}' }),
    detach: vi.fn(),
  })
  const lerResposta = vi.fn()
  monitor.monitorar({ debugger: dbg }, {
    chaveDaUrl: () => null, interessa: () => true, lerResposta, indicaLogin: () => false,
  }, { contexto: () => ({}), habilitado: () => permitido })
  const response = { url: 'https://portal-exemplo.test/evento', status: 200 }
  dbg.emit('message', null, 'Network.responseReceived', { requestId: 1, response })
  permitido = false
  dbg.emit('message', null, 'Network.loadingFinished', { requestId: 1, encodedDataLength: 1 })
  expect(dbg.sendCommand).not.toHaveBeenCalledWith('Network.getResponseBody', expect.anything())
  permitido = true
  dbg.emit('message', null, 'Network.responseReceived', { requestId: 2, response })
  dbg.emit('message', null, 'Network.loadingFinished', { requestId: 2, encodedDataLength: 1 })
  expect(dbg.sendCommand).toHaveBeenCalledWith('Network.getResponseBody', { requestId: 2 })
  permitido = false
  await Promise.resolve()
  expect(lerResposta).not.toHaveBeenCalled()
})
