import { describe, expect, it, vi } from 'vitest'
import { cifrar } from './asaas.js'
import { garantirWebhookDireto } from './whatsappDireto.mjs'
import { conferirConexao, silencioMaximo, vigiarWhatsapp } from './whatsappVigia.mjs'

const env = { SUPABASE_SERVICE_ROLE_KEY: 'servico-de-teste' }
const cfg = { url: 'https://zap.exemplo.com', instancia: 'licitaforce', chave: 'k' }
const G = '120363000000000001@g.us'
const esperar = async () => undefined
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status })
const TARDE = Date.parse('2026-12-24T18:00:00Z') // 15h em Brasília

/** Evolution simulada: `viva` diz se o WhatsApp responde; reiniciar troca pelo próximo estado. */
function evolution({ viva = true, estado = 'open', depois = { viva: true, estado: 'open' }, erroGrupo = 'Timed Out', qr = '' } = {}) {
  const pedidos: string[] = []
  const f = vi.fn(async (url: string, op: { method?: string } = {}) => {
    const rota = new URL(url).pathname
    pedidos.push(`${op.method ?? 'GET'} ${rota}`)
    if (rota.startsWith('/instance/connectionState/')) return json({ instance: { state: estado } })
    if (rota.startsWith('/group/findGroupInfos/')) return viva ? json({ id: G }) : json({ response: { message: ['Error fetching group', erroGrupo] } }, 404)
    if (rota.startsWith('/instance/restart/') || rota.startsWith('/instance/connect/')) { viva = depois.viva; estado = depois.estado; return json(qr ? { base64: qr } : { instance: { state: estado } }) }
    return json({}, 404)
  })
  return { f: f as unknown as typeof fetch, pedidos, mexeu: () => pedidos.some((p) => /restart|\/connect\//.test(p)) }
}
function banco(verificado_em: string | null, url = cfg.url) {
  const linha = { ativo: true, url, instancia: 'licitaforce', chave_cifrada: cifrar('k', env), verificado_em }
  const avisos: { p_chave: string; p_titulo: string }[] = []
  const chamar = vi.fn(async (rota: string, op: { method?: string; body?: string } = {}) => {
    if (rota.includes('lembretes_autorizar')) return null
    if (rota.includes('vigia_cargas_avisar')) { avisos.push(JSON.parse(op.body!)); return 1 }
    if (rota.startsWith('/rest/v1/whatsapp_grupos')) return [{ grupo_jid: G }]
    if (op.method === 'PATCH') { Object.assign(linha, JSON.parse(op.body!)); return null }
    return [{ ...linha }]
  })
  return { linha, avisos, chamar }
}
const rodar = (b: ReturnType<typeof banco>, e: ReturnType<typeof evolution>, agora = TARDE) =>
  vigiarWhatsapp({ token: 'a'.repeat(40), chamar: b.chamar, env, fetcher: e.f, agora: () => agora, esperar, registrar: () => undefined } as never)
const ha = (min: number) => new Date(TARDE - min * 60000).toISOString()

describe('vigia do WhatsApp', () => {
  it('conexão viva e com movimento: não mexe em nada', async () => {
    const b = banco(ha(20)), e = evolution()
    expect(await rodar(b, e)).toEqual({ situacao: 'ok', silencio: false })
    expect(e.mexeu()).toBe(false)
    expect(b.linha.verificado_em).toBe(ha(20))
  })
  it('diz "conectado" mas o WhatsApp não responde: reconecta sozinho, sem incomodar ninguém', async () => {
    const b = banco(ha(40)), e = evolution({ viva: false })
    expect((await rodar(b, e)).situacao).toBe('reconectado')
    expect(e.pedidos).toContain('POST /instance/restart/licitaforce')
    expect(b.avisos).toHaveLength(0)
    expect(Date.parse(b.linha.verificado_em!)).toBe(TARDE)
  })
  it('responde, mas nada chega há mais de 2 horas: refaz a conexão uma vez por período', async () => {
    const b = banco(ha(130)), e = evolution()
    expect(await rodar(b, e)).toEqual({ situacao: 'reconectado', silencio: true })
    const outra = evolution()
    expect(await rodar(b, outra, TARDE + 600000)).toEqual({ situacao: 'ok', silencio: false })
    expect(outra.mexeu()).toBe(false)
  })
  it('de madrugada o silêncio é normal', () => {
    expect(silencioMaximo(TARDE)).toBe(120 * 60000)
    expect(silencioMaximo(Date.parse('2026-12-25T06:00:00Z'))).toBe(360 * 60000)
  })
  it('não voltou: avisa, e a chave repetida não gera outro aviso no mesmo período', async () => {
    const b = banco(ha(60)), morta = { viva: false, estado: 'close' }
    expect((await rodar(b, evolution({ viva: false, depois: morta }))).situacao).toBe('travado')
    await rodar(b, evolution({ viva: false, depois: morta }), TARDE + 60000)
    expect(b.avisos[0].p_titulo).toBe('WhatsApp travado')
    expect(new Set(b.avisos.map((a) => a.p_chave)).size).toBe(1)
  })
  it('número desconectado pede o QR Code; servidor fora do ar tem aviso próprio', async () => {
    const b = banco(ha(60))
    expect((await rodar(b, evolution({ viva: false, estado: 'close', depois: { viva: false, estado: 'connecting' }, qr: 'x'.repeat(200) }))).situacao).toBe('precisa_qr')
    const fora = { ...evolution(), f: (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch }
    expect((await rodar(b, fora)).situacao).toBe('fora_do_ar')
    expect(b.avisos.map((a) => a.p_titulo)).toEqual(['WhatsApp desconectado', 'Servidor do WhatsApp fora do ar'])
  })
  it('falha recente e isolada não vira aviso', async () => {
    const b = banco(ha(10))
    await rodar(b, evolution({ viva: false, depois: { viva: false, estado: 'close' } }))
    expect(b.avisos).toHaveLength(0)
  })
  it('grupo recusado pelo WhatsApp ainda prova que a conexão está viva', async () => {
    const e = evolution({ viva: false, erroGrupo: 'forbidden' })
    expect(await conferirConexao(cfg, [G], { fetcher: e.f, esperar })).toEqual({ situacao: 'ok' })
    expect(e.mexeu()).toBe(false)
  })
  it('conexão viva, mas o site deixou de receber as mensagens: religa a entrega e os grupos', async () => {
    const b = banco(ha(20)), e = evolution()
    const gravados: Record<string, unknown>[] = []
    const f = (async (url: string, op: { method?: string; body?: string } = {}) => {
      const rota = new URL(url).pathname
      if (op.method === 'POST' && /\/(webhook|settings)\/set\//.test(rota)) { gravados.push(JSON.parse(op.body!)); return json({}) }
      if (rota.startsWith('/webhook/find/')) return json({ enabled: false, url: '' })
      if (rota.startsWith('/settings/find/')) return json({ groupsIgnore: true })
      return (e.f as unknown as (u: string, o: object) => Promise<Response>)(url, op)
    }) as unknown as typeof fetch
    const garantirEntrega = (c: never) => garantirWebhookDireto(c, { servico: 's', fetcher: f })
    const r = await vigiarWhatsapp({ token: 'a'.repeat(40), chamar: b.chamar, env, fetcher: f, agora: () => TARDE, esperar, registrar: () => undefined, garantirEntrega } as never)
    expect(r).toEqual({ situacao: 'ok', silencio: false })
    expect(gravados).toMatchObject([{ webhook: { enabled: true, events: ['MESSAGES_UPSERT'] } }, { groupsIgnore: false }])
  })
  it('falha ao conferir a entrega não derruba o vigia', async () => {
    const garantirEntrega = async () => { throw new Error('fora') }
    const r = await vigiarWhatsapp({ token: 'a'.repeat(40), chamar: banco(ha(20)).chamar, env, fetcher: evolution().f, agora: () => TARDE, esperar, registrar: () => undefined, garantirEntrega } as never)
    expect(r.situacao).toBe('ok')
  })
  it('servidor no computador da pessoa não é mexido', async () => {
    const e = evolution({ viva: false })
    expect(await rodar(banco(null, 'https://a-b.trycloudflare.com'), e)).toEqual({ situacao: 'desligado' })
    expect(e.pedidos).toHaveLength(0)
  })
})
