import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import janelas from './janelasPortal.cjs'
import cg from './conectores/comprasgov.cjs'

function janela(id: number, url: string) {
  const wc = Object.assign(new EventEmitter(), {
    id, getURL: () => url, getLastWebPreferences: () => ({ partition: 'persist:portal-comprasgov' }),
    setWindowOpenHandler: vi.fn(), loadURL: vi.fn(async () => {}), executeJavaScript: vi.fn(async () => true),
  })
  return Object.assign(new EventEmitter(), { webContents: wc, show: vi.fn(), focus: vi.fn(), close: vi.fn(), isDestroyed: () => false })
}

describe('janelas do portal', () => {
  it('abre a lista de compras na mesma janela e não cria cópias', () => {
    const w = janela(1, cg.entradas.producao)
    janelas.acompanharJanelas(w, cg, vi.fn(), {}, vi.fn())
    const abrir = w.webContents.setWindowOpenHandler.mock.calls[0][0]
    expect(abrir({ url: cg.disputas.producao })).toEqual({ action: 'deny' })
    expect(w.webContents.loadURL).toHaveBeenCalledWith(cg.disputas.producao)
    expect(abrir({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' })
  })

  it('popup do portal (aviso do SICAF depois do CNPJ) abre em janela própria e não toma o lugar do login', () => {
    const w = janela(1, 'https://www.comprasnet.gov.br/seguro/loginPortal.asp')
    janelas.acompanharJanelas(w, cg, vi.fn(), {}, vi.fn())
    const abrir = w.webContents.setWindowOpenHandler.mock.calls[0][0]
    const aviso = 'https://www.comprasnet.gov.br/avisos/sicaf.htm'
    expect(abrir({ url: aviso, disposition: 'new-window', features: 'width=600,height=400' }).action).toBe('allow')
    expect(abrir({ url: aviso, disposition: 'foreground-tab', features: 'width=600' }).action).toBe('allow')
    expect(w.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('na sala de disputa, links e anexos abrem em outra janela e a sala não é trocada', () => {
    const w = janela(1, 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/seguro/fornecedor/compras/15841905900122026/disputa')
    janelas.acompanharJanelas(w, cg, vi.fn(), {}, vi.fn())
    const abrir = w.webContents.setWindowOpenHandler.mock.calls[0][0]
    expect(abrir({ url: cg.disputas.producao }).action).toBe('allow')
    expect(w.webContents.loadURL).not.toHaveBeenCalled()
    const fora = janela(2, cg.disputas.producao)
    janelas.acompanharJanelas(fora, cg, vi.fn(), {}, vi.fn())
    expect(fora.webContents.setWindowOpenHandler.mock.calls[0][0]({ url: 'https://cnetmobile.estaleiro.serpro.gov.br/x/edital.pdf' }).action).toBe('allow')
  })

  it('acompanha o popup do login e usa a janela que recebeu a sessão e os itens', async () => {
    const w = janela(1, cg.entradas.producao)
    const filha = janela(2, cg.disputas.producao)
    const mon = vi.fn(() => vi.fn())
    const aoLogin = vi.fn(), ativo = vi.fn()
    janelas.acompanharJanelas(w, cg, mon, { aoLogin }, ativo)
    w.webContents.emit('did-create-window', filha)
    expect(mon).toHaveBeenCalledTimes(2)
    filha.webContents.emit('did-finish-load')
    await Promise.resolve()
    expect(aoLogin).toHaveBeenCalled()
    expect(ativo).toHaveBeenCalledWith(filha.webContents)
    expect(filha.webContents.executeJavaScript).toHaveBeenCalledWith("Boolean(sessionStorage.getItem('accessToken'))")
  })

  it('só reconhece páginas e cabeçalhos do portal oficial', () => {
    expect(cg.indicaLogin('https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/api/fornecedor', { Authorization: 'Bearer teste' })).toBe(true)
    expect(cg.paginaDoPortal('https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/seguro/fornecedor/compras')).toBe(true)
    expect(cg.paginaDoPortal('https://cnetmobile.estaleiro.serpro.gov.br.exemplo.com/comprasnet-web')).toBe(false)
    expect(cg.paginaDoPortal('https://sso.acesso.gov.br/')).toBe(false)
  })
})

describe('navegação interrompida (-3)', () => {
  it('não vira erro na tela', () => {
    expect(janelas.carregamentoInterrompido(Object.assign(new Error("ERR_ABORTED (-3) loading 'https://www.comprasnet.gov.br/intro.htm'"), { errno: -3, code: 'ERR_ABORTED' }))).toBe(true)
    expect(janelas.carregamentoInterrompido(new Error("(-3) loading 'https://www.comprasnet.gov.br/intro.htm'"))).toBe(true)
    expect(janelas.carregamentoInterrompido(new Error("ERR_NAME_NOT_RESOLVED (-105) loading 'https://x'"))).toBe(false)
  })
})

describe('janela que fechou no meio de um comando', () => {
  it('não vira erro na tela', async () => {
    const { alvoSumiu } = (await import('./monitor.cjs')).default
    expect(alvoSumiu(new Error('target closed while handling command'))).toBe(true)
    expect(alvoSumiu(new Error('No resource with given identifier found'))).toBe(true)
    expect(alvoSumiu(new Error('Protocol error: Network.enable: something else'))).toBe(false)
  })
})
