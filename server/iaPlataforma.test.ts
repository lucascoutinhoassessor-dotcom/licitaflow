import { describe, expect, it, vi } from 'vitest'
import { atenderIAPlataforma, chaveDaPlataforma, chaveDosAgentes, comCotaPlataforma } from './iaPlataforma.js'
import { cifrar, decifrar, comAlternativa, testarChave, transcreverAudio } from './iaCliente.js'

const segredo = 'segredo-teste-plataforma'
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })
const resposta = () => { const r = { status: vi.fn(() => r), json: vi.fn(() => r), setHeader: vi.fn() }; return r }
const config = { provedor: 'openai', cifrada: cifrar('sk-proj-chave-privada-abcdefghijklmnopqrstuvwxyz', segredo), final: 'wxyz', modelo: 'gpt-5', modelos: ['gpt-5', 'gpt-4.1'], disponiveis: ['gpt-5', 'gpt-4.1'], ativa: true, limite_mensal: 2 }

describe('IAs da plataforma', () => {
  it('agentes usam credenciais próprias e nunca consultam a preferência do assistente', async () => {
    const banco = vi.fn(async () => json([config]))
    expect(await chaveDosAgentes({ banco, segredo })).toMatchObject({ origem: 'agentes', modelo: 'gpt-5' })
    expect(banco.mock.calls).toEqual([['ia_chaves_agentes?ativa=is.true&select=*&limit=1']])
  })
  it('cadastro dos agentes fica separado do cadastro oferecido no robô', async () => {
    const banco = vi.fn(async () => json([config]))
    await atenderIAPlataforma({ req: { method: 'GET', query: { destino: 'agentes' } }, res: resposta(), banco, comoUsuario: async () => json(true), segredo, usuario: 'u' })
    expect(banco.mock.calls[0][0]).toContain('ia_chaves_agentes?')
  })
  it('nega acesso antes de ler qualquer chave quando não é master', async () => {
    const banco = vi.fn(); const res = resposta()
    await atenderIAPlataforma({ req: { method: 'GET' }, res, banco, comoUsuario: async () => json(false), segredo, usuario: 'u' })
    expect(res.status).toHaveBeenCalledWith(403); expect(banco).not.toHaveBeenCalled()
  })
  it('master recebe metadados sem chave, mesmo se o banco retornar campos extras', async () => {
    const res = resposta()
    await atenderIAPlataforma({ req: { method: 'GET' }, res, banco: async () => json([config]), comoUsuario: async () => json(true), segredo, usuario: 'u' })
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('cifrada')
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('chave-privada')
  })
  it('salva a chave cifrada e recusa modelo fora da lista real', async () => {
    const banco = vi.fn(async () => json([])); const res = resposta()
    const fetcher = vi.fn(async () => json({ data: [{ id: 'gpt-5' }] }))
    const base = { res, banco, comoUsuario: async () => json(true), segredo, usuario: 'u', fetcher }
    const body = { provedor: 'openai', chave: 'sk-proj-abcdefghijklmnopqrstuvwxyz', modelo: 'gpt-5', modelos: ['gpt-5'], ativa: false }
    await atenderIAPlataforma({ ...base, req: { method: 'POST', body } })
    const dados = (banco.mock.calls as unknown as [string, { corpo?: typeof config }][]).find(([p]) => p.includes('on_conflict'))?.[1].corpo
    expect(dados).toBeDefined(); expect(decifrar(dados!.cifrada, segredo)).toBe(body.chave)
    expect(JSON.stringify(res.json.mock.calls)).not.toContain(body.chave)
    await expect(atenderIAPlataforma({ ...base, req: { method: 'POST', body: { ...body, modelos: ['gpt-5', 'gpt-inventado'] } } })).rejects.toMatchObject({ status: 400 })
  })
  it('resolve só os modelos liberados e recusa configuração desativada', async () => {
    const banco = vi.fn(async (p: string) => json(p.startsWith('ia_preferencia_org') ? [{ provedor: 'openai', modelo: 'gpt-removido' }] : [config]))
    expect(await chaveDaPlataforma({ banco, org: 'o', segredo })).toMatchObject({ origem: 'plataforma', modelo: 'gpt-5', modelosPermitidos: config.modelos })
    await expect(chaveDaPlataforma({ banco: async (p: string) => json(p.startsWith('ia_preferencia_org') ? [{ provedor: 'openai' }] : []), org: 'o', segredo })).rejects.toMatchObject({ status: 409 })
  })
  it('reserva antes da chamada, conclui o sucesso e devolve vaga em erro HTTP', async () => {
    const banco = vi.fn(async () => json('reserva-id'))
    for (const codigo of [200, 502]) {
      const res = resposta()
      await comCotaPlataforma({ banco, org: 'o', usuario: 'u', propria: { origem: 'plataforma', provedor: 'google' }, res }, async (r: ReturnType<typeof resposta>) => {
        expect(banco.mock.calls.at(-1)?.[0]).toBe('rpc/ia_plataforma_reservar')
        return r.status(codigo).json({ ok: codigo === 200 })
      })
      expect(banco.mock.calls.at(-1)).toEqual(['rpc/ia_assistente_finalizar', { metodo: 'POST', corpo: { p_id: 'reserva-id', p_estado: codigo === 200 ? 'concluida' : 'falha' } }])
      expect(res.status).toHaveBeenCalledWith(codigo)
    }
  })
  it('bloqueia chamada sem cota e chave própria não usa reserva', async () => {
    const fazer = vi.fn(); const banco = vi.fn(async () => { throw new Error('Limite mensal atingido') })
    await expect(comCotaPlataforma({ banco, org: 'o', usuario: 'u', propria: { origem: 'plataforma' }, res: resposta() }, fazer)).rejects.toMatchObject({ status: 429 })
    expect(fazer).not.toHaveBeenCalled()
    await comCotaPlataforma({ banco, propria: { origem: 'cliente' }, res: resposta() }, fazer)
    expect(banco).toHaveBeenCalledTimes(1); expect(fazer).toHaveBeenCalledTimes(1)
  })
  it('fallback da plataforma nunca descobre nem usa modelo não liberado', async () => {
    const fetcher = vi.fn(); const tentados: string[] = []
    const r = await comAlternativa({ provedor: 'openai', chave: 'x', modelo: 'gpt-5', modelosPermitidos: ['gpt-5', 'gpt-4.1'], fetcher, pausa: 0 }, async (m: string) => {
      tentados.push(m)
      if (m === 'gpt-5') throw Object.assign(new Error('quota'), { sobrecarga: true, cota: true })
      return { ok: true }
    })
    expect(r.modeloUsado).toBe('gpt-4.1'); expect(tentados).toEqual(['gpt-5', 'gpt-4.1']); expect(fetcher).not.toHaveBeenCalled()
  })
  it('consulta todas as páginas Gemini e Claude sem misturar chaves', async () => {
    for (const provedor of ['google', 'anthropic']) {
      const fetcher = vi.fn(async (url: string, init: RequestInit) => {
        const h = init.headers as Record<string, string>; const chave = h['x-goog-api-key'] ?? h['x-api-key']
        const segunda = url.includes('pageToken=') || url.includes('after_id=')
        return json(provedor === 'google' ? { models: [{ name: `models/gemini-${chave}-${segunda ? 'b' : 'a'}`, supportedGenerationMethods: ['generateContent'] }], ...(segunda ? {} : { nextPageToken: 'p2' }) } : { data: [{ id: `claude-${chave}-${segunda ? 'b' : 'a'}` }], has_more: !segunda, last_id: 'p2' })
      })
      const a = await testarChave({ provedor, chave: 'chave1', fetcher }); const b = await testarChave({ provedor, chave: 'chave2', fetcher })
      expect(a).toHaveLength(2); expect(b).toHaveLength(2); expect(a.every((m: string) => !b.includes(m))).toBe(true)
      expect(fetcher).toHaveBeenCalledTimes(4)
    }
  })
  it('transcrição não chama modelo OpenAI fora da lista liberada', async () => {
    const fetcher = vi.fn()
    await expect(transcreverAudio({ provedor: 'openai', chave: 'x', modelo: 'gpt-5', modelosPermitidos: ['gpt-5'], audio: 'QUJD', tipo: 'audio/webm', fetcher })).rejects.toMatchObject({ semAudio: true })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('Gemini do LicitaForce por organização', () => {
  const ALFA = '6d75e68a-bd9f-4c88-8e38-50cac2321b65'
  const BETA = '85ee3018-aad9-4945-ac78-7db408dbab28'
  const google = {...config, provedor:'google', modelo:'gemini-2.5-flash',modelos:['gemini-2.5-flash']}
  it('agentes negam por padrão, segregam organizações e respeitam a revogação sem cache', async () => {
    const liberados = new Set<string>()
    const banco = vi.fn(async (c: string, opts?: { corpo?: { p_org: string; p_destino: string } }) =>
      c === 'rpc/ia_gemini_liberado' ? json(opts?.corpo?.p_destino === 'agentes' && liberados.has(opts.corpo.p_org)) : json([google]))
    expect(await chaveDosAgentes({ banco, org:ALFA, segredo })).toBeNull()
    liberados.add(ALFA)
    expect(await chaveDosAgentes({ banco, org:ALFA, segredo })).toMatchObject({ provedor:'google', origem:'agentes' })
    expect(await chaveDosAgentes({ banco, org:BETA, segredo })).toBeNull()
    liberados.delete(ALFA)
    expect(await chaveDosAgentes({ banco, org:ALFA, segredo })).toBeNull()
    expect(await chaveDosAgentes({ banco, segredo })).toBeNull()
  })
  it('assistente consulta sua própria autorização antes de ler a conexão e falha fechado', async () => {
    let permitido = false
    const banco = vi.fn(async (c: string, opts?: { corpo?: {p_destino:string} }) => {
      if (c.startsWith('ia_preferencia_org?')) return json([{ provedor:'google', modelo:google.modelo }])
      if (c === 'rpc/ia_gemini_liberado') return permitido ? json(opts?.corpo?.p_destino === 'assistente') : new Response(null, {status:503})
      return json([google])
    })
    await expect(chaveDaPlataforma({ banco, org:ALFA, segredo })).rejects.toMatchObject({status:403})
    expect(banco.mock.calls.some(([c]) => c.startsWith('ia_chaves_plataforma?'))).toBe(false)
    permitido = true
    expect(await chaveDaPlataforma({ banco, org:ALFA, segredo })).toMatchObject({provedor:'google',origem:'plataforma'})
    permitido = false
    await expect(chaveDaPlataforma({ banco, org:ALFA, segredo })).rejects.toMatchObject({status:403})
  })
})
