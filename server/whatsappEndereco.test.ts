import { describe, expect, it, vi } from 'vitest'
import { cifrar } from './asaas.js'
import { atualizarEnderecoEvolution } from './whatsappMaster.js'

const env = { CREDENCIAIS_CHAVE: 'segredo-de-teste-com-tamanho-suficiente' } as unknown as NodeJS.ProcessEnv
const CHAVE = 'a'.repeat(48)

function banco(url: string | null) {
  const patches: unknown[] = []
  const chamar = vi.fn(async (path: string, opts?: { method?: string; body?: string }) => {
    if (opts?.method === 'PATCH') { patches.push(JSON.parse(opts.body ?? '{}')); return null }
    return [{ url, chave_cifrada: cifrar(CHAVE, env) }]
  })
  return { chamar, patches }
}

describe('endereço da Evolution avisado pelo PC', () => {
  it('troca o endereço quando a chave bate e o novo endereço responde', async () => {
    const { chamar, patches } = banco('https://velho.trycloudflare.com')
    const fetcher = vi.fn(async () => new Response('[]', { status: 200 }))
    const r = await atualizarEnderecoEvolution({ url: 'https://novo-tunel.trycloudflare.com/', chave: CHAVE, chamar, fetcher, env })
    expect(r.status).toBe(200)
    expect(patches).toEqual([{ url: 'https://novo-tunel.trycloudflare.com' }])
    expect(fetcher).toHaveBeenCalledWith('https://novo-tunel.trycloudflare.com/instance/fetchInstances', expect.objectContaining({ headers: { apikey: CHAVE } }))
  })

  it('recusa chave diferente sem gravar nada', async () => {
    const { chamar, patches } = banco('https://velho.trycloudflare.com')
    const r = await atualizarEnderecoEvolution({ url: 'https://outro.trycloudflare.com', chave: 'b'.repeat(48), chamar, fetcher: vi.fn(), env })
    expect(r.status).toBe(401)
    expect(patches).toEqual([])
  })

  it('não grava se o endereço novo não responde', async () => {
    const { chamar, patches } = banco(null)
    const r = await atualizarEnderecoEvolution({ url: 'https://outro.trycloudflare.com', chave: CHAVE, chamar, fetcher: vi.fn(async () => new Response('', { status: 401 })), env })
    expect(r.status).toBe(502)
    expect(patches).toEqual([])
  })

  it('mesmo endereço não muda nada', async () => {
    const { chamar, patches } = banco('https://igual.trycloudflare.com')
    const r = await atualizarEnderecoEvolution({ url: 'https://igual.trycloudflare.com', chave: CHAVE, chamar, fetcher: vi.fn(), env })
    expect(r.json).toEqual({ ok: true, mudou: false })
    expect(patches).toEqual([])
  })

  it('recusa http e lixo', async () => {
    const { chamar } = banco(null)
    expect((await atualizarEnderecoEvolution({ url: 'http://x.com', chave: CHAVE, chamar, fetcher: vi.fn(), env })).status).toBe(400)
    expect((await atualizarEnderecoEvolution({ url: 'https://x.com', chave: 'curta', chamar, fetcher: vi.fn(), env })).status).toBe(400)
  })
})
