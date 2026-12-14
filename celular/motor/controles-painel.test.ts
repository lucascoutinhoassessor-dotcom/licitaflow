import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const fonte = readFileSync(new URL('./painel.js', import.meta.url), 'utf8')
const extrair = (inicio: string, fim: string) => fonte.slice(fonte.indexOf(inicio), fonte.indexOf(fim, fonte.indexOf(inicio)))

function criarSaida(sair: () => Promise<unknown>, verSessao: () => Promise<unknown>) {
  const botao = { disabled: false }
  const aviso = { hidden: true, textContent: '' }
  const st = { usuario: { id: 'fixture' }, org: { id: 'org-fixture' } }
  const ligarVigia = vi.fn()
  const signOut = vi.fn(sair)
  const limparCentral = vi.fn()
  const acionar = runInNewContext(extrair('async function sair()', 'function iniciar()') + '\nsair', {
    $: (id: string) => id === 'botaoSair' ? botao : aviso,
    nativo: { ligarVigia }, sb: { auth: { signOut, getSession: verSessao } }, st, limparCentral, desenhar: vi.fn(),
  }) as () => Promise<void>
  return { acionar, st, aviso, botao, signOut, ligarVigia, limparCentral }
}

describe('sair pelo botão do Vigia', () => {
  it('encerra só o aparelho e não duplica a saída em dois cliques', async () => {
    let resolver: (valor: unknown) => void = () => undefined
    const x = criarSaida(() => new Promise(r => { resolver = r }), async () => ({}))
    const primeira = x.acionar()
    await x.acionar()
    expect(x.botao.disabled).toBe(true)
    expect(x.signOut).toHaveBeenCalledTimes(1)
    expect(x.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(x.ligarVigia).toHaveBeenCalledTimes(1)
    expect(x.ligarVigia).toHaveBeenCalledWith(false)
    resolver({ error: null })
    await primeira
    expect(x.st.usuario).toBeNull()
    expect(x.aviso.hidden).toBe(true)
    expect(x.botao.disabled).toBe(false)
  })
  it('mantém a tela e mostra erro se o token ainda estiver ativo', async () => {
    const x = criarSaida(async () => ({ error: new Error('rede') }), async () => ({ data: { session: {} } }))
    await x.acionar()
    expect(x.st.usuario).toEqual({ id: 'fixture' })
    expect(x.aviso.hidden).toBe(false)
    expect(x.botao.disabled).toBe(false)
    expect(x.limparCentral).not.toHaveBeenCalled()
  })
  it('aceita sessão local removida mesmo com erro de revogação servidor', async () => {
    const x = criarSaida(async () => ({ error: new Error('rede') }), async () => ({ data: { session: null } }))
    await x.acionar()
    expect(x.st.usuario).toBeNull()
    expect(x.aviso.hidden).toBe(true)
  })
  it('não presume sucesso se a sessão não puder ser consultada', async () => {
    const x = criarSaida(async () => ({ error: new Error('rede') }), async () => ({ error: new Error('rede') }))
    await x.acionar()
    expect(x.st.usuario).not.toBeNull()
    expect(x.aviso.hidden).toBe(false)
  })
})

it('não repete o mesmo pop-up dispensado, mas mostra uma nova pendência e avisa se ela voltar', () => {
  const dialogo = { open: false, showModal: vi.fn(() => { dialogo.open = true }), close: () => { dialogo.open = false } }
  const contexto = {
    st: { org: { id: 'org-fixture' }, usuario: { id: 'user-fixture' } },
    $: (id: string) => id === 'orientarAjustes' ? dialogo : id === 'guiaAjuste' ? { open: false } : { replaceChildren() {} },
    document: { hidden: false, createElement: () => ({ textContent: '' }) },
  }
  const orientar = runInNewContext(extrair('let orientadoPara = null', 'function mudarStatus') + '\norientarPendencias', contexto) as (x: { itens: unknown[] }) => void
  const guia = (id: string) => ({ itens: [{ id, urgente: true }] })
  orientar(guia('vigia'))
  dialogo.close()
  orientar(guia('vigia'))
  expect(dialogo.showModal).toHaveBeenCalledTimes(1)
  orientar(guia('notificacoes'))
  expect(dialogo.showModal).toHaveBeenCalledTimes(2)
  orientar({ itens: [] })
  orientar(guia('notificacoes'))
  expect(dialogo.showModal).toHaveBeenCalledTimes(3)
})
