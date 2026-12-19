import { afterEach, describe, expect, it, vi } from 'vitest'
import { comHostAlternativoPncp, esquecerHostPncp } from './pncpHost.js'

describe('endereço alternativo do PNCP', () => {
  afterEach(() => esquecerHostPncp())

  it('tenta www.pncp.gov.br quando pncp.gov.br falha no certificado e passa a preferi-lo', async () => {
    const f = vi.fn(async (url: string) => {
      if (new URL(url).hostname === 'pncp.gov.br') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } })
      return Response.json({ ok: url })
    })
    const pncp = comHostAlternativoPncp(f)
    const r = await pncp('https://pncp.gov.br/api/search/?q=1')
    expect(await r.json()).toEqual({ ok: 'https://www.pncp.gov.br/api/search/?q=1' })
    await pncp('https://pncp.gov.br/api/pncp/v1/orgaos/1/compras/2026/1/arquivos')
    expect(f.mock.calls.map(([u]) => new URL(u).hostname)).toEqual(['pncp.gov.br', 'www.pncp.gov.br', 'www.pncp.gov.br'])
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
