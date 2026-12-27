import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)

const CHAVE = 'MUNICIPIO-DE-EXEMPLO-50PR2026'
type Ouvinte = (...a: unknown[]) => unknown
function emissor() {
  const o: Record<string, Ouvinte[]> = {}
  return { on: (n: string, f: Ouvinte) => { (o[n] ??= []).push(f) }, emitir: async (n: string, ...a: unknown[]) => { for (const f of o[n] ?? []) await f(...a) } }
}

it('BLL no programa: acompanha a sala, aprende o lance manual, lança na mesma janela e para no login', async () => {
  const janelas: any[] = []
  const wcs = new Map<number, any>()
  class Janela {
    webContents: any
    ev = emissor()
    constructor() {
      const id = janelas.length + 1, ev = emissor(), dbg = emissor()
      this.webContents = {
        id, url: '', ev, on: ev.on, getURL() { return this.url }, isDestroyed: () => false, isLoading: () => false, setUserAgent: () => {}, getUserAgent: () => 'x', setWindowOpenHandler: () => {},
        executeJavaScript: vi.fn(async () => ({ ok: true, status: 200, corpo: '{"sucesso":true}' })),
        debugger: { ...dbg, attach: () => {}, detach: () => {}, sendCommand: async (_c: string, p: any) => (p?.requestId ? { body: this.webContents.corpos[p.requestId] } : {}) }, corpos: {} as Record<string, string>,
      }
      wcs.set(id, this.webContents); janelas.push(this)
    }
    on = this.ev.on
    isDestroyed() { return false }
    show() {} hide() {} focus() {}
    getChildWindows() { return [] }
    async loadURL(u: string) { this.webContents.url = u }
  }
  const app = { requestSingleInstanceLock: () => true, getVersion: () => '0', setAppUserModelId: () => {}, on: () => {}, getPath: () => '/nao-existe', whenReady: () => new Promise(() => {}) }
  const eventos: any[] = []
  let sessao: { id: string; situacao: string } | undefined
  const nuvem = {
    org: { id: 'o' }, empresas: [], sessoes: [], pendentes: () => 0, checarPortal: () => {}, estadoPortal: () => 'liberado', registrarConta: vi.fn(),
    garantirSessao: vi.fn(async () => (sessao = { id: 's', situacao: 'acompanhando' })), sessaoPorChave: () => sessao, enfileirar: (_s: string, e: any[]) => eventos.push(...e), saudeRegistros: () => ({}),
  }
  const ligado = { ligado: false }
  const estrategias = { de: () => ligado, ocultarPortal: true, simulacao: false }
  const mocks: Record<string, unknown> = {
    electron: { app, BrowserWindow: Janela, Notification: { isSupported: () => false }, webContents: { fromId: (id: number) => wcs.get(id) } },
    './config.cjs': { descoberta: false }, './reinicio.cjs': { criarReinicio: () => ({ estado: {} }) }, './nuvem.cjs': {}, './sino.cjs': {}, './som.cjs': {},
  }
  const fonte = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')
  const r = runInNewContext(fonte + `
    nuvem = n; estrategias = e;
    ({ abrir: () => abrirPortal('bll'), reg: () => portais.get('bll'), janelaDoLance, conector: CONECTORES.bll, disputaUi })`, {
    require: (m: string) => mocks[m] ?? require(m), process: { env: {}, on: () => {} }, __dirname: '/t', n: nuvem, e: estrategias, URL, URLSearchParams, setTimeout, clearTimeout, console, Buffer,
  })
  r.abrir()
  const wc = janelas[0].webContents
  const cdp = (m: string, p: unknown) => wc.debugger.emitir('message', null, m, p)
  async function chamada(id: string, url: string, corpo: string, req = {}) {
    wc.corpos[id] = corpo
    await cdp('Network.requestWillBeSent', { requestId: id, type: 'XHR', request: { url, method: 'GET', headers: { Authorization: 'x' }, ...req } })
    await cdp('Network.responseReceived', { requestId: id, type: 'XHR', response: { url, status: 200 } })
    await cdp('Network.loadingFinished', { requestId: id, encodedDataLength: 1 })
  }
  const itens = (melhor: number, meu: number) => JSON.stringify({ modal: '', html: `<table><tr><th>Lote</th><th>Situação</th><th>Melhor lance</th><th>Meu lance</th></tr><tr><td>1</td><td>DISPUTA</td><td>R$ ${melhor.toFixed(2).replace('.', ',')}</td><td>${meu.toFixed(2).replace('.', ',')}</td></tr></table>` })
  wc.url = 'https://bllcompras.com/Room/Index?param1=%5Bgkz%5DAbC1'
  await wc.ev.emitir('did-navigate', null, wc.url)
  await wc.ev.emitir('page-title-updated', null, 'MUNICIPIO DE EXEMPLO 50PR2026 - BLLCOMPRAS')
  await chamada('1', 'https://bllcompras.com/Room/Itens', itens(12, 13))
  expect(r.reg().logado).toBe(true)
  expect(nuvem.garantirSessao).toHaveBeenCalledWith('bll', CHAVE, expect.any(String))
  await new Promise((r) => setTimeout(r, 0))
  expect(eventos.map((e) => e.tipo)).toContain('lance')
  expect(r.disputaUi()[0]).toMatchObject({ portal: 'bll', chave: CHAVE, podeLances: true })
  expect(r.reg().oculto).toBe(false) // o primeiro lance é dado nesta janela

  await chamada('2', 'https://bllcompras.com/Room/SendBid?param1=%5Bgkz%5DzZ&param2=11%2C50', '{"modal":"info","html":"ok"}', { method: 'POST' })
  expect(r.conector.faltaParaLance(r.reg().ctx, CHAVE, '1')).toMatch(/primeiro lance/)
  await chamada('3', 'https://bllcompras.com/Room/Itens', itens(11.5, 11.5))
  expect(r.conector.faltaParaLance(r.reg().ctx, CHAVE, '1')).toBeNull()
  expect(nuvem.registrarConta).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'lance_aprendido', portal: 'bll', item: '1' }))
  expect(r.janelaDoLance('bll', r.reg(), CHAVE, '1')).toBe(wc)

  // O portal voltou ao login: o que foi aprendido naquela sessão não vale mais.
  await wc.ev.emitir('did-navigate', null, 'https://bllcompras.com/Home/Login')
  expect(r.reg().logado).toBe(false)
  expect(r.conector.faltaParaLance(r.reg().ctx, CHAVE, '1')).not.toBeNull()
})
