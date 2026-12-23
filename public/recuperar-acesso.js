// Executa antes do bundle: funciona mesmo quando o JavaScript da aplicação não chega.
(function () {
  var iniciado = false, aviso;
  // Um arquivo pedido no meio de uma publicação pode responder 404, e /assets/ é guardado por um ano: recarregar
  // só releria a cópia ruim. Pede de novo ao servidor, o que troca a cópia guardada, e então recarrega.
  function recarregar() {
    var feito = false;
    function ir() { if (!feito) { feito = true; location.reload(); } }
    try {
      var urls = {};
      document.querySelectorAll('script[src], link[href]').forEach(function (el) { urls[el.src || el.href] = 1; });
      performance.getEntriesByType('resource').forEach(function (r) { urls[r.name] = 1; });
      var lista = Object.keys(urls).filter(function (u) { return u.indexOf(location.origin + '/assets/') === 0; });
      setTimeout(ir, 8000);
      Promise.all(lista.map(function (u) { return fetch(u, { cache: 'no-cache' }).catch(function () {}); })).then(ir, ir);
    } catch (_) { ir(); }
  }
  window.lfRecarregar = recarregar;
  function mostrar() {
    if (aviso) return;
    var splash = document.getElementById('lf-splash');
    if (splash) splash.remove();
    aviso = document.createElement('div');
    aviso.setAttribute('role', 'alert');
    aviso.style.cssText = 'position:fixed;inset:0;z-index:2147483001;display:grid;place-content:center;gap:20px;padding:28px;background:#0f172a;color:#f8fafc;font:16px system-ui;text-align:center';
    var titulo = document.createElement('h1');
    titulo.textContent = 'Não foi possível abrir o LicitaForce';
    var texto = document.createElement('p');
    texto.textContent = 'Verifique sua conexão e tente novamente.';
    var botao = document.createElement('button');
    botao.textContent = 'Tentar novamente';
    botao.style.cssText = 'padding:14px;border:0;border-radius:8px;background:#2563eb;color:white;font:inherit;cursor:pointer';
    botao.addEventListener('click', function () { botao.disabled = true; botao.textContent = 'Abrindo…'; recarregar(); });
    aviso.append(titulo, texto, botao);
    document.body.appendChild(aviso);
  }
  function recuperar(evento) {
    // Depois de iniciar, a aplicação trata o erro e protege operações críticas.
    if (iniciado) return;
    if (evento) evento.preventDefault();
    // Uma tentativa por bundle nesta aba: esperar um minuto não autoriza reiniciar o laço.
    try {
      var chave = 'lf-recuperacao-acesso';
      var script = document.querySelector && document.querySelector('script[type="module"][src]');
      var versao = String(script && script.src || location.pathname || 'licitaforce');
      if (navigator.onLine && sessionStorage.getItem(chave) !== versao) {
        sessionStorage.setItem(chave, versao);
        recarregar();
        return;
      }
    } catch (_) { /* Sem armazenamento: oferece a tentativa manual. */ }
    mostrar();
  }
  window.addEventListener('vite:preloadError', recuperar);
  window.addEventListener('error', function (evento) {
    var alvo = evento.target;
    if (alvo && alvo.tagName === 'SCRIPT' && /\/assets\/.*\.js(?:\?|$)/.test(alvo.src || '')) recuperar();
  }, true);
  window.addEventListener('lf:iniciado', function () { iniciado = true; });
  setTimeout(function () { if (!iniciado) mostrar(); }, 20000);
})();
