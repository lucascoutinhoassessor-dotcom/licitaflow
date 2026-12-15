import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import monitor from './monitor.cjs'
import comprasgov from './conectores/comprasgov.cjs'

const url = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/api/fornecedor'

function preparar() {
  let ativa = false, permitido = true
  const dbg = Object.assign(new EventEmitter(), {
    attach: vi.fn(), sendCommand: vi.fn().mockResolvedValue({}), detach: vi.fn(),
  })
  const aoLogin = vi.fn(() => { ativa = true })
  monitor.monitorar({ debugger: dbg }, { ...comprasgov, interessa: () => false }, {
    aoLogin, sessaoAtiva: () => ativa, contexto: () => ({}), habilitado: () => permitido,
  })
  const pedido = (id: number, endereco = url, headers: Record<string, string> = { Authorization: 'Bearer exemplo' }) => {
    dbg.emit('message', null, 'Network.requestWillBeSent', { requestId: id, request: { url: endereco, headers } })
  }
  const resposta = (id: number, status = 200) => {
    dbg.emit('message', null, 'Network.responseReceived', { requestId: id, response: { url, status } })
  }
  return { dbg, aoLogin, pedido, resposta, recusarSessao: () => { ativa = false }, permitir: (valor: boolean) => { permitido = valor } }
}

describe('reconhecimento de login na mesma janela do portal', () => {
  it('recupera após a sessão ser recusada pelo vigia, sem recarregar a SPA', () => {
    const p = preparar()
    p.pedido(1)
    expect(p.aoLogin).not.toHaveBeenCalled()
    p.resposta(1)
    p.pedido(2); p.resposta(2)
    expect(p.aoLogin).toHaveBeenCalledTimes(1)
    p.recusarSessao()
    p.pedido(3); p.resposta(3, 401)
    expect(p.aoLogin).toHaveBeenCalledTimes(1)
    p.pedido(4); p.resposta(4)
    expect(p.aoLogin).toHaveBeenCalledTimes(2)
  })

  it('consulta o estado atual mesmo quando a recusa foi lida fora do monitor', () => {
    const p = preparar()
    p.pedido(1); p.resposta(1)
    p.recusarSessao()
    p.pedido(2); p.resposta(2)
    expect(p.aoLogin).toHaveBeenCalledTimes(2)
  })

  it.each([302, 401, 403, 500])('não declara login por resposta HTTP %i', (status) => {
    const p = preparar()
    p.pedido(1); p.resposta(1, status)
    expect(p.aoLogin).not.toHaveBeenCalled()
  })

  it('descarta autenticação quando o mesmo pedido redireciona ao gov.br', () => {
    const p = preparar()
    p.pedido(1)
    p.pedido(1, 'https://sso.acesso.gov.br/', {})
    p.resposta(1)
    expect(p.aoLogin).not.toHaveBeenCalled()
  })

  it('descarta pedidos que falharam ou foram observados com a licença desabilitada', () => {
    const p = preparar()
    p.pedido(1)
    p.dbg.emit('message', null, 'Network.loadingFailed', { requestId: 1 })
    p.resposta(1)
    p.pedido(2)
    p.permitir(false); p.resposta(2)
    p.permitir(true); p.resposta(2)
    expect(p.aoLogin).not.toHaveBeenCalled()
  })
})
