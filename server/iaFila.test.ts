import { describe, expect, it, vi } from 'vitest'
import { baseValida, conversarIA, criarClienteIA, lerFila, modelosDaFila, transcreverAudio } from './iaCliente.js'
import { iaParaPesquisa } from './fornecedoresIA.js'
import { modelosParaPesquisa } from './fornecedoresFontes.js'

const GOOGLE = 'AIza' + 'x'.repeat(35)
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })
const chat = (texto: string) => resposta(200, { model: 'm', choices: [{ message: { content: texto }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } })
const gemini = (texto: string) => resposta(200, { modelVersion: 'gemini-2.5-flash', candidates: [{ content: { parts: [{ text: texto }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } })

describe('fila de IAs: validação', () => {
  it('aceita serviços conhecidos e completa o endereço', () => {
    const f = lerFila(JSON.stringify([{ servico: 'groq', chave: 'gsk_abcdefgh123', modelo: 'llama-3.3-70b-versatile' }, { servico: 'google', chave: GOOGLE, modelo: 'gemini-2.5-flash' }]))
    expect(f[0].base).toBe('https://api.groq.com/openai/v1')
    expect(f[1].base).toBeUndefined()
  })
  it('recusa serviço desconhecido, chave ruim, modelo vazio e fila vazia ou longa', () => {
    expect(() => lerFila('[]')).toThrow(/1 a 6/)
    expect(() => lerFila([{ servico: 'x', chave: 'abcdefghij', modelo: 'm1' }])).toThrow(/desconhecido/)
    expect(() => lerFila([{ servico: 'groq', chave: 'curta', modelo: 'm1' }])).toThrow(/chave/)
    expect(() => lerFila([{ servico: 'groq', chave: 'abcdefghij', modelo: '' }])).toThrow(/modelo/)
    expect(() => lerFila(Array(7).fill({ servico: 'groq', chave: 'abcdefghij', modelo: 'm1' }))).toThrow(/1 a 6/)
  })
  it('"outro" só com https público (sem localhost, IP ou rede interna)', () => {
    expect(baseValida('https://api.exemplo.com/v1/')).toBe('https://api.exemplo.com/v1')
    for (const u of ['http://api.exemplo.com/v1', 'https://localhost:31415/v1', 'https://127.0.0.1/v1', 'https://10.0.0.1/v1', 'https://servidor.local/v1', 'https://[::1]/v1', 'https://user:x@api.exemplo.com', 'https://intranet/v1']) expect(baseValida(u)).toBeNull()
    expect(() => lerFila([{ servico: 'outro', chave: 'abcdefghij', modelo: 'm1', base: 'http://127.0.0.1:31415/v1' }])).toThrow(/https público/)
  })
})

describe('fila de IAs: troca automática', () => {
  const fila = JSON.stringify([
    { servico: 'openrouter', chave: 'sk-or-1234567890', modelo: 'deepseek/deepseek-chat:free' },
    { servico: 'groq', chave: 'gsk_1234567890', modelo: 'llama-3.3-70b-versatile' },
  ])

  it('conversa: limite do dia no primeiro passa para o segundo', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(resposta(429, { error: { message: 'rate limit per day' } })).mockResolvedValueOnce(chat('<think>pensando</think>Olá!'))
    const r = await conversarIA({ provedor: 'fila', chave: fila, sistema: 's', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher })
    expect(r.texto).toBe('Olá!')
    expect(r.servicoUsado).toBe('groq')
    expect(fetcher.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(fetcher.mock.calls[1][0]).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect(JSON.parse(fetcher.mock.calls[1][1].body).model).toBe('llama-3.3-70b-versatile')
    expect(fetcher.mock.calls[1][1].headers.Authorization).toBe('Bearer gsk_1234567890')
  })

  it('agentes (JSON): resposta fora do formato passa para o próximo', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(chat('não sei responder em JSON')).mockResolvedValueOnce(chat('```json\n{"ok": true}\n```'))
    const c = criarClienteIA({ provedor: 'fila', chave: fila, fetcher })
    const r = await c.beta.messages.parse({ system: 's', max_tokens: 100, messages: [{ role: 'user', content: 'x' }], output_config: { format: { schema: { type: 'object' } } } })
    expect(r.parsed_output).toEqual({ ok: true })
    expect(r.model).toBe('groq:m')
  })

  it('PDF escaneado: pula os serviços que não leem arquivo e usa o Gemini da fila', async () => {
    const comGemini = JSON.stringify([...JSON.parse(fila), { servico: 'google', chave: GOOGLE, modelo: 'gemini-2.5-flash' }])
    const fetcher = vi.fn().mockResolvedValue(gemini('{"lido": 1}'))
    const c = criarClienteIA({ provedor: 'fila', chave: comGemini, fetcher })
    const r = await c.beta.messages.parse({ system: 's', max_tokens: 100, messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AAAA' } }] }], output_config: { format: { schema: { type: 'object' } } } })
    expect(r.parsed_output).toEqual({ lido: 1 })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0][0])).toContain('generativelanguage.googleapis.com')
  })

  it('todas falham: erro com o motivo de cada uma', async () => {
    const fetcher = vi.fn().mockResolvedValue(resposta(503, { error: { message: 'overloaded' } }))
    await expect(conversarIA({ provedor: 'fila', chave: fila, sistema: 's', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher })).rejects.toThrow(/Nenhuma IA da fila respondeu.*OpenRouter.*Groq/)
  })

  it('erro de programação não é engolido pela fila', async () => {
    const fetcher = vi.fn().mockImplementation(() => { throw new TypeError('bug') })
    await expect(conversarIA({ provedor: 'fila', chave: fila, sistema: 's', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher })).rejects.toThrow()
  })

  it('áudio: sem Gemini na fila, usa o microfone do navegador', async () => {
    await expect(transcreverAudio({ provedor: 'fila', chave: fila, audio: 'AAAA', tipo: 'audio/webm' })).rejects.toMatchObject({ semAudio: true })
  })

  it('lista os modelos de chat do serviço', async () => {
    const fetcher = vi.fn().mockResolvedValue(resposta(200, { data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'nomic-embed' }] }))
    expect(await modelosDaFila({ servico: 'groq', base: 'https://api.groq.com/openai/v1', chave: 'gsk_123456789', modelo: 'x1' }, fetcher)).toEqual(['llama-3.3-70b-versatile'])
  })
})

describe('pesquisa na internet com a fila', () => {
  it('usa o Gemini da fila; sem Gemini, não pesquisa', () => {
    const g = { servico: 'google', chave: GOOGLE, modelo: 'gemini-3-pro' }
    expect(iaParaPesquisa({ provedor: 'fila', chave: JSON.stringify([{ servico: 'groq', chave: 'gsk_1234567890', modelo: 'a1' }, g]) })).toEqual({ provedor: 'google', chave: GOOGLE, modelo: 'gemini-3-pro' })
    expect(iaParaPesquisa({ provedor: 'fila', chave: JSON.stringify([{ servico: 'groq', chave: 'gsk_1234567890', modelo: 'a1' }]) })).toBeNull()
    expect(iaParaPesquisa({ provedor: 'openai', chave: 'x' })).toBeNull()
  })
  it('pesquisa começa no Gemini 2.5 Flash (grátis no AI Studio) e só depois o modelo escolhido', () => {
    expect(modelosParaPesquisa('gemini-3-pro')).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-pro'])
    expect(modelosParaPesquisa('gemini-2.5-flash')).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite'])
  })
})

describe('master: fila dos agentes', async () => {
  const { atenderIAPlataforma, chaveDosAgentes } = await import('./iaPlataforma.js')
  const { cifrar, decifrar } = await import('./iaCliente.js')
  const segredo = 'segredo-teste-fila'
  const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })
  const res = () => { const r = { status: vi.fn(() => r), json: vi.fn(() => r), setHeader: vi.fn() }; return r }
  const salva = [{ servico: 'groq', chave: 'gsk_chave_antiga_123', modelo: 'llama-3.3-70b-versatile' }, { servico: 'google', chave: GOOGLE, modelo: 'gemini-2.5-flash' }]
  const linha = { provedor: 'fila', cifrada: cifrar(JSON.stringify(salva), segredo), modelo: 'groq|llama-3.3-70b-versatile', modelos: [], disponiveis: [], ativa: true, final: '', limite_mensal: 100 }

  it('ativar testa cada IA, reaproveita a chave salva, cifra tudo e desliga as outras conexões', async () => {
    const banco = vi.fn(async (p: string) => json(p.startsWith('ia_chaves_agentes?provedor=eq.fila') ? [linha] : []))
    const fetcher = vi.fn(async (u: string) => String(u).includes('groq') ? chat('OK') : gemini('OK'))
    const r = res()
    await atenderIAPlataforma({ req: { method: 'POST', query: { destino: 'agentes' }, body: { provedor: 'fila', ativa: true, fila: [{ servico: 'groq', chave: '', modelo: 'llama-3.3-70b-versatile', posicao: 0 }, { servico: 'google', chave: '', modelo: 'gemini-2.5-flash', posicao: 1 }] } }, res: r, banco, comoUsuario: async () => json(true), segredo, usuario: 'u', fetcher })
    const chamadas = banco.mock.calls as unknown as [string, { corpo?: Record<string, unknown> }][]
    expect(chamadas.some(([p, o]) => p === 'ia_chaves_agentes?provedor=neq.fila&ativa=is.true' && o?.corpo?.ativa === false)).toBe(true)
    const dados = chamadas.find(([p]) => p.includes('on_conflict'))![1].corpo!
    expect(JSON.parse(decifrar(dados.cifrada as string, segredo))[0].chave).toBe('gsk_chave_antiga_123')
    expect(dados.modelos).toEqual(['groq|llama-3.3-70b-versatile', 'google|gemini-2.5-flash'])
    expect(JSON.stringify(r.json.mock.calls)).not.toContain('gsk_chave_antiga')
  })

  it('não ativa se nenhuma IA responder', async () => {
    const banco = vi.fn(async () => json([linha])); const r = res()
    const fetcher = vi.fn(async () => new Response('{}', { status: 401 }))
    await atenderIAPlataforma({ req: { method: 'POST', query: { destino: 'agentes' }, body: { provedor: 'fila', ativa: true, fila: [{ servico: 'groq', chave: '', modelo: 'llama-3.3-70b-versatile', posicao: 0 }] } }, res: r, banco, comoUsuario: async () => json(true), segredo, usuario: 'u', fetcher })
    expect(r.status).toHaveBeenCalledWith(400)
    expect((banco.mock.calls as unknown as [string][]).some(([p]) => p.includes('on_conflict'))).toBe(false)
  })

  it('a fila não vale para o assistente dos clientes', async () => {
    await expect(atenderIAPlataforma({ req: { method: 'POST', query: {}, body: { provedor: 'fila', fila: salva } }, res: res(), banco: async () => json([]), comoUsuario: async () => json(true), segredo, usuario: 'u' })).rejects.toMatchObject({ status: 400 })
  })

  it('cliente sem o Gemini liberado: a fila segue sem ele', async () => {
    const banco = vi.fn(async (p: string) => json(p.startsWith('rpc/ia_gemini_liberado') ? false : [linha]))
    const ia = await chaveDosAgentes({ banco, org: '11111111-1111-1111-1111-111111111111', segredo })
    expect(ia?.provedor).toBe('fila')
    expect(JSON.parse(ia!.chave).map((e: { servico: string }) => e.servico)).toEqual(['groq'])
  })
})
