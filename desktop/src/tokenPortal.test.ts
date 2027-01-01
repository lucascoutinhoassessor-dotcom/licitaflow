import { describe, expect, it } from 'vitest'
import vm from 'node:vm'
import tokenPortal from './tokenPortal.cjs'
import vigiaChat from './vigiaChat.cjs'

const ORIGEM = 'https://cnetmobile.estaleiro.serpro.gov.br'
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (expSeg: number, tipo = 'F') => `h.${b64({ exp: expSeg, tipo })}.s`
const agoraSeg = () => Math.floor(Date.now() / 1000)

type Resposta = { status: number; corpo?: string }
/** Página do portal de mentira: sessionStorage, fetch programável e registro das chamadas. */
function pagina(storage: Record<string, string>, responder: (url: string, init: { method?: string; headers?: Record<string, string> }) => Resposta | Promise<Resposta>) {
  const chamadas: { url: string; metodo: string; auth: string }[] = []
  const ss = {
    getItem: (k: string) => (k in storage ? storage[k] : null),
    setItem: (k: string, v: string) => { storage[k] = v },
  }
  const fetch = async (url: string, init: { method?: string; headers?: Record<string, string> } = {}) => {
    chamadas.push({ url, metodo: init.method ?? 'GET', auth: init.headers?.Authorization ?? '' })
    const r = await responder(url, init)
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.corpo ?? '', json: async () => JSON.parse(r.corpo ?? 'null') }
  }
  const janela: Record<string, unknown> = {}
  const ctx = vm.createContext({ sessionStorage: ss, fetch, atob: (s: string) => Buffer.from(s, 'base64').toString('binary'), location: new URL(ORIGEM + '/comprasnet-web/seguro/fornecedor/compras'), window: janela, setTimeout, Date, JSON, String, Promise })
  return { chamadas, rodar: (codigo: string) => vm.runInContext(codigo, ctx) as Promise<unknown[]>, storage }
}

const URL_CHAT = ORIGEM + '/comprasnet-mensagem/v2/chat/12345678901234567'
const RETOKEN = ORIGEM + '/comprasnet-usuario/api/v2/sessao/fornecedor/retoken'

describe('leitura com a sessão do portal', () => {
  it('token vencido no meio do caminho: renova pelo endpoint do portal e repete a leitura', async () => {
    const velho = jwt(agoraSeg() + 3600), novo = jwt(agoraSeg() + 3601)
    const p = pagina({ accessToken: velho, refreshToken: jwt(agoraSeg() + 7200) }, (url, init) => {
      if (url === RETOKEN) return { status: 200, corpo: JSON.stringify({ accessToken: novo, refreshToken: 'rt2' }) }
      return init.headers?.Authorization === 'Bearer ' + novo ? { status: 200, corpo: '[]' } : { status: 401 }
    })
    const r = await p.rodar(vigiaChat.codigoLerChat([URL_CHAT])) as { ok: boolean; status: number }[]
    expect(r).toEqual([expect.objectContaining({ ok: true, status: 200, corpo: '[]' })])
    expect(p.chamadas.map((c) => c.metodo + ' ' + c.url)).toEqual(['GET ' + URL_CHAT, 'PUT ' + RETOKEN, 'GET ' + URL_CHAT])
    expect(p.storage.accessToken).toBe(novo)
    expect(p.storage.refreshToken).toBe('rt2')
    expect(vigiaChat.sessaoRecusada(r)).toBe(false)
  })

  it('para no primeiro 429, sem pedir os endereços seguintes', async () => {
    const p = pagina({ accessToken: jwt(agoraSeg() + 3600), refreshToken: jwt(agoraSeg() + 7200) }, () => ({ status: 429 }))
    const r = await p.rodar(vigiaChat.codigoLerChat([URL_CHAT, URL_CHAT + '/itens/1']))
    expect(r).toEqual([expect.objectContaining({ ok: false, status: 429 })])
    expect(p.chamadas).toHaveLength(1)
  })

  it('renova antes de vencer, sem esperar o 401', async () => {
    const novo = jwt(agoraSeg() + 900)
    const p = pagina({ accessToken: jwt(agoraSeg() + 60), refreshToken: jwt(agoraSeg() + 7200) }, (url) =>
      url === RETOKEN ? { status: 200, corpo: JSON.stringify({ accessToken: novo, refreshToken: 'rt2' }) } : { status: 200, corpo: '[]' })
    await p.rodar(vigiaChat.codigoLerChat([URL_CHAT]))
    expect(p.chamadas[0].url).toBe(RETOKEN)
    expect(p.chamadas[1].auth).toBe('Bearer ' + novo)
  })

  it('renovação recusada pelo portal: continua 401 (login realmente encerrado)', async () => {
    const p = pagina({ accessToken: jwt(agoraSeg() + 3600), refreshToken: jwt(agoraSeg() + 7200) }, () => ({ status: 401 }))
    const r = await p.rodar(vigiaChat.codigoLerChat([URL_CHAT]))
    expect(r).toEqual([expect.objectContaining({ status: 401, renovacao: 'recusada' })])
    expect(vigiaChat.sessaoRecusada(r)).toBe(true)
  })

  it('renovação sem rede: não é logout (status 0) e a sessão fica', async () => {
    const p = pagina({ accessToken: jwt(agoraSeg() + 3600), refreshToken: jwt(agoraSeg() + 7200) }, (url) => {
      if (url === RETOKEN) throw new Error('Failed to fetch')
      return { status: 401 }
    })
    const r = await p.rodar(vigiaChat.codigoLerChat([URL_CHAT]))
    expect(r).toEqual([expect.objectContaining({ status: 0, renovacao: 'rede' })])
    expect(vigiaChat.sessaoRecusada(r)).toBe(false)
  })

  it('várias leituras ao mesmo tempo fazem uma renovação só', async () => {
    const novo = jwt(agoraSeg() + 900)
    let renovacoes = 0
    const p = pagina({ accessToken: jwt(agoraSeg() + 30), refreshToken: jwt(agoraSeg() + 7200) }, async (url) => {
      if (url === RETOKEN) { renovacoes++; await new Promise((r) => setTimeout(r, 20)); return { status: 200, corpo: JSON.stringify({ accessToken: novo, refreshToken: 'rt2' }) } }
      return { status: 200, corpo: '[]' }
    })
    await Promise.all([p.rodar(vigiaChat.codigoLerChat([URL_CHAT])), p.rodar(vigiaChat.codigoLerChat([URL_CHAT]))])
    expect(renovacoes).toBe(1)
  })

  it('sem token na página: sessão ausente, sem nenhuma chamada', async () => {
    const p = pagina({}, () => ({ status: 200 }))
    const r = await p.rodar(vigiaChat.codigoLerChat([URL_CHAT]))
    expect(r).toEqual([{ url: null, ok: false, status: 0, sessao: false }])
    expect(p.chamadas).toHaveLength(0)
  })
})

describe('manutenção da sessão a cada ciclo', () => {
  it('em dia: nada de rede', async () => {
    const p = pagina({ accessToken: jwt(agoraSeg() + 1800), refreshToken: jwt(agoraSeg() + 7200) }, () => ({ status: 500 }))
    const [r] = await p.rodar(tokenPortal.codigoManterSessao()) as { sessao: boolean; renovou: boolean }[]
    expect(r).toMatchObject({ sessao: true, renovou: false, motivo: 'em_dia' })
    expect(p.chamadas).toHaveLength(0)
  })

  it('perto de vencer: renova e devolve só os vencimentos, nunca o token', async () => {
    const novo = jwt(agoraSeg() + 900)
    const p = pagina({ accessToken: jwt(agoraSeg() + 90), refreshToken: jwt(agoraSeg() + 7200) }, () => ({ status: 200, corpo: JSON.stringify({ accessToken: novo, refreshToken: jwt(agoraSeg() + 9000) }) }))
    const [r] = await p.rodar(tokenPortal.codigoManterSessao()) as Record<string, unknown>[]
    expect(r).toMatchObject({ sessao: true, renovou: true })
    expect(JSON.stringify(r)).not.toContain(novo)
  })

  it('vencido e renovação recusada: sessão encerrada de verdade', async () => {
    const p = pagina({ accessToken: jwt(agoraSeg() - 10), refreshToken: jwt(agoraSeg() + 7200) }, () => ({ status: 401 }))
    const r = await p.rodar(tokenPortal.codigoManterSessao())
    expect(r).toEqual([expect.objectContaining({ sessao: false, status: 401, motivo: 'recusada' })])
    expect(vigiaChat.sessaoRecusada(r)).toBe(true)
  })

  it('refreshToken já vencido: não chama o portal à toa', async () => {
    const p = pagina({ accessToken: jwt(agoraSeg() - 10), refreshToken: jwt(agoraSeg() - 5) }, () => ({ status: 200 }))
    const r = await p.rodar(tokenPortal.codigoManterSessao())
    expect(r).toEqual([expect.objectContaining({ sessao: false, motivo: 'refresh_vencido' })])
    expect(p.chamadas).toHaveLength(0)
  })
})
