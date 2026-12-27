// Mantém os links do portal na janela existente e acompanha também o popup de autenticação.
const { ehAreaAntiga, ehAvisoSicaf, ehPassagemParaNovo, seguirParaNovo } = require('./areaAntiga.cjs')

/**
 * Código -3 (ERR_ABORTED) do Chromium: a página trocou de endereço antes de terminar de carregar
 * (o Compras.gov faz isso depois do login, ao passar pelo intro.htm). Não é erro: a navegação seguiu.
 */
const carregamentoInterrompido = (e) => e?.errno === -3 || e?.code === 'ERR_ABORTED' || /\(-3\)|ERR_ABORTED/.test(String(e?.message ?? e))

function acompanharJanelas(janela, conector, monitorar, callbacks, aoAtivo, particao = `persist:portal-${conector.id}`) {
  const alvos = new Map()
  function ligar(win) {
    const wc = win.webContents
    let seguindo = false
    if (alvos.has(wc.id)) return
    const ativo = () => aoAtivo?.(wc)
    const parar = monitorar(wc, conector, {
      ...callbacks,
      aoLogin: () => { ativo(); callbacks.aoLogin?.() },
      aoChave: (...args) => { ativo(); callbacks.aoChave?.(...args) },
      aoEventos: (...args) => { ativo(); callbacks.aoEventos?.(...args) },
      // Cada janela tem o seu processo: duas salas abertas não podem misturar itens.
      ...(callbacks.contexto ? { contexto: () => { const c = callbacks.contexto(); c.janela = wc.id; return c } } : {}),
      ...(callbacks.aoEnvio ? { aoEnvio: (p) => callbacks.aoEnvio(wc.id, p), aoRespostaEnvio: (...args) => callbacks.aoRespostaEnvio?.(wc.id, ...args) } : {}),
    })
    if (callbacks.aoPagina) {
      wc.on('did-navigate', (_e, url) => callbacks.aoPagina(wc.id, url, false))
      wc.on('did-navigate-in-page', (_e, url, principal) => { if (principal !== false) callbacks.aoPagina(wc.id, url, true) })
      wc.on('page-title-updated', (_e, titulo) => callbacks.aoTitulo?.(wc.id, titulo))
    }
    alvos.set(wc.id, { win, parar })
    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      if (!/^https:\/\//.test(url)) return { action: 'deny' }
      if (callbacks.habilitado && !callbacks.habilitado()) return { action: 'allow', overrideBrowserWindowOptions: { parent: janela, autoHideMenuBar: true, webPreferences: { partition: particao, contextIsolation: true, sandbox: true, nodeIntegration: false } } }
      // Popup de verdade (window.open com tamanho, como o aviso do SICAF depois de escolher o CNPJ): abre em
      // janela própria. Carregado na janela do portal, ele tomava o lugar da página e o login ficava preso.
      // A área antiga do Comprasnet entrega a sessão ao portal novo numa janela: ela vai para a janela do portal.
      const popup = !ehPassagemParaNovo(url, wc.getURL()) && (disposition === 'new-window' || /(^|,)\s*(width|height|popup)\b/i.test(features ?? ''))
      // Aviso do SICAF depois da escolha da empresa: abre escondido e fecha sozinho (o programa segue para o portal novo).
      if (ehAvisoSicaf(url)) return { action: 'allow', overrideBrowserWindowOptions: { show: false, parent: janela, webPreferences: { partition: particao, contextIsolation: true, sandbox: true, nodeIntegration: false } } }
      // Anexos/PDFs e qualquer link aberto de dentro da sala de disputa vão para outra janela (acompanhada):
      // a sala aberta nunca é trocada por outra página no meio da disputa.
      const arquivo = /\.(pdf|docx?|xlsx?|zip|rar|odt|png|jpe?g)(\?|$)|download|anexo|arquivo/i.test(url)
      const naSala = /disputa|\/sala|lance/i.test(wc.getURL())
      if (conector.paginaDoPortal?.(url) && !arquivo && !naSala && !popup) {
        const destino = win
        if (wc.getURL() !== url) void wc.loadURL(url).catch((e) => { if (!carregamentoInterrompido(e)) callbacks.aoErro?.(e.message) })
        destino.show(); destino.focus()
        return { action: 'deny' }
      }
      for (const { win: outra } of alvos.values()) {
        if (!outra.isDestroyed() && outra.webContents.getURL() === url) { outra.show(); outra.focus(); return { action: 'deny' } }
      }
      return { action: 'allow', overrideBrowserWindowOptions: { parent: janela, autoHideMenuBar: true, webPreferences: { partition: particao, contextIsolation: true, sandbox: true, nodeIntegration: false } } }
    })
    wc.on('did-create-window', (filha, detalhes) => {
      if (ehAvisoSicaf(detalhes?.url)) { setTimeout(() => { if (!filha.isDestroyed()) filha.close() }, 3_000); return }
      ligar(filha)
    })
    wc.on('did-finish-load', async () => {
      // Parou na Área de Trabalho do Fornecedor (Comprasnet antigo) antes do login no portal novo: segue sozinho.
      if (win === janela && !seguindo && ehAreaAntiga(wc.getURL()) && !(callbacks.habilitado && !callbacks.habilitado()) && !callbacks.sessaoAtiva?.()) {
        seguindo = true
        void seguirParaNovo({
          executar: (codigo) => wc.executeJavaScript(codigo),
          abrir: (url) => void wc.loadURL(url).catch((e) => { if (!carregamentoInterrompido(e)) callbacks.aoErro?.(e.message) }),
          aindaAqui: () => !wc.isDestroyed() && ehAreaAntiga(wc.getURL()),
        }).then((r) => callbacks.aoAreaAntiga?.(r)).finally(() => { seguindo = false })
      }
      if ((callbacks.habilitado && !callbacks.habilitado()) || !conector.paginaDoPortal?.(wc.getURL())) return
      try {
        // Só a presença, nunca o token, sai da página. Revalida também sessões já abertas.
        const token = await wc.executeJavaScript("Boolean(sessionStorage.getItem('accessToken'))")
        if (callbacks.habilitado && !callbacks.habilitado()) return
        if (token) { ativo(); callbacks.aoLogin?.() }
        // Página do portal carregada sem token (recarga depois de queda, sessão vencida): avisa o programa.
        else if (win === janela) callbacks.aoSemSessao?.()
      } catch { /* navegação em andamento */ }
    })
    const idJanela = wc.id
    win.on('closed', () => { parar?.(); alvos.delete(idJanela); callbacks.aoFechada?.(idJanela) })
  }
  ligar(janela)
  return () => {
    for (const { win, parar } of alvos.values()) { parar?.(); if (win !== janela && !win.isDestroyed()) win.close() }
    alvos.clear()
  }
}
module.exports = { acompanharJanelas, carregamentoInterrompido }
