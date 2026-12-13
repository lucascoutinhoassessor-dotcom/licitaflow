import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AtualizacaoManualEditais from './AtualizacaoManualEditais'

const teste = vi.hoisted(() => ({ pedido: null as unknown, chamada: undefined as undefined | string, erro: false }))
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: teste.erro ? undefined : { pedido: teste.pedido }, isError: teste.erro }),
  useMutation: () => ({ data: teste.chamada ? { acao: teste.chamada } : undefined }),
}))
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))
const html = (disponivel = true) => renderToStaticMarkup(<AtualizacaoManualEditais disponivel={disponivel} />)
const pedido = (estado: string, gravados: number | null = null) => ({ estado, solicitado_em: new Date().toISOString(), motivo: null, gravados })

beforeEach(() => { teste.pedido = null; teste.chamada = undefined; teste.erro = false })

describe('Master: Atualizar base de editais', () => {
  it('expõe o pedido de atualização, separado de consultar o status', () => {
    expect(html()).toContain('Atualizar base agora')
    expect(html()).toContain('Não recarrega toda a base nem muda a coleta automática.')
  })
  it('na fila, impede repetir a ação e não afirma que a base está atualizada', () => {
    teste.pedido = pedido('na_fila')
    const r = html()
    expect(r).toContain('Na fila da próxima rodada de editais')
    expect(r).not.toContain('Rodada incremental concluída')
    expect(r).toMatch(/<button[^>]+disabled/)
  })
  it('só mostra a rodada concluída após confirmação, sem confundir ausência de mudança com falha', () => {
    teste.pedido = pedido('concluida', 0)
    const r = html()
    expect(r).toContain('Rodada incremental concluída')
    expect(r).toContain('Registros gravados nas consultas processadas: 0')
  })
  it('desabilita quando não há coletor ou status da fila é inacessível', () => {
    expect(html(false)).toMatch(/<button[^>]+disabled/)
    expect(html(false)).toContain('Indisponível enquanto o coletor')
    teste.erro = true
    expect(html()).toContain('Controle de atualização manual indisponível')
    expect(html()).toMatch(/<button[^>]+disabled/)
  })
})
