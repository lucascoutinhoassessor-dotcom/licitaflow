import { afterEach, describe, expect, it, vi } from 'vitest'
import { publicarRascunhos, redigirCobranca } from './mentoriaAgente.js'

const RASC = [
  { id: 'm1', empresa: 'Empresa A', agente: 'Assistente', titulo: 'Assistente: 2 pontos', texto: '• a\n• b', itens: [{ chave: 'disputa_proxima', titulo: 'Disputa', frase: 'Disputa amanhã 09:00' }] },
  { id: 'm2', empresa: 'Empresa B', agente: 'Assistente', titulo: 'Meta da semana', texto: 'Faltam 2', itens: [] },
]
function banco() {
  const publicados: Record<string, unknown>[] = []
  const chamar = vi.fn(async (url: string, init: { body: string }) => {
    const corpo = JSON.parse(init.body)
    if (url.endsWith('mentoria_agente_rascunhos')) return RASC
    if (url.endsWith('mentoria_agente_publicar')) { publicados.push(corpo); return null }
    throw new Error('rota inesperada ' + url)
  })
  return { chamar, publicados }
}
afterEach(() => vi.restoreAllMocks())

describe('agente da mentoria', () => {
  it('sem chave da IA publica o texto pronto de todos', async () => {
    const { chamar, publicados } = banco()
    const redigir = vi.fn()
    expect(await publicarRascunhos({ token: 't', chamar, env: {}, redigir })).toEqual({ ia: 0, prontas: 2 })
    expect(redigir).not.toHaveBeenCalled()
    expect(publicados.map((p) => [p.p_id, p.p_titulo])).toEqual([['m1', null], ['m2', null]])
  })

  it('com chave usa o texto da IA e, se ela falhar, o pronto', async () => {
    const { chamar, publicados } = banco()
    const redigir = vi.fn(async (m: { id: string }) => { if (m.id === 'm2') throw new Error('falhou'); return { titulo: 'Bora!', texto: 'Disputa amanhã às 09:00.' } })
    expect(await publicarRascunhos({ token: 't', chamar, env: { ANTHROPIC_API_KEY: 'k' }, redigir })).toEqual({ ia: 1, prontas: 1 })
    expect(publicados.find((p) => p.p_id === 'm1')).toMatchObject({ p_titulo: 'Bora!', p_texto: 'Disputa amanhã às 09:00.', p_token: 't' })
    expect(publicados.find((p) => p.p_id === 'm2')).toMatchObject({ p_titulo: null, p_texto: null })
  })

  it('a IA recebe só os fatos das cobranças e devolve texto limpo', async () => {
    const parse = vi.fn(async () => ({ stop_reason: 'end_turn', parsed_output: { titulo: '  Disputa amanhã ', texto: 'Confira a proposta   hoje.\n\n\n\nEstamos juntos.' } }))
    const r = await redigirCobranca({ ...RASC[0], cliente: { beta: { messages: { parse } } } as never })
    expect(r).toEqual({ titulo: 'Disputa amanhã', texto: 'Confira a proposta hoje.\n\nEstamos juntos.' })
    const pedido = (parse.mock.calls[0] as unknown as [{ model: string; messages: { content: string }[] }])[0]
    expect(pedido.model).toBe('claude-haiku-5-5')
    expect(pedido.messages[0].content).toContain('Disputa amanhã 09:00')
  })

  it('recusa ou resposta vazia mantém o texto pronto', async () => {
    const parse = vi.fn(async () => ({ stop_reason: 'refusal', parsed_output: null }))
    expect(await redigirCobranca({ ...RASC[0], cliente: { beta: { messages: { parse } } } as never })).toBeNull()
  })
})
