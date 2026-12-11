import { describe, expect, it } from 'vitest'
import { itensValidos, precisaPedir, textoPedido, type PedidoPropostas } from './pedidoPropostas'

const agora = Date.parse('2026-12-10T12:00:00Z')
const pedido = (situacao: PedidoPropostas['situacao'], minutos: number, extra: Partial<PedidoPropostas> = {}): PedidoPropostas =>
  ({ id: 'p', situacao, itens_coletados: null, erro: null, atualizado_em: new Date(agora - minutos * 60_000).toISOString(), ...extra })

describe('pedido de concorrentes ao app', () => {
  it('pede ao abrir a compra sem propostas e não repete enquanto o app trabalha', () => {
    expect(precisaPedir(null, false, agora)).toBe(true)
    expect(precisaPedir(null, true, agora)).toBe(false)
    expect(precisaPedir(pedido('pendente', 600), false, agora)).toBe(false)
    expect(precisaPedir(pedido('coletando', 1), false, agora)).toBe(false)
  })

  it('tenta de novo depois de erro (10 min) ou de coleta vazia antiga (6 h)', () => {
    expect(precisaPedir(pedido('erro', 5), false, agora)).toBe(false)
    expect(precisaPedir(pedido('erro', 11), false, agora)).toBe(true)
    expect(precisaPedir(pedido('concluido', 60), false, agora)).toBe(false)
    expect(precisaPedir(pedido('concluido', 7 * 60), false, agora)).toBe(true)
    expect(precisaPedir(pedido('concluido', 7 * 60), true, agora)).toBe(false)
  })

  it('limpa os números de item e explica a situação ao cliente', () => {
    expect(itensValidos([2, 1, 2, 0, 1.5])).toEqual([1, 2])
    expect(textoPedido({ pedido: pedido('pendente', 0), appAberto: false })).toMatch(/assim que o app/)
    expect(textoPedido({ pedido: pedido('pendente', 0), appAberto: true })).toMatch(/em instantes/)
    expect(textoPedido({ pedido: pedido('erro', 0, { erro: 'Falhou' }), appAberto: true })).toBe('Falhou')
    expect(textoPedido({ pedido: pedido('concluido', 0), appAberto: true })).toBeNull()
  })
})
