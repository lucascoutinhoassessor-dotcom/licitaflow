import { afterEach, describe, expect, it, vi } from 'vitest'
import { previaMensagens, publicarMensagensIA, redigirAutomatica, redigirMensagem } from './mensagensIA.js'
import { criarHandler } from './push.js'

function clienteFalso(respostas: Record<string, unknown>) {
  const pedidos: any[] = []
  return {
    pedidos,
    beta: { messages: { parse: vi.fn(async (p: any) => {
      pedidos.push(p)
      const nome = /Cliente: (.*)/.exec(p.messages[0].content)?.[1] ?? ''
      return { stop_reason: 'end_turn', parsed_output: respostas[nome], usage: { input_tokens: 1000, output_tokens: 100 } }
    }) } },
  }
}

describe('mensagens da IA pedidas pelo master', () => {
  it('redige com Haiku a partir da análise do cliente e limita o link às telas do app', async () => {
    const cliente = clienteFalso({ 'Papelaria Ana': { enviar: true, titulo: ' Disputa amanhã ', texto: 'Confira a proposta do pregão de papel A4 antes das 9h.', link: 'https://fora.exemplo' } })
    const r = await redigirMensagem({ instrucao: 'Lembre quem tem disputa amanhã', nome: 'Papelaria Ana', analise: { disputas_amanha: [{ objeto: 'Papel A4', hora: '09:00' }] }, cliente: cliente as any })
    expect(r).toMatchObject({ enviar: true, titulo: 'Disputa amanhã', link: '/app' })
    expect(cliente.pedidos[0].model).toBe('claude-haiku-5-5')
    expect(cliente.pedidos[0].messages[0].content).toContain('Papel A4')
  })

  it('pula clientes a quem a instrução não se aplica e soma o custo', async () => {
    const cliente = clienteFalso({
      'Papelaria Ana': { enviar: true, titulo: 'Disputa amanhã', texto: 'Confira a proposta.', link: '/app/processos' },
      'Beto Obras': { enviar: false, titulo: '', texto: '', link: '/app' },
    })
    const r = await previaMensagens({ instrucao: 'Lembre quem tem disputa amanhã', analises: [
      { org_id: 'a', nome: 'Papelaria Ana', analise: {} }, { org_id: 'b', nome: 'Beto Obras', analise: {} },
    ], cliente: cliente as any })
    expect(r.itens).toEqual([
      { org_id: 'a', nome: 'Papelaria Ana', enviar: true, titulo: 'Disputa amanhã', texto: 'Confira a proposta.', link: '/app/processos' },
      { org_id: 'b', nome: 'Beto Obras', enviar: false },
    ])
    expect(r.custo_usd).toBeGreaterThan(0)
  })
})

describe('ação ia_previa do api/push', () => {
  const env = { ...process.env }
  afterEach(() => { process.env = { ...env } })

  function chamar(handler: any, body: unknown, admin = true) {
    const fetcher = vi.fn(async (url: string) => {
      const json = url.endsWith('/auth/v1/user') ? { id: 'u1' } : url.includes('is_platform_admin') ? admin
        : url.includes('admin_mensagens_ia_analises') ? [{ org_id: 'a', nome: 'Papelaria Ana', analise: {} }] : null
      return new Response(JSON.stringify(json), { status: 200 })
    })
    const res: any = { status(c: number) { this.code = c; return this }, json(j: unknown) { this.body = j; return this }, setHeader() {} }
    return criarHandler({ fetcher: fetcher as any, ...handler }).call(null, { method: 'POST', headers: { authorization: 'Bearer t' }, body }, res).then(() => res)
  }

  it('só o master usa, e sem chave da IA explica que os modelos prontos continuam', async () => {
    process.env.SUPABASE_URL = 'https://db.exemplo'; process.env.SUPABASE_ANON_KEY = 'a'; process.env.SUPABASE_SERVICE_ROLE_KEY = 's'
    delete process.env.ANTHROPIC_API_KEY
    expect((await chamar({}, { acao: 'ia_previa', instrucao: 'Lembre quem tem disputa' }, false)).code).toBe(403)
    const semChave = await chamar({}, { acao: 'ia_previa', instrucao: 'Lembre quem tem disputa' })
    expect(semChave.code).toBe(503)
    expect(semChave.body.error).toMatch(/modelos prontos/)
    expect((await chamar({}, { acao: 'ia_previa', instrucao: 'x' })).code).toBe(400)
    const ok = await chamar({ redigir: async ({ analises }: any) => ({ itens: analises.map((a: any) => ({ ...a, enviar: true })), custo_usd: 0 }) }, { acao: 'ia_previa', instrucao: 'Lembre quem tem disputa', orgs: null })
    expect(ok.code).toBe(200)
    expect(ok.body.itens[0].nome).toBe('Papelaria Ana')
  })
})

describe('rotina automática com a IA redigindo', () => {
  const rascunhos = [
    { id: 'r1', tipo: 'engajamento', titulo: 'Faz 5 dias que você não abre o LicitaForce', texto: 'Nesse tempo surgiram 12 oportunidades no Radar para Papelaria Ana.', link: '/app/agentes/radar', cliente: 'Papelaria Ana', contexto: { orientacao_geral: 'Fale da Black Friday', orientacao_cliente: 'Cliente foca em papelaria escolar', analise: { empresa: 'Papelaria Ana' } } },
    { id: 'r2', tipo: 'novidade', titulo: 'Disputa hoje às 15:00', texto: 'Disputa hoje às 15:00: Material de escritório.', link: '/app/processos', cliente: 'Beto Obras', contexto: {} },
  ]
  function banco() {
    const publicados: any[] = []
    const chamar = vi.fn(async (path: string, init: any) => {
      const corpo = JSON.parse(init.body)
      if (path.endsWith('/mensagens_ia_rascunhos')) return rascunhos
      if (path.endsWith('/mensagens_ia_publicar')) { publicados.push(corpo); return true }
      return null
    })
    return { chamar, publicados }
  }

  it('reescreve com as orientações do master e do cliente, mantendo os fatos', async () => {
    const pedidos: any[] = []
    const sdk = { beta: { messages: { parse: vi.fn(async (p: any) => { pedidos.push(p); return { stop_reason: 'end_turn', parsed_output: { titulo: ' Ana, 12 oportunidades te esperam ', texto: 'Surgiram 12 oportunidades de papelaria escolar no Radar. Toque para ver.' } } }) } } }
    const r = await redigirAutomatica({ ...rascunhos[0], sdk } as any)
    expect(r).toEqual({ titulo: 'Ana, 12 oportunidades te esperam', texto: 'Surgiram 12 oportunidades de papelaria escolar no Radar. Toque para ver.' })
    expect(pedidos[0].model).toBe('claude-haiku-5-5')
    expect(pedidos[0].messages[0].content).toContain('Black Friday')
    expect(pedidos[0].messages[0].content).toContain('papelaria escolar')
    expect(pedidos[0].messages[0].content).toContain('12 oportunidades')
  })

  it('publica com o texto da IA; sem chave ou com falha da IA sai o texto pronto', async () => {
    const env = { ANTHROPIC_API_KEY: 'k' } as any
    const a = banco()
    const redigir = vi.fn(async (m: any) => { if (m.id === 'r2') throw new Error('falhou'); return { titulo: 'Novo título', texto: 'Texto novo da IA para o cliente.' } })
    expect(await publicarMensagensIA({ token: 't', chamar: a.chamar, env, redigir })).toEqual({ ia: 1, prontas: 1 })
    expect(a.publicados).toEqual([
      { p_token: 't', p_id: 'r1', p_titulo: 'Novo título', p_texto: 'Texto novo da IA para o cliente.' },
      { p_token: 't', p_id: 'r2', p_titulo: null, p_texto: null },
    ])
    const b = banco()
    const nunca = vi.fn()
    expect(await publicarMensagensIA({ token: 't', chamar: b.chamar, env: {}, redigir: nunca })).toEqual({ ia: 0, prontas: 2 })
    expect(nunca).not.toHaveBeenCalled()
  })

  it('a ação mensagens-ia do api/push exige o token do agendador', async () => {
    process.env.SUPABASE_URL = 'https://db.exemplo'; process.env.SUPABASE_ANON_KEY = 'a'; process.env.SUPABASE_SERVICE_ROLE_KEY = 's'
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('mensagens_ia_rascunhos') ? [] : null), { status: 200 }))
    const res: any = { status(c: number) { this.code = c; return this }, json(j: unknown) { this.body = j; return this }, setHeader() {} }
    await criarHandler({ fetcher: fetcher as any }).call(null, { method: 'POST', headers: {}, body: { acao: 'mensagens-ia' } }, res)
    expect(res.code).toBe(401)
    await criarHandler({ fetcher: fetcher as any }).call(null, { method: 'POST', headers: { 'x-coleta': 'a'.repeat(64) }, body: { acao: 'mensagens-ia' } }, res)
    expect(res.code).toBe(200)
    expect(res.body).toEqual({ ia: 0, prontas: 0 })
  })
})
