import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { classificarContratacao } from '@/lib/cicloContratacao'

const estado = vi.hoisted(() => ({ fase: 'sem-extensao' as string }))
const useBuscaPropostas = vi.hoisted(() => vi.fn())
const usePedidoPropostasApp = vi.hoisted(() => vi.fn())
vi.mock('@/lib/extensao', () => ({ PACOTE_EXTENSAO: '/x.zip', VERSAO_EXTENSAO: '9.9.9', useBuscaPropostas }))
vi.mock('@/lib/pedidoPropostas', () => ({ itensValidos: (i: number[]) => i, textoPedido: () => null, usePedidoPropostasApp }))

import { PedidoConcorrentesApp } from './PedidoConcorrentesApp'

const agora = new Date('2026-12-19T13:00:00-03:00')
const recebendo = classificarContratacao({ situacaoId: 1, abertura: '2026-12-11T10:00:00', encerramento: '2026-12-28T10:00:00', agora })
const emAndamento = classificarContratacao({ situacaoId: 1, encerramento: '2026-12-18T10:00:00', agora })
const deserta = classificarContratacao({ encerramento: '2026-12-01T10:00:00', itens: [{ situacao: 'Deserto' }], agora })

beforeEach(() => {
  useBuscaPropostas.mockReset().mockImplementation(() => ({ estado: { fase: estado.fase }, buscar: vi.fn(), mostrarPortal: vi.fn() }))
  usePedidoPropostasApp.mockReset().mockReturnValue({ pedido: null, appAberto: false })
})

const render = (ciclo: typeof recebendo) => renderToStaticMarkup(<PedidoConcorrentesApp ciclo={ciclo} idCompra="25003105000092026" itens={[1, 2]} temPropostas={false} />)

describe('pedido de propostas ao app/extensão', () => {
  it('compra recebendo propostas (Pregão 9/2026 UASG 250031): não aciona app nem extensão e não convida a instalar', () => {
    estado.fase = 'sem-extensao'
    expect(render(recebendo)).toBe('')
    expect(useBuscaPropostas).not.toHaveBeenCalled()
    expect(usePedidoPropostasApp).not.toHaveBeenCalled()
  })

  it('compra deserta também não aciona a captura', () => {
    expect(render(deserta)).toBe('')
    expect(usePedidoPropostasApp).not.toHaveBeenCalled()
  })

  it('depois do prazo de propostas, aciona app e extensão normalmente', () => {
    estado.fase = 'pronta'
    expect(render(emAndamento)).toContain('Extensão pronta')
    expect(useBuscaPropostas).toHaveBeenCalledWith('25003105000092026')
    expect(usePedidoPropostasApp).toHaveBeenCalled()
  })

  it('enquanto a extensão instalada ainda pode responder, não mostra o convite de instalação', () => {
    estado.fase = 'sem-extensao'
    expect(render(emAndamento)).not.toContain('Baixar a extensão')
  })

  it('extensão desatualizada continua recebendo o aviso de atualização', () => {
    estado.fase = 'desatualizada'
    expect(render(emAndamento)).toContain('Atualize a extensão')
  })
})
