// Lado da extensão na página do Compras.gov.br: recebe as propostas e o chat copiados por coletor-pagina.js,
// reduz ao que o LicitaForce usa e manda ao coordenador. Na leitura do chat, também abre a lista de mensagens
// (ícone de carta) e passa as páginas quando o coordenador pede, como uma pessoa faria.
(function () {
  'use strict'
  var RE = /\/compras\/(\d{15,20})\/itens\/(\d{1,5})\/propostas$/
  var num = function (v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : null }
  var texto = function (v, max) { return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null }
  var unitario = function (vals, k) { return vals && vals[k] && vals[k].valorCalculado ? num(vals[k].valorCalculado.valorUnitario) : null }
  var total = function (vals, k) { return vals && vals[k] && vals[k].valorCalculado ? num(vals[k].valorCalculado.valorTotal) : null }
  function motivo(p) {
    for (var k in p) if (/^(motivo|justificativa)/i.test(k) && typeof p[k] === 'string' && p[k].trim()) return p[k].trim().slice(0, 400)
    return null
  }
  // Mesmo formato curto que o servidor do LicitaForce aceita (server/atas.js, itensDoPortal).
  function reduzir(item, numero) {
    return {
      t: item.isGrupo === true || item.tipo === 'G' ? 'g' : 'i', n: Number(item.numero ?? numero), d: texto(item.descricao, 120),
      p: item.propostasItem.map(function (p) {
        var part = p.participante || {}, vals = p.valores || {}
        var final = vals.valorNegociado ? 'valorNegociado' : vals.valorPropostaInicialOuLances ? 'valorPropostaInicialOuLances' : 'valorPropostaInicial'
        return {
          c: String(part.identificacao || '').replace(/\D/g, ''), nm: texto(part.nome, 200), uf: texto(part.endereco && part.endereco.uf, 2),
          me: !!p.declaracaoMeEpp, v: unitario(vals, final), vt: total(vals, final), vi: unitario(vals, 'valorPropostaInicial'),
          cl: Number.isInteger(p.classificacao) ? p.classificacao : null, st: texto(String(p.situacao || ''), 4), mo: motivo(p),
          ma: texto(p.marcaFabricante, 80), mod: texto(p.modeloVersao, 120), q: num(p.quantidadeOfertada),
        }
      }),
    }
  }

  // ---- Chat ----
  var RE_CHAT = /\/comprasnet-mensagem\/api\/v\d\/chat\/(\d{17})(?:\/itens\/(\d{1,5}))?$/
  // Mesmos campos que o programa do Windows procura (desktop/src/conectores/comprasgov.cjs).
  var K_TEXTO = ['mensagem', 'texto', 'textoMensagem', 'conteudo', 'descricaoMensagem']
  var K_DATA = ['dataHora', 'dataHoraEnvio', 'dataEnvio', 'dataHoraMensagem', 'dataCriacao', 'dataHoraInclusao', 'data']
  var K_AUTOR = ['remetente', 'nomeRemetente', 'tipoRemetente', 'autor', 'perfil', 'origem', 'tipoUsuario', 'usuario']
  var K_ITEM = ['numeroItem', 'item', 'nrItem']
  var pegar = function (o, nomes) { for (var i = 0; i < nomes.length; i++) if (o[nomes[i]] != null && o[nomes[i]] !== '') return o[nomes[i]] }
  var textoDe = function (v) { return v == null ? null : typeof v === 'object' ? (v.descricao ?? v.nome ?? v.texto ?? v.valor ?? null) : String(v) }
  function objetos(v, prof, saida) {
    if (prof > 6 || v == null || typeof v !== 'object' || saida.length > 2000) return saida
    if (Array.isArray(v)) { v.slice(0, 500).forEach(function (x) { objetos(x, prof + 1, saida) }); return saida }
    saida.push(v)
    for (var k in v) if (v[k] && typeof v[k] === 'object') objetos(v[k], prof + 1, saida)
    return saida
  }
  function mensagensDe(corpo) {
    return objetos(corpo, 0, []).map(function (o) {
      var t = pegar(o, K_TEXTO)
      if (typeof t !== 'string' || t.trim().length < 2) return null
      var d = pegar(o, K_DATA), a = textoDe(pegar(o, K_AUTOR)), i = textoDe(pegar(o, K_ITEM))
      return { texto: t.slice(0, 6000), data: typeof d === 'number' || typeof d === 'string' ? d : null, autor: a ? String(a).slice(0, 120) : null, item: i ? String(i).slice(0, 20) : null }
    }).filter(Boolean).slice(0, 500)
  }
  // Lista de mensagens aberta: o paginador é o do quadro de mensagens, não o da lista de itens.
  function paginadorDoChat() {
    var msg = document.querySelector('.cp-mensagens-compra')
    for (var el = msg; el && el !== document.body; el = el.parentElement) {
      var b = el.querySelector('button.p-paginator-next')
      if (b) return b
    }
    return null
  }
  function abrirChat() {
    var b = document.querySelector('app-botao-mensagens-da-compra button')
    if (!b) return false
    b.click()
    return true
  }
  function proximaPagina() {
    var b = paginadorDoChat()
    if (!b || b.disabled || b.classList.contains('p-disabled') || b.getAttribute('aria-disabled') === 'true') return false
    b.click()
    return true
  }
  try {
    chrome.runtime.onMessage.addListener(function (msg, _remetente, responder) {
      if (!msg || typeof msg.acaoChat !== 'string') return
      if (msg.acaoChat === 'abrir') responder({ ok: abrirChat() })
      else if (msg.acaoChat === 'proxima') responder({ ok: proximaPagina() })
    })
  } catch (err) { /* fora da extensão */ }

  window.addEventListener('message', function (e) {
    if (e.source !== window || !e.data) return
    var m
    try {
      if (e.data.__licitaforce === 'propostas' && (m = RE.exec(e.data.url || ''))) chrome.runtime.sendMessage({ tipo: 'propostas', idCompra: m[1], item: reduzir(e.data.corpo, m[2]) })
      if (e.data.__licitaforce === 'chat' && (m = RE_CHAT.exec(e.data.url || ''))) chrome.runtime.sendMessage({ tipo: 'chat', idCompra: m[1], item: m[2] || null, mensagens: mensagensDe(e.data.corpo) })
    } catch (err) { /* extensão recarregada */ }
  })
})()
