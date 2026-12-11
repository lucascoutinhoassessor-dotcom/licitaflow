import { afterEach, describe, expect, it, vi } from 'vitest'
import { lerJSON, previaEngajamentoIA, publicarEngajamento, redigirComChave, redigirEngajamento } from './engajamentoIA.js'
import { criarHandler } from './push.js'

function sdkFalso(saida: unknown) {
  const pedidos: any[] = []
  return { pedidos, beta: { messages: { parse: vi.fn(async (p: any) => { pedidos.push(p); return { stop_reason: 'end_turn', parsed_output: saida } }) } } }
}

const rascunho = { id: 'r1', cliente: 'Papelaria Ana', turno: 'manha', gatilho: 'disputa_hoje', titulo: 'Bom dia! Hoje tem disputa',
  texto: 'Bom dia, Ana! Você tem 1 disputa(s) hoje.', link: '/app/processos', sinais: { nome: 'Ana', disputas_hoje: 1 }, tom: 'direto',
  orientacao_geral: 'Fale da Sentinela', orientacao_cliente: 'Cliente novo' }

describe('IA de engajamento', () => {
  it('reescreve com Haiku levando tom, turno, orientações e números do cliente', async () => {
    const sdk = sdkFalso({ titulo: '  Ana, disputa hoje ', texto: 'Sua disputa é hoje. Revise a proposta e os documentos antes da sessão.' })
    const r = await redigirEngajamento(rascunho, sdk as any)
    expect(r).toEqual({ titulo: 'Ana, disputa hoje', texto: 'Sua disputa é hoje. Revise a proposta e os documentos antes da sessão.' })
    const p = sdk.pedidos[0]
    expect(p.model).toBe('claude-haiku-5-5')
    expect(p.messages[0].content).toContain('Turno: manhã')
    expect(p.messages[0].content).toContain('curto e direto')
    expect(p.messages[0].content).toContain('Gerais: Fale da Sentinela')
    expect(p.messages[0].content).toContain('Deste cliente: Cliente novo')
    expect(p.messages[0].content).toContain('"disputas_hoje":1')
  })

  it('texto curto demais ou recusa da IA: sai o texto do modelo', async () => {
    expect(await redigirEngajamento(rascunho, sdkFalso({ titulo: 'Oi', texto: 'curto' }) as any)).toBeNull()
    expect(await redigirEngajamento(rascunho, sdkFalso(null) as any)).toBeNull()
  })

  it('publica cada rascunho, com a IA quando der e sem ela quando falhar', async () => {
    const publicados: any[] = []
    const chamar = vi.fn(async (path: string, o: any) => {
      if (path.endsWith('/engajamento_rascunhos')) return [rascunho, { ...rascunho, id: 'r2' }]
      publicados.push(JSON.parse(o.body)); return true
    })
    const redigir = vi.fn(async (m: any) => { if (m.id === 'r2') throw new Error('falhou'); return { titulo: 'Título IA', texto: 'Texto reescrito pela IA.' } })
    const r = await publicarEngajamento({ token: 't', chamar, env: { ANTHROPIC_API_KEY: 'x' }, redigir })
    expect(r).toEqual({ ia: 1, prontas: 1 })
    expect(publicados).toEqual([
      { p_token: 't', p_id: 'r1', p_titulo: 'Título IA', p_texto: 'Texto reescrito pela IA.' },
      { p_token: 't', p_id: 'r2', p_titulo: null, p_texto: null },
    ])
  })

  it('sem chave da IA, publica o texto dos modelos sem chamar a IA', async () => {
    const redigir = vi.fn()
    const chamar = vi.fn(async (path: string) => (path.endsWith('/engajamento_rascunhos') ? [rascunho] : true))
    expect(await publicarEngajamento({ token: 't', chamar, env: {}, redigir })).toEqual({ ia: 0, prontas: 1 })
    expect(redigir).not.toHaveBeenCalled()
  })

  it('sem chave da Vercel, usa a IA do painel por cliente (uma consulta por cliente) e pula quem não tem IA liberada', async () => {
    const publicados: any[] = []
    const chamar = vi.fn(async (path: string, o: any) => {
      if (path.endsWith('/engajamento_rascunhos')) return [{ ...rascunho, org_id: 'o1' }, { ...rascunho, id: 'r2', org_id: 'o1' }, { ...rascunho, id: 'r3', org_id: 'o2' }]
      publicados.push(JSON.parse(o.body)); return true
    })
    const obterChave = vi.fn(async (org: string) => (org === 'o1' ? { provedor: 'google', chave: 'k', modelo: 'gemini-x' } : null))
    const redigirPainel = vi.fn(async () => ({ titulo: 'Do Gemini', texto: 'Texto escrito pelo Gemini.' }))
    const r = await publicarEngajamento({ token: 't', chamar, env: {}, obterChave, redigirPainel })
    expect(r).toEqual({ ia: 2, prontas: 1 })
    expect(obterChave).toHaveBeenCalledTimes(2)
    expect(publicados.find((p) => p.p_id === 'r3')).toMatchObject({ p_titulo: null, p_texto: null })
  })

  it('IA do painel: pede JSON, lê a resposta mesmo entre crases e desiste se demorar', async () => {
    const conversar = vi.fn(async () => ({ texto: '```json\n{"titulo":"Ana, disputa hoje","texto":"Revise a proposta antes da sessão das 14h."}\n```' }))
    expect(await redigirComChave(rascunho, { provedor: 'google', chave: 'k', modelo: 'g' }, { conversar: conversar as any })).toEqual({ titulo: 'Ana, disputa hoje', texto: 'Revise a proposta antes da sessão das 14h.' })
    expect((conversar.mock.calls[0] as any[])[0]).toMatchObject({ provedor: 'google', sistema: expect.stringContaining('objeto JSON') })
    expect(lerJSON('sem json')).toBeNull()
    const lenta = vi.fn(() => new Promise(() => undefined))
    await expect(redigirComChave(rascunho, { provedor: 'google', chave: 'k', modelo: 'g' }, { conversar: lenta as any, tempoMs: 10 })).rejects.toThrow('demorou')
  })

  it('prévia com a IA só reescreve os turnos que têm mensagem', async () => {
    const redigir = vi.fn(async () => ({ titulo: 'IA', texto: 'Texto da IA para a prévia.' }))
    const r = await previaEngajamentoIA({ previa: { sinais: {}, turnos: [{ turno: 'manha', modelo: 'm1', titulo: 'a', texto: 'b' }, { turno: 'fim' }] },
      cliente: 'Ana', config: { tom: 'animado' }, redigir })
    expect(r.turnos[0].ia).toEqual({ titulo: 'IA', texto: 'Texto da IA para a prévia.' })
    expect(r.turnos[1]).toEqual({ turno: 'fim' })
    expect(redigir).toHaveBeenCalledTimes(1)
  })
})

describe('ações de engajamento do api/push', () => {
  const env = { ...process.env }
  afterEach(() => { process.env = { ...env } })

  function chamar(opcoes: any, body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }, admin = true) {
    const fetcher = vi.fn(async (url: string) => {
      const json = url.endsWith('/auth/v1/user') ? { id: 'u1' } : url.includes('is_platform_admin') ? admin
        : url.includes('admin_engajamento_previa') ? { sinais: { nome: 'Ana' }, turnos: [{ turno: 'manha', modelo: 'm1', titulo: 'Oi', texto: 'Texto do modelo' }] }
        : url.includes('engajamento_config') ? [{ tom: 'animado', orientacao: null }]
        : url.includes('engajamento_clientes') ? [] : url.includes('organizations') ? [{ nome: 'Papelaria Ana' }]
        : url.includes('engajamento_rascunhos') ? [] : null
      return new Response(JSON.stringify(json), { status: 200 })
    })
    const res: any = { status(c: number) { this.code = c; return this }, json(j: unknown) { this.body = j; return this }, setHeader() {} }
    return criarHandler({ fetcher: fetcher as any, ...opcoes }).call(null, { method: 'POST', headers, body }, res).then(() => res)
  }

  it('rotina exige o token do agendador', async () => {
    process.env.SUPABASE_URL = 'https://db.exemplo'; process.env.SUPABASE_ANON_KEY = 'a'; process.env.SUPABASE_SERVICE_ROLE_KEY = 's'
    expect((await chamar({}, { acao: 'engajamento' }, { 'x-coleta': 'nada' })).code).toBe(401)
    const ok = await chamar({}, { acao: 'engajamento' }, { 'x-coleta': 'a'.repeat(64) })
    expect(ok.code).toBe(200)
    expect(ok.body).toEqual({ ia: 0, prontas: 0 })
  })

  it('prévia com IA: só o master, cliente válido e chave da IA', async () => {
    process.env.SUPABASE_URL = 'https://db.exemplo'; process.env.SUPABASE_ANON_KEY = 'a'; process.env.SUPABASE_SERVICE_ROLE_KEY = 's'
    delete process.env.ANTHROPIC_API_KEY
    const org = '11111111-1111-1111-1111-111111111111'
    expect((await chamar({}, { acao: 'engajamento_previa', org }, undefined, false)).code).toBe(403)
    expect((await chamar({}, { acao: 'engajamento_previa', org: 'x' })).code).toBe(400)
    expect((await chamar({}, { acao: 'engajamento_previa', org })).code).toBe(503)
    const redigirEngajamento = vi.fn(async () => ({ titulo: 'Oi, Ana', texto: 'Texto reescrito para a Ana.' }))
    const r = await chamar({ redigirEngajamento }, { acao: 'engajamento_previa', org })
    expect(r.code).toBe(200)
    expect(r.body.turnos[0].ia).toEqual({ titulo: 'Oi, Ana', texto: 'Texto reescrito para a Ana.' })
    expect((redigirEngajamento.mock.calls[0] as any[])[0]).toMatchObject({ cliente: 'Papelaria Ana', tom: 'animado' })
  })
})
