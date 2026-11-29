import { describe, expect, it, vi } from 'vitest'
import { enderecosGemini, encontrarModelo, ordenarParaTeste, transcreverAudio, alternar, atenderChave, chaveAtiva, cifrar, conversarIA, criarClienteIA, decifrar, escolherModelo, lerAnexos, modelosDa, PROVEDORES, testarChave } from './iaCliente.js'
import { atenderJuridico } from './juridicoIA.js'

const json = (corpo: unknown, status = 200) => new Response(corpo == null ? null : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })
const SEGREDO = 'chave-de-servico-de-teste'
const ORG = '00000000-0000-0000-0000-0000000000aa'
const USER = '00000000-0000-0000-0000-0000000000bb'

function resposta() {
  const r = { status: vi.fn(() => r), json: vi.fn(() => r) }
  return r
}

describe('cifra da chave', () => {
  it('cifra e decifra; a chave não aparece no texto cifrado', () => {
    const c = cifrar('sk-ant-abcdefghijklmnopqrstuvwxyz', SEGREDO)
    expect(c.startsWith('v1.')).toBe(true)
    expect(c).not.toContain('abcdefghij')
    expect(decifrar(c, SEGREDO)).toBe('sk-ant-abcdefghijklmnopqrstuvwxyz')
    expect(cifrar('x'.repeat(30), SEGREDO)).not.toBe(cifrar('x'.repeat(30), SEGREDO))
  })
  it('recusa texto alterado ou outro segredo', () => {
    const c = cifrar('sk-teste-1234567890abcdefghij', SEGREDO)
    expect(() => decifrar(c, 'outro-segredo')).toThrow()
    expect(() => decifrar(c.slice(0, -4) + 'AAAA', SEGREDO)).toThrow()
  })
})

describe('provedores', () => {
  it('testa a chave sem gastar tokens e traduz a recusa', async () => {
    const ok = vi.fn(async () => json({ data: [] }))
    await expect(testarChave({ provedor: 'openai', chave: 'sk-x', fetcher: ok as unknown as typeof fetch })).resolves.toEqual([])
    expect(String((ok.mock.calls[0] as unknown[])[0])).toBe('https://api.openai.com/v1/models')
    const recusa = vi.fn(async () => json({ error: {} }, 401))
    expect(await testarChave({ provedor: 'google', chave: 'x', fetcher: recusa as unknown as typeof fetch })).toContain('gemini-2.5-flash')
  })

  it('ChatGPT recebe o pedido convertido (texto e PDF) e devolve no formato do SDK da Anthropic', async () => {
    const fetcher = vi.fn(async () => json({ model: 'gpt-5', choices: [{ finish_reason: 'stop', message: { content: '{"fatos":"F"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }))
    const c = criarClienteIA({ provedor: 'openai', chave: 'sk-x', modelo: 'gpt-5', fetcher: fetcher as unknown as typeof fetch })
    const r = await c.beta.messages.parse({ model: 'claude-opus-5-5', max_tokens: 100, system: 'Regras', output_config: { format: { schema: { type: 'object', properties: { fatos: { type: 'string' } } } } },
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Olá' }, { type: 'document', title: 'Edital', source: { type: 'base64', media_type: 'application/pdf', data: 'QUJD' } }] }] })
    expect(r).toMatchObject({ stop_reason: 'end_turn', parsed_output: { fatos: 'F' }, usage: { input_tokens: 10, output_tokens: 5 } })
    const corpo = JSON.parse(String(((fetcher.mock.calls[0] as unknown[])[1] as RequestInit).body))
    expect(corpo.model).toBe('gpt-5')
    expect(corpo.messages[0].content).toContain('JSON Schema')
    expect(corpo.messages[1].content[1]).toMatchObject({ type: 'file', file: { file_data: 'data:application/pdf;base64,QUJD' } })
  })

  it('Gemini recebe o pedido convertido e o corte por tamanho vira max_tokens', async () => {
    const fetcher = vi.fn(async () => json({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '```json\n{"a":1}\n```' }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 } }))
    const c = criarClienteIA({ provedor: 'google', chave: 'AIzaXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', modelo: 'gemini-2.5-pro', fetcher: fetcher as unknown as typeof fetch })
    const r = await c.beta.messages.parse({ max_tokens: 50, system: 'S', output_config: { format: { schema: { type: 'object' } } }, messages: [{ role: 'user', content: 'Oi' }] })
    expect(r).toMatchObject({ stop_reason: 'max_tokens', parsed_output: { a: 1 } })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/models/gemini-2.5-pro:generateContent')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toMatch(/^AIza/)
  })

  it('crédito esgotado na conta do cliente vira aviso claro', async () => {
    const fetcher = vi.fn(async () => json({ error: { message: 'quota' } }, 429))
    const c = criarClienteIA({ provedor: 'openai', chave: 'sk-x', modelo: 'gpt-5', fetcher: fetcher as unknown as typeof fetch })
    await expect(c.beta.messages.parse({ max_tokens: 10, messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ status: 429 })
  })
})

describe('cadastro da chave (rota)', () => {
  function banco(papel: string) {
    const gravados: { url: string; metodo: string; corpo: unknown }[] = []
    const fn = vi.fn(async (caminho: string, o: { metodo?: string; corpo?: unknown } = {}) => {
      if (caminho.startsWith('memberships?')) return json([{ papel }])
      gravados.push({ url: caminho, metodo: o.metodo ?? 'GET', corpo: o.corpo })
      return json(null, 201)
    })
    return { fn, gravados }
  }
  const req = (corpo: unknown) => ({ method: 'POST', body: corpo })
  const provedorOk = vi.fn(async () => json({ data: [] }))

  it('membro comum não cadastra', async () => {
    const b = banco('membro'); const res = resposta()
    await atenderChave({ req: req({ provedor: 'openai', chave: 'sk-proj-abcdefghijklmnopqrstuvwxyz' }), res, org: ORG, usuario: USER, banco: b.fn, segredo: SEGREDO, fetcher: provedorOk as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it('recusa texto que não parece chave do provedor', async () => {
    const b = banco('owner'); const res = resposta()
    await atenderChave({ req: req({ provedor: 'anthropic', chave: 'minha senha' }), res, org: ORG, usuario: USER, banco: b.fn, segredo: SEGREDO, fetcher: provedorOk as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(400)
  })

  it('dono cadastra: testa no provedor, guarda cifrada e ativa', async () => {
    const b = banco('owner'); const res = resposta()
    await atenderChave({ req: req({ provedor: 'openai', chave: 'sk-proj-abcdefghijklmnopqrstuvwxyz' }), res, org: ORG, usuario: USER, banco: b.fn, segredo: SEGREDO, fetcher: provedorOk as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(200)
    const salvo = b.gravados.find((g) => g.url.startsWith('ia_chaves_cliente?on_conflict'))!.corpo as Record<string, unknown>
    expect(salvo).toMatchObject({ provedor: 'openai', modelo: 'gpt-5', final: 'wxyz', ativa: true })
    expect(String(salvo.cifrada)).not.toContain('abcdefghij')
    expect(decifrar(String(salvo.cifrada), SEGREDO)).toBe('sk-proj-abcdefghijklmnopqrstuvwxyz')
    expect(b.gravados[0]).toMatchObject({ metodo: 'PATCH', corpo: { ativa: false } })
  })

  it('lê a chave ativa decifrada para o servidor', async () => {
    const cifrada = cifrar('sk-proj-abcdefghijklmnopqrstuvwxyz', SEGREDO)
    const b = vi.fn(async () => json([{ provedor: 'openai', modelo: 'gpt-5', cifrada }]))
    await expect(chaveAtiva({ banco: b, org: ORG, segredo: SEGREDO })).resolves.toEqual({ provedor: 'openai', modelo: 'gpt-5', chave: 'sk-proj-abcdefghijklmnopqrstuvwxyz' })
    const vazio = vi.fn(async () => json([]))
    await expect(chaveAtiva({ banco: vazio, org: ORG, segredo: SEGREDO })).resolves.toBeNull()
  })
})

describe('Jurídico com a IA do cliente', () => {
  it('não aplica o limite do plano e registra o uso sem custo para o LicitaForce', async () => {
    const gravados: Record<string, unknown>[] = []
    const banco = vi.fn(async (caminho: string, o: { corpo?: Record<string, unknown> } = {}) => {
      if (caminho.startsWith('rpc/ia_limite_e_uso')) return json({ limite: 0, origem: 'plano', usadas: 0 })
      if (caminho.startsWith('ia_uso')) { gravados.push(o.corpo!); return json(null, 201) }
      return json([])
    })
    const comoUsuario = vi.fn(async () => json([]))
    const peca = { fatos: 'F', argumentos: 'A', pedidos: 'P', perguntas: '', pontos_de_atencao: ['Conferir datas'] }
    const cliente = { beta: { messages: { parse: vi.fn(async () => ({ stop_reason: 'end_turn', model: 'gpt-5', parsed_output: peca, usage: { input_tokens: 100, output_tokens: 50 } })) } } }
    const res = resposta()
    await atenderJuridico({ req: { method: 'POST', body: { tipo: 'impugnacao', dados: { fatos: 'Exigência ilegal' }, teses: [] } }, res, org: ORG, usuario: USER + '9', banco, comoUsuario,
      env: {}, cliente, modelo: { modelo: 'claude-opus-5-5', entrada: 4, saida: 20 }, propria: { provedor: 'openai', modelo: 'gpt-5', chave: 'sk-x' } })
    expect(res.status).toHaveBeenCalledWith(200)
    expect(gravados[0]).toMatchObject({ provedor: 'openai', custo_usd: 0, agente: 'juridico' })
    expect((res.json.mock.calls[0] as unknown[])[0]).toMatchObject({ ia: 'openai' })
  })
})

describe('chave do Gemini, modelos e anexos', () => {
  it('aceita a chave antiga (AIza…) e a nova (AQ.…) do Google', () => {
    expect(PROVEDORES.google.formato.test('AIza' + 'x'.repeat(35))).toBe(true)
    expect(PROVEDORES.google.formato.test('AQ.Ab8RNabcdefghijklmnopqrstuvwxyz_-0123456789')).toBe(true)
    expect(PROVEDORES.google.formato.test('minha senha')).toBe(false)
  })

  it('lê os modelos do provedor e escolhe o melhor estável', () => {
    const google = modelosDa('google', { models: [
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3-pro-preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    ] })
    expect(google).toEqual(['gemini-2.5-flash', 'gemini-3-pro', 'gemini-3-pro-preview'])
    expect(escolherModelo('google', google)).toBe('gemini-3-pro')
    expect(escolherModelo('openai', modelosDa('openai', { data: [{ id: 'gpt-4o' }, { id: 'gpt-5' }, { id: 'gpt-5-mini' }, { id: 'whisper-1' }] }))).toBe('gpt-5')
    expect(escolherModelo('anthropic', ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'])).toBe('claude-opus-5-5')
    expect(escolherModelo('google', [])).toBe('gemini-2.5-pro')
  })

  it('valida anexos e manda PDF e imagem no formato de cada provedor', async () => {
    const pdf = { nome: 'edital.pdf', tipo: 'application/pdf', dados: 'QUJD' }
    expect(() => lerAnexos([{ nome: 'x.exe', tipo: 'application/x-msdownload', dados: 'QUJD' }])).toThrow()
    expect(() => lerAnexos([{ nome: 'grande.pdf', tipo: 'application/pdf', dados: 'A'.repeat(5_000_000) }])).toThrow()
    expect(lerAnexos([pdf])).toHaveLength(1)
    const f = vi.fn(async (url: string) => url.includes('anthropic') ? json({ content: [{ type: 'text', text: 'ok' }] })
      : url.includes('openai') ? json({ choices: [{ message: { content: 'ok' } }] }) : json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
    const base = { chave: 'k', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'Resuma' }], anexos: [pdf, { nome: 'foto.png', tipo: 'image/png', dados: 'QUJD' }], fetcher: f as unknown as typeof fetch }
    await conversarIA({ provedor: 'anthropic', modelo: 'claude-opus-5-5', ...base })
    await conversarIA({ provedor: 'openai', modelo: 'gpt-5', ...base })
    await conversarIA({ provedor: 'google', modelo: 'gemini-3-pro', ...base })
    const corpo = (i: number) => JSON.parse(String(((f.mock.calls[i] as unknown[])[1] as RequestInit).body))
    expect(corpo(0).messages[0].content.map((p: { type: string }) => p.type)).toEqual(['document', 'image', 'text'])
    expect(corpo(1).messages[1].content.map((p: { type: string }) => p.type)).toEqual(['file', 'image_url', 'text'])
    expect(corpo(2).contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'application/pdf', data: 'QUJD' } })
  })

  it('troca o modelo de uma chave já salva, só para um da lista', async () => {
    const cifrada = cifrar('sk-proj-abcdefghijklmnopqrstuvwxyz', SEGREDO)
    const gravados: Record<string, unknown>[] = []
    const banco = vi.fn(async (caminho: string, o: { metodo?: string; corpo?: Record<string, unknown> } = {}) => {
      if (caminho.startsWith('memberships?')) return json([{ papel: 'owner' }])
      if (caminho.startsWith('ia_chaves_cliente?') && !o.metodo) return json([{ cifrada, modelo: 'gpt-5' }])
      gravados.push({ caminho, ...o }); return json(null, 204)
    })
    const provedor = vi.fn(async () => json({ data: [{ id: 'gpt-5' }, { id: 'gpt-5.1' }] }))
    const r1 = resposta()
    await atenderChave({ req: { method: 'POST', body: { acao: 'modelos', provedor: 'openai' } }, res: r1, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: provedor as unknown as typeof fetch })
    expect((r1.json.mock.calls[0] as unknown[])[0]).toMatchObject({ modelos: ['gpt-5', 'gpt-5.1'], atual: 'gpt-5', sugerido: 'gpt-5.1' })
    const r2 = resposta()
    await atenderChave({ req: { method: 'POST', body: { acao: 'modelo', provedor: 'openai', modelo: 'inventado' } }, res: r2, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: provedor as unknown as typeof fetch })
    expect(r2.status).toHaveBeenCalledWith(400)
    const r3 = resposta()
    await atenderChave({ req: { method: 'POST', body: { acao: 'modelo', provedor: 'openai', modelo: 'gpt-5.1' } }, res: r3, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: provedor as unknown as typeof fetch })
    expect(r3.status).toHaveBeenCalledWith(200)
    expect(gravados[0]).toMatchObject({ metodo: 'PATCH', corpo: { modelo: 'gpt-5.1' } })
  })
})

describe('provedor sobrecarregado', () => {
  const sobrecarga = () => json({ error: { message: 'This model is currently experiencing high demand. Please try again later.' } }, 503)
  it('repete e, se continuar ocupado, responde com outro modelo da conta', async () => {
    const chamados: string[] = []
    const f = vi.fn(async (url: string) => {
      if (url.includes('/models?')) return json({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] }] })
      chamados.push(url.match(/models\/([^:]+):/)?.[1] ?? '')
      return url.includes('gemini-3-pro') ? json({ candidates: [{ content: { parts: [{ text: 'Resposta' }] } }] }) : sobrecarga()
    })
    const r = await conversarIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3.8-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(chamados).toEqual(['gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3-pro'])
    expect(r).toMatchObject({ texto: 'Resposta', trocouModelo: 'gemini-3-pro' })
  })

  it('sem alternativa, avisa que está sobrecarregado (sem culpar a chave)', async () => {
    const f = vi.fn(async (url: string) => url.includes('/models?') ? json({ models: [] }) : sobrecarga())
    await expect(conversarIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3.8-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 }))
      .rejects.toMatchObject({ status: 503, sobrecarga: true })
  })

  it('chave recusada tenta os dois endereços do Google (Gemini API e Vertex) e não fica repetindo', async () => {
    const f = vi.fn(async () => json({ error: { message: 'API key not valid' } }, 403))
    await expect(conversarIA({ provedor: 'google', chave: 'k', modelo: 'g', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })).rejects.toMatchObject({ status: 400 })
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('o Leitor e o Jurídico com Gemini também trocam de modelo', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.includes('/models?')) return json({ models: [{ name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] }] })
      return url.includes('gemini-3-pro') ? json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"a":1}' }] } }] }) : sobrecarga()
    })
    const c = criarClienteIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3.8-flash', fetcher: f as unknown as typeof fetch, pausa: 0 })
    const r = await c.beta.messages.parse({ max_tokens: 10, output_config: { format: { schema: { type: 'object' } } }, messages: [{ role: 'user', content: 'x' }] })
    expect(r.parsed_output).toEqual({ a: 1 })
  })

  it('junta perguntas repetidas seguidas numa mensagem só', () => {
    expect(alternar([{ papel: 'ia', texto: 'oi' }, { papel: 'usuario', texto: 'a' }, { papel: 'usuario', texto: 'b' }, { papel: 'ia', texto: 'c' }]))
      .toEqual([{ papel: 'usuario', texto: 'a\n\nb' }, { papel: 'ia', texto: 'c' }])
  })
})

describe('limite de pedidos (429) e transcrição de voz', () => {
  it('429 do Gemini não é falta de crédito: vai direto para outro modelo, sem repetir o mesmo', async () => {
    const chamados: string[] = []
    const f = vi.fn(async (url: string) => {
      if (url.includes('/models?')) return json({ models: [{ name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] }] })
      chamados.push(url.match(/models\/([^:]+):/)?.[1] ?? '')
      return url.includes('flash') ? json({ candidates: [{ content: { parts: [{ text: 'Oi' }] } }] }) : json({ error: { message: 'Quota exceeded for metric generate_content_free_tier_requests, limit: 0, model: gemini-3-pro', status: 'RESOURCE_EXHAUSTED' } }, 429)
    })
    const r = await conversarIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3-pro', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(chamados).toEqual(['gemini-3-pro', 'gemini-3-flash'])
    expect(r).toMatchObject({ texto: 'Oi', trocouModelo: 'gemini-3-flash' })
  })

  it('sem outro modelo, explica que é limite do Google e mostra a mensagem dele', async () => {
    const f = vi.fn(async (url: string) => url.includes('/models?') ? json({ models: [] }) : json({ error: { message: 'Quota exceeded, limit: 0' } }, 429))
    await expect(conversarIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3-pro', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 }))
      .rejects.toThrow(/limite de pedidos ou de cota.*Quota exceeded/)
  })

  it('crédito esgotado de verdade (OpenAI) avisa sem ficar tentando', async () => {
    const f = vi.fn(async () => json({ error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }, 429))
    await expect(conversarIA({ provedor: 'openai', chave: 'k', modelo: 'gpt-5', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })).rejects.toThrow(/sem crédito/)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('transcreve áudio com o Gemini e com o ChatGPT; o Claude usa a voz do navegador', async () => {
    const f = vi.fn(async (url: string) => url.includes('openai') ? json({ text: ' quais meus prazos ' }) : json({ candidates: [{ content: { parts: [{ text: 'Quais são os meus prazos' }] } }] }))
    const base = { chave: 'k', audio: 'QUJD', tipo: 'audio/webm;codecs=opus', fetcher: f as unknown as typeof fetch, pausa: 0 }
    expect(await transcreverAudio({ provedor: 'google', modelo: 'gemini-3-flash', ...base })).toBe('Quais são os meus prazos')
    const corpo = JSON.parse(String(((f.mock.calls[0] as unknown[])[1] as RequestInit).body))
    expect(corpo.contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'audio/webm', data: 'QUJD' } })
    expect(await transcreverAudio({ provedor: 'openai', modelo: 'gpt-5', ...base })).toBe('quais meus prazos')
    await expect(transcreverAudio({ provedor: 'anthropic', modelo: 'claude-opus-5-5', ...base })).rejects.toMatchObject({ semAudio: true })
    await expect(transcreverAudio({ provedor: 'google', modelo: 'x', ...base, tipo: 'video/mp4' })).rejects.toMatchObject({ status: 400 })
  })
})

describe('modelo que funciona de verdade', () => {
  it('prioriza Flash Lite atual anunciado pela API para não esgotar a cota com ferramentas', () => {
    expect(ordenarParaTeste('google', ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'])[0]).toBe('gemini-3.5-flash-lite')
  })
  const lista = { models: ['gemini-3.8-flash-preview', 'gemini-3-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }
  const geminiQueSoFlash25 = () => vi.fn(async (url: string) => {
    if (url.includes('/models?')) return json(lista)
    if (url.includes('gemini-2.5-flash:')) return json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })
    return json({ error: { message: 'Quota exceeded, limit: 0' } }, 429)
  })

  it('testa estáveis e "flash" primeiro, prévias por último', () => {
    expect(ordenarParaTeste('google', lista.models.map((m) => m.name.slice(7)))).toEqual(['gemini-2.5-flash', 'gemini-3-pro', 'gemini-2.5-flash-lite', 'gemini-3.8-flash-preview'])
  })

  it('fica com o primeiro modelo que responde e mostra o resultado de cada um', async () => {
    const f = geminiQueSoFlash25()
    const r = await encontrarModelo({ provedor: 'google', chave: 'k', lista: ['gemini-3-pro', 'gemini-2.5-flash'], preferido: 'gemini-3-pro', fetcher: f as unknown as typeof fetch })
    expect(r.modelo).toBe('gemini-2.5-flash')
    expect(r.resultados).toEqual([{ modelo: 'gemini-3-pro', ok: false, erro: 'limite de pedidos: Quota exceeded, limit: 0' }, { modelo: 'gemini-2.5-flash', ok: true }])
  })

  it('ao salvar a chave, guarda o modelo que respondeu', async () => {
    const gravados: { url: string; corpo: Record<string, unknown> }[] = []
    const banco = vi.fn(async (caminho: string, o: { corpo?: Record<string, unknown> } = {}) => {
      if (caminho.startsWith('memberships?')) return json([{ papel: 'owner' }])
      gravados.push({ url: caminho, corpo: o.corpo ?? {} }); return json(null, 201)
    })
    const res = resposta()
    await atenderChave({ req: { method: 'POST', body: { provedor: 'google', chave: 'AQ.Ab8RNabcdefghijklmnopqrstuvwxyz' } }, res, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: geminiQueSoFlash25() as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(200)
    expect((res.json.mock.calls[0] as unknown[])[0]).toMatchObject({ modelo: 'gemini-2.5-flash', funcionou: true })
    expect(gravados.find((g) => g.url.startsWith('ia_chaves_cliente?on_conflict'))!.corpo).toMatchObject({ modelo: 'gemini-2.5-flash' })
  })

  it('o botão Testar conexão troca para um modelo que responde', async () => {
    const cifrada = cifrar('AQ.Ab8RNabcdefghijklmnopqrstuvwxyz', SEGREDO)
    const gravados: Record<string, unknown>[] = []
    const banco = vi.fn(async (caminho: string, o: { metodo?: string; corpo?: Record<string, unknown> } = {}) => {
      if (caminho.startsWith('memberships?')) return json([{ papel: 'owner' }])
      if (!o.metodo) return json([{ cifrada, modelo: 'gemini-3.8-flash-preview' }])
      gravados.push(o.corpo ?? {}); return json(null, 204)
    })
    const res = resposta()
    await atenderChave({ req: { method: 'POST', body: { acao: 'diagnosticar', provedor: 'google' } }, res, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: geminiQueSoFlash25() as unknown as typeof fetch })
    expect((res.json.mock.calls[0] as unknown[])[0]).toMatchObject({ ok: true, modelo: 'gemini-2.5-flash', trocou: true })
    expect(gravados[0]).toMatchObject({ modelo: 'gemini-2.5-flash' })
  })
})

describe('voz rápida e alternativas na ordem certa', () => {
  it('modelo da conversa em prévia com limite: a conversa passa para o flash estável', async () => {
    const chamados: string[] = []
    const f = vi.fn(async (url: string) => {
      if (url.includes('/models?')) return json({ models: ['gemini-3.8-flash', 'gemini-3-pro', 'gemini-2.5-flash'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) })
      chamados.push(url.match(/models\/([^:]+):/)?.[1] ?? '')
      return url.includes('gemini-2.5-flash:') ? json({ candidates: [{ content: { parts: [{ text: 'Oi' }] } }] }) : json({ error: { message: 'Quota exceeded' } }, 429)
    })
    const r = await conversarIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3.8-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.trocouModelo).toBe('gemini-2.5-flash')
    expect(chamados).toEqual(['gemini-3.8-flash', 'gemini-2.5-flash'])
  })

  it('a voz começa no flash estável, não no modelo em prévia da conversa', async () => {
    const f = vi.fn(async (url: string) => json({ candidates: [{ content: { parts: [{ text: url.includes('gemini-2.5-flash:') ? 'certo' : 'errado' } ] } }] }))
    expect(await transcreverAudio({ provedor: 'google', chave: 'k', modelo: 'gemini-3.8-flash-preview', audio: 'QUJD', tipo: 'audio/webm', fetcher: f as unknown as typeof fetch, pausa: 0 })).toBe('certo')
  })

  it('a voz usa o Flash atual validado pela conversa sem forçar o modelo antigo', async () => {
    const f = vi.fn(async (url: string) => {
      expect(url).toContain('gemini-3.6-flash:generateContent')
      return json({ candidates: [{ content: { parts: [{ text: 'Minha pergunta' }] } }] })
    })
    expect(await transcreverAudio({ provedor: 'google', chave: 'k', modelo: 'gemini-3.6-flash', audio: 'QUJD', tipo: 'audio/webm', fetcher: f as unknown as typeof fetch })).toBe('Minha pergunta')
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('chave AQ. (Vertex AI) e erro detalhado', () => {
  it('erro de cota do Gemini com link de billing não é confundido com saldo insuficiente', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.includes('/models?')) return json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] })
      return url.includes('gemini-2.5-flash:') ? json({ candidates: [{ content: { parts: [{ text: 'Modelo alternativo respondeu' }] } }] }) : json({ error: { message: 'Quota exceeded. Check your plan and billing details.' } }, 429)
    })
    const r = await conversarIA({ provedor: 'google', chave: 'k', modelo: 'gemini-3.6-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.texto).toBe('Modelo alternativo respondeu')
    expect(r.trocouModelo).toBe('gemini-2.5-flash')
  })
  it('chave AQ. do AI Studio funciona sem chamar Vertex, mesmo com projeto salvo pela orientação antiga', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('generativelanguage.googleapis.com')
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('AQ.chave-de-teste')
      return json({ candidates: [{ content: { parts: [{ text: 'Conectado' }] } }] })
    })
    const r = await conversarIA({ provedor: 'google', chave: 'AQ.chave-de-teste|projeto-antigo|us-central1', modelo: 'gemini-2.5-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch })
    expect(r.texto).toBe('Conectado')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('não substitui a chave ativa quando nenhum modelo responde ao teste', async () => {
    const banco = vi.fn(async (caminho: string) => caminho.startsWith('memberships?') ? json([{ papel: 'owner' }]) : json(null, 201))
    const f = vi.fn(async () => json({ error: { message: 'Quota exceeded' } }, 429))
    const res = resposta()
    await atenderChave({ req: { method: 'POST', body: { provedor: 'google', chave: 'AQ.Ab8RNabcdefghijklmnopqrstuvwxyz' } }, res, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: f as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(400)
    expect(banco).toHaveBeenCalledTimes(1)
  })

  it('chave AQ. tenta a Gemini API primeiro e mantém alternativa Vertex', async () => {
    const urls: string[] = []
    const f = vi.fn(async (url: string) => {
      urls.push(url)
      if (url.includes('/models?')) return json({ error: { message: 'API key not valid' } }, 400)
      return url.includes('aiplatform.googleapis.com') ? json({ candidates: [{ content: { parts: [{ text: 'Oi da Vertex' }] } }] }) : json({ error: { message: 'API key not valid' } }, 403)
    })
    const lista = await testarChave({ provedor: 'google', chave: 'AQ.Ab8RNabcdefghijklmnop', fetcher: f as unknown as typeof fetch })
    expect(lista).toContain('gemini-2.5-flash')
    const r = await conversarIA({ provedor: 'google', chave: 'AQ.Ab8RNabcdefghijklmnop', modelo: 'gemini-2.5-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.texto).toBe('Oi da Vertex')
    expect(urls.find((u) => u.includes(':generateContent'))).toContain('generativelanguage.googleapis.com')
  })

  it('chave AIza continua na Gemini API e, se ela recusar, tenta a Vertex', async () => {
    const urls: string[] = []
    const f = vi.fn(async (url: string) => { urls.push(url); return url.includes('generativelanguage') ? json({ error: { message: 'denied' } }, 403) : json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) })
    const r = await conversarIA({ provedor: 'google', chave: 'AIza' + 'x'.repeat(35), modelo: 'gemini-2.5-flash', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.texto).toBe('ok')
    expect(urls[0]).toContain('generativelanguage')
  })

  it('quando nada responde, a mensagem mostra o que cada modelo respondeu', async () => {
    const f = vi.fn(async (url: string) => url.includes('/models?') ? json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }) : json({ error: { message: 'Model gemini-x is not found for API version v1beta' } }, 404))
    await expect(conversarIA({ provedor: 'google', chave: 'AIza' + 'x'.repeat(35), modelo: 'gemini-x', sistema: 'S', mensagens: [{ papel: 'usuario', texto: 'oi' }], fetcher: f as unknown as typeof fetch, pausa: 0 }))
      .rejects.toThrow(/O que cada modelo respondeu: gemini-x: Model gemini-x is not found/)
  })
})

describe('Google Cloud: chave com ID do projeto', () => {
  it('projeto mantém alternativas Vertex sem desviar chaves do AI Studio', () => {
    const urls = enderecosGemini('AQ.chave123|meu-projeto-123|southamerica-east1', 'gemini-2.5-flash').map((e) => e.url.replace(/\?key=.*/, ''))
    expect(urls[1]).toBe('https://southamerica-east1-aiplatform.googleapis.com/v1/projects/meu-projeto-123/locations/southamerica-east1/publishers/google/models/gemini-2.5-flash:generateContent')
    expect(urls[2]).toBe('https://aiplatform.googleapis.com/v1/projects/meu-projeto-123/locations/global/publishers/google/models/gemini-2.5-flash:generateContent')
    expect(urls[3]).toContain('us-central1-aiplatform.googleapis.com')
    expect(urls[0]).toContain('generativelanguage')
  })

  it('o projeto não vai junto na chave enviada ao Google', () => {
    const e = enderecosGemini('AQ.chave123|meu-projeto-123|', 'gemini-2.5-flash')
    expect(e[1].url).toContain('?key=AQ.chave123')
    expect(e[0].url).not.toContain('meu-projeto-123|')
    expect(e.find((x) => x.url.includes('generativelanguage'))!.cabecalho).toEqual({ 'x-goog-api-key': 'AQ.chave123' })
  })

  it('ao salvar, guarda chave + projeto cifrados e mostra só o final da chave', async () => {
    const gravados: Record<string, unknown>[] = []
    const banco = vi.fn(async (caminho: string, o: { corpo?: Record<string, unknown> } = {}) => {
      if (caminho.startsWith('memberships?')) return json([{ papel: 'owner' }])
      if (caminho.startsWith('ia_chaves_cliente?on_conflict')) gravados.push(o.corpo!)
      return json(null, 201)
    })
    const f = vi.fn(async (url: string) => url.includes('/projects/meu-projeto-123/') ? json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) : json({ error: { message: 'denied' } }, 403))
    const res = resposta()
    await atenderChave({ req: { method: 'POST', body: { provedor: 'google', chave: 'AQ.Ab8RNabcdefghijklmnopqrstuvwxyz', projeto: 'meu-projeto-123', regiao: 'us-central1' } }, res, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: f as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(200)
    expect(decifrar(String(gravados[0].cifrada), SEGREDO)).toBe('AQ.Ab8RNabcdefghijklmnopqrstuvwxyz|meu-projeto-123|us-central1')
    expect(gravados[0].final).toBe('wxyz')
  })

  it('recusa mostra a causa do Google sem exigir projeto para uma chave AQ.', async () => {
    const banco = vi.fn(async (caminho: string) => caminho.startsWith('memberships?') ? json([{ papel: 'owner' }]) : json(null, 201))
    const f = vi.fn(async () => json({ error: { message: 'denied' } }, 403))
    const res = resposta()
    await atenderChave({ req: { method: 'POST', body: { provedor: 'google', chave: 'AQ.Ab8RNabcdefghijklmnopqrstuvwxyz' } }, res, org: ORG, usuario: USER, banco, segredo: SEGREDO, fetcher: f as unknown as typeof fetch })
    expect(res.status).toHaveBeenCalledWith(400)
    expect(String((res.json.mock.calls[0] as unknown[])[0] && ((res.json.mock.calls[0] as unknown[])[0] as { error: string }).error)).toContain('denied')
  })
})
