// Roda dentro da página "Acompanhar Contratação" do Compras.gov.br (mundo da página, antes do app carregar).
// Não faz consultas próprias: só copia as respostas de propostas e do chat que a própria página baixa
// (com a verificação dela) e repassa ao coletor.js da extensão.
(function () {
  'use strict'
  var RE = /\/compras\/(\d{15,20})\/itens\/(\d{1,5})\/propostas(?:[?#]|$)/
  var RE_CHAT = /\/comprasnet-mensagem\/api\/v\d\/chat\/\d{17}(?:\/itens\/\d{1,5})?(?:[?#]|$)/
  var interessa = function (url) { return RE.test(url || '') || RE_CHAT.test(url || '') }
  function repassar(url, corpo) {
    if (!corpo) return
    // Só o caminho segue adiante: o token da verificação (captcha=...) fica na página.
    var caminho = String(url).split('?')[0]
    if (RE.test(url || '') && Array.isArray(corpo.propostasItem)) window.postMessage({ __licitaforce: 'propostas', url: caminho, corpo: corpo }, location.origin)
    else if (RE_CHAT.test(url || '') && (Array.isArray(corpo) || Array.isArray(corpo.lista))) window.postMessage({ __licitaforce: 'chat', url: caminho, corpo: corpo }, location.origin)
  }
  var abrir = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function () {
    this.addEventListener('load', function () {
      try {
        if (!interessa(this.responseURL)) return
        repassar(this.responseURL, this.responseType === 'json' ? this.response : JSON.parse(this.responseText))
      } catch (e) { /* resposta que não é JSON */ }
    })
    return abrir.apply(this, arguments)
  }
  if (window.fetch) {
    var buscar = window.fetch
    window.fetch = function () {
      return buscar.apply(this, arguments).then(function (r) {
        try { if (interessa(r.url)) r.clone().json().then(function (j) { repassar(r.url, j) }).catch(function () {}) } catch (e) { /* ignora */ }
        return r
      })
    }
  }
})()
