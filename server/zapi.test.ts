import { describe, expect, it, vi } from 'vitest'
import { entregarFilaWhatsapp, nomeGrupo, zapi } from './zapi.js'

const env = { CREDENCIAIS_CHAVE: 'teste' } as Record<string, string>

describe('Z-API (em espera)', () => {
  it('manda o Client-Token e devolve o erro da Z-API', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'Instance not found' }), { status: 400 }))
    await expect(zapi({ instancia: 'ABC123', token: 'TK1234', clientToken: 'CT1234' }, 'status', { fetcher: fetcher as never })).rejects.toThrow('Z-API: Instance not found')
    const [url, op] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.z-api.io/instances/ABC123/token/TK1234/status')
    expect((op.headers as Record<string, string>)['Client-Token']).toBe('CT1234')
  })
  it('nome do grupo com até 100 caracteres', () => {
    expect(nomeGrupo('Turma', 'Empresa A')).toBe('Turma · Empresa A')
    expect(nomeGrupo('x'.repeat(80), 'y'.repeat(80)).length).toBe(100)
  })
  it('desligada: não entrega nada', async () => {
    const chamar = vi.fn(async (p: string) => p.includes('notificacoes_config') ? [{ zapi_ativo: false }] : null)
    expect(await entregarFilaWhatsapp({ token: 't', chamar, env })).toMatchObject({ enviadas: 0, motivo: 'Z-API desligada' })
  })
})
