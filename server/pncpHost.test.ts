import { afterEach, describe, expect, it, vi } from 'vitest'
import { comHostAlternativoPncp, esquecerHostPncp } from './pncpHost.js'

describe('endereço alternativo do PNCP', () => {
  afterEach(() => esquecerHostPncp())

  it('usa www.pncp.gov.br por padrão, mesmo quando o link veio sem www', async () => {
    const f = vi.fn(async (url: string) => {
      if (new URL(url).hostname === 'pncp.gov.br') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } })
      return Response.json({ ok: url })
    })
    const pncp = comHostAlternativoPncp(f)
    const r = await pncp('https://pncp.gov.br/api/search/?q=1')
    expect(await r.json()).toEqual({ ok: 'https://www.pncp.gov.br/api/search/?q=1' })
    await pncp('https://pncp.gov.br/api/pncp/v1/orgaos/1/compras/2026/1/arquivos')
    expect(f.mock.calls.map(([u]) => new URL(u).hostname)).toEqual(['www.pncp.gov.br', 'www.pncp.gov.br'])
  })

  it('tenta pncp.gov.br quando www falha, prefere-o por 10 minutos e depois volta ao padrão', async () => {
    let agora = 0
    const f = vi.fn(async (url: string) => {
      if (new URL(url).hostname === 'www.pncp.gov.br' && agora < 1000) throw new TypeError('fetch failed')
      return Response.json({ ok: url })
    })
    const pncp = comHostAlternativoPncp(f, { agora: () => agora })
    expect(await (await pncp('https://www.pncp.gov.br/x')).json()).toEqual({ ok: 'https://pncp.gov.br/x' })
    await pncp('https://www.pncp.gov.br/y')
    agora = 11 * 60_000
    await pncp('https://pncp.gov.br/z')
    expect(f.mock.calls.map(([u]) => new URL(u).hostname)).toEqual(['www.pncp.gov.br', 'pncp.gov.br', 'pncp.gov.br', 'www.pncp.gov.br'])
  })

  it('não mexe em respostas HTTP nem em outros endereços, e devolve o erro original se os dois falham', async () => {
    const f = vi.fn(async (url: string) => { if (url.includes('supabase')) throw new Error('rede'); return new Response(null, { status: 404 }) })
    const pncp = comHostAlternativoPncp(f)
    expect((await pncp('https://pncp.gov.br/x')).status).toBe(404)
    await expect(pncp('https://exemplo.supabase.co/rest')).rejects.toThrow('rede')
    expect(f).toHaveBeenCalledTimes(2)
    const falha = comHostAlternativoPncp(async () => { throw new Error('primeiro') })
    await expect(falha('https://pncp.gov.br/x')).rejects.toThrow('primeiro')
  })

  it('não repete quando a própria chamada foi cancelada', async () => {
    const c = new AbortController(); c.abort()
    const f = vi.fn(async () => { throw new Error('cancelada') })
    await expect(comHostAlternativoPncp(f)('https://pncp.gov.br/x', { signal: c.signal })).rejects.toThrow('cancelada')
    expect(f).toHaveBeenCalledTimes(1)
  })
})
