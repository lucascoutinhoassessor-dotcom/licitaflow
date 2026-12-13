// Lado da extensão nas páginas do LicitaForce: avisa que está instalada, recebe o pedido de propostas
// ou de leitura do chat público de uma compra e devolve o andamento e o resultado. Só conversa com a própria página (mesma origem).
(function () {
  'use strict'
  var VERSAO = chrome.runtime.getManifest().version
  var INTERVALO = 10000
  var buscas = new Map()
  function paraPagina(dados) { window.postMessage(Object.assign({ origem: 'lf-extensao', versao: VERSAO }, dados), location.origin) }
  function encerrar(pedido) {
    var relogio = buscas.get(pedido)
    if (relogio == null) return false
    clearInterval(relogio)
    buscas.delete(pedido)
    return true
  }
  function informarFalha(idCompra, pedido) {
    if (encerrar(pedido)) paraPagina({ tipo: 'erro', idCompra: idCompra, pedido: pedido, mensagem: 'A comunicação com a extensão foi interrompida. Clique em “Tentar novamente”.' })
  }
  async function buscar(dados, tipo) {
    var pedido = dados.pedido || crypto.randomUUID()
    var idCompra = String(dados.idCompra)
    if (buscas.has(pedido)) return
    var itens = (Array.isArray(dados.itens) ? dados.itens : []).map(Number).filter(function (n) { return Number.isInteger(n) && n > 0 })
    buscas.set(pedido, setInterval(async function () {
      try {
        var resposta = await chrome.runtime.sendMessage({ tipo: 'andamento', pedido: pedido })
        if (!resposta?.ok) informarFalha(idCompra, pedido)
        else if (buscas.has(pedido)) paraPagina({ tipo: 'conexao', idCompra: idCompra, pedido: pedido })
      } catch { informarFalha(idCompra, pedido) }
    }, INTERVALO))
    try {
      var resposta = await chrome.runtime.sendMessage({ tipo: tipo || 'buscar', idCompra: idCompra, itens: itens, pedido: pedido, visivel: dados.visivel === true })
      if (!resposta?.ok) informarFalha(idCompra, pedido)
    } catch { informarFalha(idCompra, pedido) }
  }
  window.addEventListener('message', async function (e) {
    if (e.source !== window || e.origin !== location.origin || !e.data || e.data.origem !== 'licitaforce') return
    if (e.data.tipo === 'ping') paraPagina({ tipo: 'pronta' })
    if ((e.data.tipo === 'buscar-propostas-v2' || e.data.tipo === 'buscar-propostas') && /^\d{15,20}$/.test(String(e.data.idCompra))) {
      buscar(e.data)
    }
    if (e.data.tipo === 'ler-chat-comprasgov' && /^\d{17}$/.test(String(e.data.idCompra))) buscar(e.data, 'ler-chat')
    if (e.data.tipo === 'mostrar-portal' && buscas.has(e.data.pedido)) {
      try { await chrome.runtime.sendMessage({ tipo: 'mostrar', pedido: e.data.pedido }) } catch { informarFalha(e.data.idCompra, e.data.pedido) }
    }
    if (e.data.tipo === 'cancelar-busca' && encerrar(e.data.pedido)) {
      try { await chrome.runtime.sendMessage({ tipo: 'cancelar', pedido: e.data.pedido }) } catch { /* A conexão já foi interrompida. */ }
    }
  })
  chrome.runtime.onMessage.addListener(function (msg) {
    if (!msg?.paraPagina) return
    var dados = msg.paraPagina
    if (!buscas.has(dados.pedido)) return
    if (dados.tipo === 'concluido' || dados.tipo === 'erro') encerrar(dados.pedido)
    paraPagina(dados)
  })
  paraPagina({ tipo: 'pronta' })
})()
