import { describe, expect, it } from 'vitest'
import handler, { APPS } from './baixarApp.js'

function resposta() {
  const r = { cabecalhos: {}, codigo: 0, corpo: null }
  r.setHeader = (k, v) => { r.cabecalhos[k] = v }
  r.status = (c) => { r.codigo = c; return r }
  r.send = (b) => { r.corpo = b; return r }
  r.json = (b) => { r.corpo = b; return r }
  return r
}
const apk = () => { const b = new Uint8Array(4096); b[0] = 0x50; b[1] = 0x4b; return b }

describe('download do app pelo domínio', () => {
  it('entrega o APK com o nome do LicitaForce', async () => {
    let pedido
    const res = resposta()
    await handler({ method: 'GET' }, res, async (url) => { pedido = url; return { ok: true, arrayBuffer: async () => apk().buffer } })
    expect(pedido).toBe(APPS.licitaforce.origem)
    expect(res.codigo).toBe(200)
    expect(res.cabecalhos['Content-Type']).toBe('application/vnd.android.package-archive')
    expect(res.cabecalhos['Content-Disposition']).toBe('attachment; filename="LicitaForce.apk"')
    expect(res.corpo.length).toBe(4096)
  })

  it('o Sentinela é outro arquivo', async () => {
    let pedido
    const res = resposta()
    await handler({ method: 'GET', query: { app: 'sentinela' } }, res, async (url) => { pedido = url; return { ok: true, arrayBuffer: async () => apk().buffer } })
    expect(pedido).toBe(APPS.sentinela.origem)
    expect(res.cabecalhos['Content-Disposition']).toBe('attachment; filename="LicitaForce-Sentinela.apk"')
  })

  it('não repassa nada que não seja um APK', async () => {
    const res = resposta()
    await handler({ method: 'GET' }, res, async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode('<html>' + 'x'.repeat(2000)).buffer }))
    expect(res.codigo).toBe(502)
  })

  it('falha da origem vira 502 sem cache', async () => {
    const res = resposta()
    await handler({ method: 'GET' }, res, async () => ({ ok: false, status: 404 }))
    expect(res.codigo).toBe(502)
    expect(res.cabecalhos['Cache-Control']).toBe('no-store')
  })

  it('só GET e HEAD', async () => {
    const res = resposta()
    await handler({ method: 'POST' }, res)
    expect(res.codigo).toBe(405)
  })
})
