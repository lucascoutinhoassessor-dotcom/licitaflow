import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const coletor = readFileSync(new URL('./coletor.js', import.meta.url), 'utf8')
const coletorPagina = readFileSync(new URL('./coletor-pagina.js', import.meta.url), 'utf8')
const BASE = 'https://cnetmobile.estaleiro.serpro.gov.br'
const ID = '99019205900062024'

function montarColetor(documento: Record<string, unknown> = {}) {
  const enviar = vi.fn()
  let daPagina: (e: unknown) => void = () => {}
  let doWorker: (m: unknown, r: unknown, responder: (x: unknown) => void) => void = () => {}
  const window = { addEventListener: (_: string, ouvir: typeof daPagina) => { daPagina = ouvir } }
  runInNewContext(coletor, {
    window, document: { querySelector: () => null, body: {}, ...documento },
    chrome: { runtime: { sendMessage: enviar, onMessage: { addListener: (ouvir: typeof doWorker) => { doWorker = ouvir } } } },
  })
  return {
    enviar,
    daPagina: (data: unknown) => daPagina({ source: window, data }),
    acao: (acaoChat: string) => { let r: unknown; doWorker({ acaoChat }, {}, (x) => { r = x }); return r },
  }
}

describe('coletor do chat público', () => {
  it('reduz as mensagens do portal aos campos que o LicitaForce usa', () => {
    const { enviar, daPagina } = montarColetor()
    daPagina({ __licitaforce: 'chat', url: `${BASE}/comprasnet-mensagem/api/v2/chat/${ID}`, corpo: [
      { dataHora: '2024-06-18T15:19:56', remetente: { nome: 'Pregoeiro' }, mensagem: 'O item 6 está na etapa de habilitação.', numeroItem: 6, extra: 'x' },
      { dataHora: '2024-06-18T15:20:00', remetente: 'Sistema', mensagem: '' },
    ] })
    expect(enviar).toHaveBeenCalledWith({ tipo: 'chat', idCompra: ID, item: null, mensagens: [
      { texto: 'O item 6 está na etapa de habilitação.', data: '2024-06-18T15:19:56', autor: 'Pregoeiro', item: '6' },
    ] })
  })

  it('aceita o formato paginado e o chat por item, e recusa outros endereços', () => {
    const { enviar, daPagina } = montarColetor()
    daPagina({ __licitaforce: 'chat', url: `${BASE}/comprasnet-mensagem/api/v2/chat/${ID}/itens/3`, corpo: { pagination: {}, lista: [{ texto: 'Bom dia', data: 1 }] } })
    expect(enviar.mock.calls[0][0]).toMatchObject({ item: '3', mensagens: [{ texto: 'Bom dia', data: 1, autor: null, item: null }] })
    daPagina({ __licitaforce: 'chat', url: `${BASE}/comprasnet-mensagem/api/v1/governo/mensagem`, corpo: [{ texto: 'x' }] })
    expect(enviar).toHaveBeenCalledTimes(1)
  })

  it('abre a carta e só passa a página do quadro de mensagens enquanto houver próxima', () => {
    const carta = { click: vi.fn() }
    const proxima = { click: vi.fn(), disabled: false, classList: { contains: () => false }, getAttribute: () => null }
    const quadro = { parentElement: null as unknown, querySelector: (s: string) => (s === 'button.p-paginator-next' ? proxima : null) }
    const mensagem = { parentElement: quadro, querySelector: () => null }
    const { acao } = montarColetor({ querySelector: (s: string) => (s === 'app-botao-mensagens-da-compra button' ? carta : s === '.cp-mensagens-compra' ? mensagem : null) })
    expect(acao('abrir')).toEqual({ ok: true })
    expect(carta.click).toHaveBeenCalled()
    expect(acao('proxima')).toEqual({ ok: true })
    proxima.disabled = true
    expect(acao('proxima')).toEqual({ ok: false })
    expect(proxima.click).toHaveBeenCalledTimes(1)
  })
})

describe('coletor dentro da página', () => {
  it('repassa o chat sem o token da verificação', async () => {
    const postar = vi.fn()
    const resposta = { url: `${BASE}/comprasnet-mensagem/api/v2/chat/${ID}?captcha=SEGREDO&legadoAsp=false`, clone: () => ({ json: async () => [{ mensagem: 'Oi' }] }) }
    const window: Record<string, unknown> = { postMessage: postar, fetch: async () => resposta }
    function XMLHttpRequest() { /* não usado */ }
    XMLHttpRequest.prototype.open = () => {}
    runInNewContext(coletorPagina, { window, location: { origin: BASE }, XMLHttpRequest })
    await (window.fetch as () => Promise<unknown>)()
    await new Promise((r) => setTimeout(r, 0))
    expect(postar).toHaveBeenCalledWith({ __licitaforce: 'chat', url: `${BASE}/comprasnet-mensagem/api/v2/chat/${ID}`, corpo: [{ mensagem: 'Oi' }] }, BASE)
    expect(JSON.stringify(postar.mock.calls)).not.toContain('SEGREDO')
  })
})
