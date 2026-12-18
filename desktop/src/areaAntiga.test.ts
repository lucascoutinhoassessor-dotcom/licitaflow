import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import area from './areaAntiga.cjs'
import janelas from './janelasPortal.cjs'
import cg from './conectores/comprasgov.cjs'

const INTRO = 'https://www.comprasnet.gov.br/intro.htm'
const NOVO = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/seguro/fornecedor/compras'

describe('área antiga do Comprasnet', () => {
  it('reconhece só a Área de Trabalho, o aviso do SICAF e a passagem para o portal novo', () => {
    expect(area.ehAreaAntiga(INTRO)).toBe(true)
    expect(area.ehAreaAntiga('https://www.comprasnet.gov.br/seguro/loginFornecedorSelecEmpresa.asp')).toBe(false)
    expect(area.ehAreaAntiga('https://comprasnet.gov.br.exemplo.com/intro.htm')).toBe(false)
    expect(area.ehAvisoSicaf('https://www.comprasnet.gov.br/popup/popup.asp')).toBe(true)
    expect(area.ehPassagemParaNovo(NOVO, INTRO)).toBe(true)
    expect(area.ehPassagemParaNovo(NOVO, NOVO)).toBe(false)
  })

  it('espera os quadros carregarem e segue para o portal novo', async () => {
    const executar = vi.fn().mockResolvedValueOnce('').mockResolvedValueOnce('clicou')
    const r = await area.seguirParaNovo({ executar, abrir: vi.fn(), aindaAqui: () => true, esperar: async () => {} })
    expect(r).toBe('clicou')
    expect(executar).toHaveBeenCalledTimes(2)
  })

  it('abre o link direto quando a página já traz um', async () => {
    const abrir = vi.fn()
    const r = await area.seguirParaNovo({ executar: async () => NOVO, abrir, aindaAqui: () => true, esperar: async () => {} })
    expect(r).toBe('abriu')
    expect(abrir).toHaveBeenCalledWith(NOVO)
  })

  it('para se a página já mudou (o usuário navegou) e desiste depois de algumas tentativas', async () => {
    const executar = vi.fn(async () => '')
    expect(await area.seguirParaNovo({ executar, abrir: vi.fn(), aindaAqui: () => false, esperar: async () => {} })).toBe('saiu')
    expect(executar).not.toHaveBeenCalled()
    expect(await area.seguirParaNovo({ executar, abrir: vi.fn(), aindaAqui: () => true, esperar: async () => {}, tentativas: 3 })).toBe('desistiu')
    expect(executar).toHaveBeenCalledTimes(3)
  })
})

function janela(id: number, url: string) {
  const wc = Object.assign(new EventEmitter(), {
    id, getURL: () => url, isDestroyed: () => false,
    setWindowOpenHandler: vi.fn(), loadURL: vi.fn(async () => {}), executeJavaScript: vi.fn(async () => 'clicou'),
  })
  return Object.assign(new EventEmitter(), { webContents: wc, show: vi.fn(), focus: vi.fn(), close: vi.fn(), isDestroyed: () => false })
}

describe('janela do portal na área antiga', () => {
  it('leva a passagem para o portal novo à janela do portal e esconde o aviso do SICAF', () => {
    const w = janela(1, INTRO)
    janelas.acompanharJanelas(w, cg, vi.fn(), {}, vi.fn())
    const abrir = w.webContents.setWindowOpenHandler.mock.calls[0][0]
    expect(abrir({ url: NOVO, disposition: 'new-window', features: 'width=800,height=600' })).toEqual({ action: 'deny' })
    expect(w.webContents.loadURL).toHaveBeenCalledWith(NOVO)
    const sicaf = abrir({ url: 'https://www.comprasnet.gov.br/popup/popup.asp', disposition: 'new-window', features: 'width=600' })
    expect(sicaf.action).toBe('allow')
    expect(sicaf.overrideBrowserWindowOptions.show).toBe(false)
  })

  it('segue sozinho para o portal novo ao carregar a Área de Trabalho, mas não depois do login', async () => {
    vi.useFakeTimers()
    try {
      const w = janela(1, INTRO)
      const aoAreaAntiga = vi.fn()
      janelas.acompanharJanelas(w, cg, vi.fn(), { aoAreaAntiga, sessaoAtiva: () => false }, vi.fn())
      w.webContents.emit('did-finish-load')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(w.webContents.executeJavaScript).toHaveBeenCalledWith(area.CODIGO_IR_PARA_COMPRAS)
      expect(aoAreaAntiga).toHaveBeenCalledWith('clicou')

      const logado = janela(2, INTRO)
      janelas.acompanharJanelas(logado, cg, vi.fn(), { sessaoAtiva: () => true }, vi.fn())
      logado.webContents.emit('did-finish-load')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(logado.webContents.executeJavaScript).not.toHaveBeenCalledWith(area.CODIGO_IR_PARA_COMPRAS)
    } finally { vi.useRealTimers() }
  })
})
