import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const codigo = readFileSync('public/recuperar-acesso.js', 'utf8')
function preparar(dados: Record<string, string> = {}) {
  const eventos: Record<string, (e?: any) => void> = {}
  let timeout: () => void
  const elemento = () => ({ style: {}, setAttribute: vi.fn(), append: vi.fn(), addEventListener: vi.fn() })
  const body = { appendChild: vi.fn() }, splash = { remove: vi.fn() }, reload = vi.fn()
  const navigator = { onLine: true }
  runInNewContext(codigo, {
    window: { addEventListener: (nome: string, fn: any) => { eventos[nome] = fn } },
    document: { getElementById: () => splash, createElement: elemento, body }, navigator,
    location: { reload }, setTimeout: (fn: any) => { timeout = fn },
    sessionStorage: { getItem: (k: string) => dados[k], setItem: (k: string, v: string) => { dados[k] = v } },
  })
  return { eventos, body, splash, reload, navigator, expirar: () => timeout() }
}
describe('recuperação antes de carregar o React', () => {
  it('atualiza uma vez ao perder um arquivo e depois oferece tentativa manual', () => {
    const dados = {}, t = preparar(dados)
    const preventDefault = vi.fn()
    t.eventos['vite:preloadError']({ preventDefault })
    expect(t.reload).toHaveBeenCalledTimes(1)
    expect(preventDefault).toHaveBeenCalled()
    const segunda = preparar(dados)
    segunda.eventos['vite:preloadError']({ preventDefault })
    expect(segunda.reload).not.toHaveBeenCalled()
    expect(segunda.body.appendChild).toHaveBeenCalledTimes(1)
    expect(segunda.splash.remove).toHaveBeenCalled()
  })
  it('pede de novo ao servidor os arquivos do app antes de recarregar', async () => {
    const eventos: Record<string, () => void> = {}, reload = vi.fn(), buscar = vi.fn(async (_u: string, _o?: RequestInit) => ({}))
    const origem = 'https://site.test'
    runInNewContext(codigo, {
      window: { addEventListener: (nome: string, fn: () => void) => { eventos[nome] = fn } }, navigator: { onLine: true },
      document: { querySelector: () => null, querySelectorAll: () => [{ src: origem + '/assets/index-1.js' }, { href: 'https://fonts.test/a.css' }, { href: origem + '/favicon.svg' }] },
      performance: { getEntriesByType: () => [{ name: origem + '/assets/index-1.js' }, { name: origem + '/assets/react-1.js' }] },
      location: { reload, origin: origem, pathname: '/' }, setTimeout: () => 0, fetch: buscar,
      sessionStorage: { getItem: () => null, setItem: vi.fn() },
    })
    eventos['vite:preloadError']()
    expect(reload).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(buscar.mock.calls.map(c => c[0])).toEqual([origem + '/assets/index-1.js', origem + '/assets/react-1.js'])
    expect(buscar.mock.calls.every(c => c[1]?.cache === 'no-cache')).toBe(true)
  })
  it('remove o splash e oferece recuperação quando o bundle nunca inicia', () => {
    const t = preparar()
    t.expirar()
    expect(t.splash.remove).toHaveBeenCalled()
    expect(t.body.appendChild).toHaveBeenCalledTimes(1)
  })
  it('mantém a aplicação aberta quando a inicialização teve sucesso', () => {
    const t = preparar()
    t.eventos['lf:iniciado']()
    t.expirar()
    t.eventos['vite:preloadError']({ preventDefault: vi.fn() })
    expect(t.body.appendChild).not.toHaveBeenCalled()
    expect(t.reload).not.toHaveBeenCalled()
  })
  it('não repete o recarregamento depois de um minuto de rede lenta', () => {
    vi.useFakeTimers()
    try {
      const dados = {}, t = preparar(dados)
      t.eventos['vite:preloadError']({ preventDefault: vi.fn() })
      vi.advanceTimersByTime(120_000)
      const seguinte = preparar(dados)
      seguinte.eventos['vite:preloadError']({ preventDefault: vi.fn() })
      expect(t.reload).toHaveBeenCalledTimes(1)
      expect(seguinte.reload).not.toHaveBeenCalled()
      expect(seguinte.body.appendChild).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })
  it('não recarrega automaticamente sem rede nem por erro de imagem', () => {
    const t = preparar()
    t.eventos.error({ target: { tagName: 'IMG', src: '/imagem.png' } })
    expect(t.body.appendChild).not.toHaveBeenCalled()
    t.navigator.onLine = false
    t.eventos.error({ target: { tagName: 'SCRIPT', src: 'https://site/assets/index-123.js' } })
    expect(t.reload).not.toHaveBeenCalled()
    expect(t.body.appendChild).toHaveBeenCalledTimes(1)
  })
})
