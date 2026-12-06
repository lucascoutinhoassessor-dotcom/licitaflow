import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { devePedirNotificacoes, estadoPush, explicarEnvioAviso, observarPermissao, precisaInstalar, sincronizarPush } from './push'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token-teste' } } }) } } }))

const permissao = (valor: NotificationPermission) => Object.defineProperty(Notification, 'permission', { value: valor, configurable: true })

describe('avisos conforme a permissão atual', () => {
  beforeEach(() => {
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: vi.fn() })
    vi.stubGlobal('window', { PushManager: {}, Notification, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => undefined }, userAgent: 'Android' })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it.each(['licitaflow-prod.vercel.app', 'licitaflow-master.vercel.app', 'licitaforce-app.vercel.app'])('não reativa push no domínio antigo %s', async (hostname) => {
    vi.stubGlobal('location', { hostname })
    permissao('granted')
    expect(await sincronizarPush()).toBe('sem-suporte')
  })

  it('pede para quem nunca permitiu ou revogou a permissão', async () => {
    expect(await estadoPush()).toBe('inativo')
    expect(devePedirNotificacoes('inativo', false)).toBe(true)
    permissao('denied')
    expect(await estadoPush()).toBe('negado')
    expect(devePedirNotificacoes('negado', true)).toBe(true)
  })

  it('não pede novamente quando a permissão já foi concedida, mesmo sem inscrição', async () => {
    permissao('granted')
    expect(await estadoPush()).toBe('inativo')
    expect(devePedirNotificacoes('inativo', true)).toBe(false)
    permissao('default')
    expect(devePedirNotificacoes('inativo', true)).toBe(true)
  })

  it('no Safari não manda instalar de novo quando a instalação já é conhecida', () => {
    vi.stubGlobal('navigator', { userAgent: 'iPhone' })
    expect(precisaInstalar()).toBe(true)
    expect(devePedirNotificacoes('sem-suporte', false)).toBe(true)
    expect(devePedirNotificacoes('sem-suporte', true)).toBe(false)
    vi.stubGlobal('navigator', { userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 })
    expect(precisaInstalar()).toBe(true)
    vi.stubGlobal('navigator', { userAgent: 'iPhone', standalone: true })
    expect(precisaInstalar()).toBe(false)
  })

  it('recupera a inscrição permitida sem pedir permissão nem mostrar confirmação', async () => {
    permissao('granted')
    const sub = { toJSON: () => ({ endpoint: 'https://push.test/1' }) }
    const reg = {
      scope: 'https://licitaforce.com.br/cliente/', active: {},
      pushManager: { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn().mockResolvedValue(sub) },
      showNotification: vi.fn(),
    }
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => reg, getRegistrations: async () => [reg], ready: Promise.resolve(reg) } })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ chave: 'AQID' }) })
    vi.stubGlobal('fetch', fetchMock)
    expect(await sincronizarPush()).toBe('ativo')
    expect(Notification.requestPermission).not.toHaveBeenCalled()
    expect(reg.showNotification).not.toHaveBeenCalled()
    expect(reg.pushManager.subscribe).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/push', expect.objectContaining({ method: 'POST' }))
  })

  it('inscrição ativa feita com a chave antiga do servidor é refeita, não regravada igual', async () => {
    permissao('granted')
    const antiga = { options: { applicationServerKey: new Uint8Array([9, 9, 9]).buffer }, unsubscribe: vi.fn().mockResolvedValue(true), toJSON: () => ({ endpoint: 'https://push.test/velha' }) }
    const nova = { options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer }, toJSON: () => ({ endpoint: 'https://push.test/nova' }) }
    const reg = {
      scope: 'https://licitaforce.com.br/cliente/', active: {},
      pushManager: { getSubscription: vi.fn().mockResolvedValue(antiga), subscribe: vi.fn().mockResolvedValue(nova) },
      showNotification: vi.fn(),
    }
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => reg, getRegistrations: async () => [reg] } })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ chave: 'AQID' }) })
    vi.stubGlobal('fetch', fetchMock)
    expect(await sincronizarPush()).toBe('ativo')
    expect(antiga.unsubscribe).toHaveBeenCalledOnce()
    expect(reg.pushManager.subscribe).toHaveBeenCalledOnce()
    expect(reg.showNotification).not.toHaveBeenCalled()
    const inscritas = fetchMock.mock.calls.map((c) => (c[1] as RequestInit | undefined)?.body).filter(Boolean).map((b) => JSON.parse(String(b))).filter((b) => b.acao === 'inscrever')
    expect(inscritas.map((b) => b.inscricao.endpoint)).toEqual(['https://push.test/nova'])
  })

  it('falha de rede não transforma permissão concedida em novo pedido', async () => {
    permissao('granted')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const estado = await sincronizarPush()
    expect(devePedirNotificacoes(estado, false)).toBe(false)
    expect(Notification.requestPermission).not.toHaveBeenCalled()
  })

  it('revogar permissão impede a sincronização de uma inscrição antiga', async () => {
    permissao('denied')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await sincronizarPush()).toBe('negado')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('remove os observadores mesmo quando a consulta de permissão termina depois', async () => {
    let resolver!: (s: PermissionStatus) => void
    const janela = new EventTarget()
    vi.stubGlobal('window', janela)
    vi.stubGlobal('document', new EventTarget())
    vi.stubGlobal('navigator', { permissions: { query: () => new Promise<PermissionStatus>(r => { resolver = r }) } })
    const mudou = vi.fn()
    const parar = observarPermissao(mudou)
    janela.dispatchEvent(new Event('focus'))
    expect(mudou).toHaveBeenCalledOnce()
    parar()
    const status = new EventTarget() as PermissionStatus
    resolver(status)
    await Promise.resolve()
    status.dispatchEvent(new Event('change'))
    janela.dispatchEvent(new Event('focus'))
    expect(mudou).toHaveBeenCalledOnce()
  })

  it('inscrição antiga na raiz passa para o escopo do app instalado, sem push repetido', async () => {
    permissao('granted')
    const antiga = { endpoint: 'https://push.test/raiz', unsubscribe: vi.fn().mockResolvedValue(true) }
    const raiz = { scope: 'https://licitaforce.com.br/', pushManager: { getSubscription: vi.fn().mockResolvedValue(antiga) } }
    const nova = { toJSON: () => ({ endpoint: 'https://push.test/app' }) }
    const app = { scope: 'https://licitaforce.com.br/cliente/', active: {}, pushManager: { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn().mockResolvedValue(nova) }, showNotification: vi.fn() }
    let registrado = false
    const register = vi.fn(async (_u: string, o: { scope: string }) => { expect(o.scope).toBe('/cliente/'); registrado = true; return app })
    // Antes de registrar, a página só acha o registro da raiz.
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => (registrado ? app : raiz), getRegistrations: async () => (registrado ? [raiz, app] : [raiz]), register } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ chave: 'AQID' }) }))
    expect(await sincronizarPush()).toBe('ativo')
    expect(register).toHaveBeenCalledOnce()
    expect(app.pushManager.subscribe).toHaveBeenCalledOnce()
    expect(antiga.unsubscribe).toHaveBeenCalledOnce()
    const corpos = vi.mocked(fetch).mock.calls.map((c) => (c[1] as RequestInit | undefined)?.body).filter(Boolean).map((b) => JSON.parse(String(b)))
    expect(corpos).toEqual(expect.arrayContaining([expect.objectContaining({ acao: 'inscrever' }), { acao: 'cancelar', endpoint: 'https://push.test/raiz' }]))
  })

  it('explica ao master por que ninguém recebeu o push do aviso', () => {
    const r = explicarEnvioAviso({ enviados: 0, falhas: 0, pessoas: 3, comAparelho: 0, voce: 'sem-aparelho' })
    expect(r.tipo).toBe('atencao')
    expect(r.titulo).toContain('0 pessoas de 3')
    expect(r.detalhe).toContain('Sua conta')
    expect(explicarEnvioAviso({ enviados: 2, falhas: 0, pessoas: 2, comAparelho: 2, voce: 'com-aparelho' }).tipo).toBe('sucesso')
    expect(explicarEnvioAviso({ enviados: 0, falhas: 0, motivo: 'já enviado' }).titulo).toContain('já enviado')
  })
})
