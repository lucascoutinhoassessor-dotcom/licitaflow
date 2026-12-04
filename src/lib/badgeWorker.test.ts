import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

function preparar(hostname = 'licitaforce.com.br', dados = new Map<string, string>()) {
  const eventos: Record<string, (e: any) => void> = {}
  const close = vi.fn(), unsubscribe = vi.fn().mockResolvedValue(true)
  const nav = { setAppBadge: vi.fn().mockResolvedValue(undefined), clearAppBadge: vi.fn().mockResolvedValue(undefined) }
  const reg = {
    showNotification: vi.fn().mockResolvedValue(undefined),
    getNotifications: vi.fn().mockResolvedValue([{ close }]),
    pushManager: { getSubscription: vi.fn().mockResolvedValue({ endpoint: 'https://push/antigo', unsubscribe }) },
  }
  const cache = {
    match: async (k: string) => dados.has(k) ? new Response(dados.get(k)) : undefined,
    put: async (k: string, r: Response) => { dados.set(k, await r.text()) },
  }
  const fetch = vi.fn().mockResolvedValue(new Response('{}'))
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self: { location: { origin: `https://${hostname}`, hostname }, navigator: nav, registration: reg,
      clients: { matchAll: async () => [], claim: async () => undefined }, addEventListener: (nome: string, fn: any) => { eventos[nome] = fn } },
    caches: { open: async () => cache, keys: async () => [] }, fetch, URL, Response,
  })
  async function enviar(tipo: string, data: object) {
    let tarefa: Promise<unknown> | undefined
    eventos[tipo]({ data: tipo === 'push' ? { json: () => data } : data, waitUntil: (p: Promise<unknown>) => { tarefa = p } })
    await tarefa
  }
  return { nav, reg, close, unsubscribe, dados, fetch, enviar,
    contar: (n: number) => enviar('message', { tipo: 'sincronizar-badge', naoLidas: n }),
    push: (tag: string) => enviar('push', { titulo: 'Novo aviso', tag }) }
}

describe('contagem do ícone e inscrições antigas', () => {
  it('usa o total do sino, soma push fechado e não duplica reentregas', async () => {
    const t = preparar()
    await t.contar(4)
    await t.push('a')
    expect(t.nav.setAppBadge).toHaveBeenLastCalledWith(5)
    await t.push('a')
    expect(t.nav.setAppBadge).toHaveBeenLastCalledWith(5)
    await t.contar(2)
    expect(t.nav.setAppBadge).toHaveBeenLastCalledWith(2)
    await t.contar(0)
    expect(t.nav.clearAppBadge).toHaveBeenCalled()
    expect(t.close).toHaveBeenCalled()
  })
  it('retoma a contagem depois que o worker é encerrado e ignora testes', async () => {
    const t = preparar()
    await t.contar(3)
    const novo = preparar('licitaforce.com.br', t.dados)
    await novo.push('b')
    expect(novo.nav.setAppBadge).toHaveBeenLastCalledWith(4)
    await novo.push('licitaforce-teste-123')
    expect(novo.nav.setAppBadge).toHaveBeenCalledTimes(1)
  })
  it('serializa uma leitura que chega durante a entrega do push', async () => {
    const t = preparar()
    await t.contar(3)
    await Promise.all([t.push('a'), t.contar(0)])
    expect(t.nav.clearAppBadge).toHaveBeenCalledTimes(1)
    expect(t.nav.setAppBadge).toHaveBeenLastCalledWith(4)
  })
  it.each(['licitaflow-prod.vercel.app', 'licitaforce-app.vercel.app'])('cancela %s antes de exibir outro aviso', async (host) => {
    const t = preparar(host)
    await t.push('antigo')
    expect(t.reg.showNotification).not.toHaveBeenCalled()
    expect(t.unsubscribe).toHaveBeenCalled()
    expect(t.fetch).toHaveBeenCalledWith('/api/push', expect.objectContaining({ method: 'POST' }))
    expect(t.close).toHaveBeenCalled()
  })
  it('limpa a bandeja mesmo se o sistema recusar o badge', async () => {
    const t = preparar()
    t.nav.clearAppBadge.mockRejectedValueOnce(new Error('sem permissão'))
    await t.contar(0)
    expect(t.close).toHaveBeenCalled()
  })
  it('a atualização do worker antigo já cancela o push e limpa os avisos existentes', async () => {
    const t = preparar('licitaflow-prod.vercel.app')
    await t.enviar('activate', {})
    expect(t.unsubscribe).toHaveBeenCalled()
    expect(t.close).toHaveBeenCalled()
    expect(t.nav.clearAppBadge).toHaveBeenCalled()
  })
})
