// Service worker da extensão: liga as filas (fila.js: propostas; filaChat.js: chat público) às abas do Chrome.
import { criarFila } from './fila.js'
import { criarFilaChat } from './filaChat.js'

const LICITAFORCE = /^(https:\/\/(?:(?:www\.)?licitaforce\.com\.br|(?:licitaforce-app|licitaflow-prod)\.vercel\.app)|http:\/\/localhost(?::\d+)?)$/

const fila = criarFila({
  abrirAba: async (url, active) => (await chrome.tabs.create({ url, active })).id,
  irPara: (aba, url) => { chrome.tabs.update(aba, { url }).catch(() => {}) },
  mostrarAba: (aba) => { chrome.tabs.update(aba, { active: true }).then((tab) => chrome.windows.update(tab.windowId, { focused: true })).catch(() => {}) },
  fecharAba: (aba) => { chrome.tabs.remove(aba).catch(() => {}) },
  avisar: (aba, dados) => { chrome.tabs.sendMessage(aba, { paraPagina: dados }).catch(() => {}) },
  agendar: (ms, fn) => setTimeout(fn, ms),
  cancelar: (id) => clearTimeout(id),
})

const filaChat = criarFilaChat({
  abrirAba: async (url, active) => (await chrome.tabs.create({ url, active })).id,
  mostrarAba: (aba) => { chrome.tabs.update(aba, { active: true }).then((tab) => chrome.windows.update(tab.windowId, { focused: true })).catch(() => {}) },
  fecharAba: (aba) => { chrome.tabs.remove(aba).catch(() => {}) },
  avisar: (aba, dados) => { chrome.tabs.sendMessage(aba, { paraPagina: dados }).catch(() => {}) },
  pedirAba: (aba, msg) => chrome.tabs.sendMessage(aba, msg),
  agendar: (ms, fn) => setTimeout(fn, ms),
  cancelar: (id) => clearTimeout(id),
})

chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
  const aba = remetente.tab?.id
  if (aba == null || !msg) return
  const origem = (() => { try { return new URL(remetente.url).origin } catch { return '' } })()
  // Pedidos só das páginas do LicitaForce; propostas só da página do Compras.gov.br.
  if (LICITAFORCE.test(origem) && /^[a-f\d-]{36}$/i.test(msg.pedido ?? '')) {
    if (msg.tipo === 'buscar') responder({ ok: fila.buscar(String(msg.idCompra), Array.isArray(msg.itens) ? msg.itens : [], aba, { pedido: msg.pedido, visivel: msg.visivel === true }) })
    if (msg.tipo === 'ler-chat') responder({ ok: filaChat.ler(String(msg.idCompra), aba, { pedido: msg.pedido, visivel: msg.visivel === true }) })
    if (msg.tipo === 'andamento') responder({ ok: fila.emAndamento(aba, msg.pedido) || filaChat.emAndamento(aba, msg.pedido) })
    if (msg.tipo === 'mostrar') responder({ ok: fila.mostrarAba(aba, msg.pedido) || filaChat.mostrarAba(aba, msg.pedido) })
    if (msg.tipo === 'cancelar') responder({ ok: fila.cancelarBusca(aba, msg.pedido) || filaChat.cancelarLeitura(aba, msg.pedido) })
  }
  if (origem === 'https://cnetmobile.estaleiro.serpro.gov.br') {
    if (msg.tipo === 'propostas') fila.propostas(aba, String(msg.idCompra), msg.item)
    if (msg.tipo === 'chat') filaChat.chat(aba, String(msg.idCompra), msg.mensagens)
  }
})
chrome.tabs.onRemoved.addListener((aba) => { fila.abaFechada(aba); filaChat.abaFechada(aba) })
