// Roda antes do React. Tudo mora em licitaforce.com.br (o painel master em /master, com o mesmo login do site)
// e os endereços antigos da Vercel levam ao domínio próprio.
// Mesma regra de src/lib/pwa.ts (que cobre as navegações internas). Arquivo próprio por causa da CSP.
(function () {
  var HOST_SITE = 'licitaforce.com.br';
  var SITE = 'https://' + HOST_SITE;
  // Endereços antigos (marca LicitaFlow) continuam no ar, mas as páginas levam aos novos.
  // O master é licitaforce.com.br/master, com o mesmo login do site; os endereços antigos dele abrem /master no domínio.
  var HOSTS_SITE = ['licitaforce-app.vercel.app', 'licitaflow-prod.vercel.app'];
  var HOSTS_MASTER = ['licitaforce-master.vercel.app', 'licitaflow-master.vercel.app'];
  var host = location.hostname, path = location.pathname, resto = location.search + location.hash;
  // O Master e as campanhas públicas usam URLs fora do escopo do app do cliente.
  var campanha = /^\/campanha\/[a-z0-9-]+\/?$/;
  var aliasCampanha = /^\/(?!(?:api|app|assets|baixar|cadastro|campanha|celular|checkout|cliente|cobrancas|confirmar-email|convite|entrar|guias|icons|master|mercados|obrigado|onboarding|oportunidade|pdfjs|pncp-arquivos|recuperar-senha|redefinir-senha|sb|social|sons|suporte)(?:\/|$))(?=[a-z0-9-]{1,64}\/?$)[a-z0-9]+(?:-[a-z0-9]+)*\/?$/;
  if (/^\/cliente\/master(\/|$)/.test(path) || campanha.test(path.slice(8)) && path.indexOf('/cliente/') === 0) {
    return location.replace(path.slice(8) + resto);
  }
  var rotaMaster = /^\/master(\/|$)/.test(path);
  var rotaCliente = path === '/cliente' || path.indexOf('/cliente/') === 0;
  var instalado = navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay']
    .some(function (m) { return window.matchMedia && window.matchMedia('(display-mode: ' + m + ')').matches; });
  // App instalado pelo endereço antigo: trocar de endereço faria o Android mostrar a barra do navegador.
  // Ele fica no endereço antigo e mostra o aviso para instalar o app novo (AvisoAppAntigo).
  var antigoMaster = HOSTS_MASTER.indexOf(host) >= 0;
  if (antigoMaster && path === '/') return location.replace((instalado ? '' : SITE) + '/master' + resto);
  if ((antigoMaster || HOSTS_SITE.indexOf(host) >= 0) && !instalado) return location.replace(SITE + path + resto);

  var master = rotaMaster;
  // A abertura animada de index.html usa as cores do master.
  if (master) document.documentElement.classList.add('lf-master');
  // A abertura animada só aparece no app instalado (aberto pela tela inicial). No navegador comum, landing,
  // login e painel abrem direto. Sem esta classe o CSS de index.html mantém a abertura escondida.
  if (instalado) document.documentElement.classList.add('lf-instalado');
  // O Chrome avisa que dá para instalar (só acontece quando o app ainda não está instalado). Guardamos o pedido
  // desde já para o botão "Instalar app" aparecer na hora e abrir a instalação direto (InstalacaoProvider).
  function lembrarInstalacao(valor, painel) {
    try {
      var chave = 'lf-app-instalado-' + (painel || (rotaMaster ? 'master' : 'usuario'));
      if (valor) localStorage.setItem(chave, '1');
      else localStorage.removeItem(chave);
    } catch (_) { /* armazenamento indisponível */ }
  }
  // Qual app foi aberto pelo ícone: vale a primeira página da janela (o start_url de cada app).
  if (instalado) {
    var aberto = null;
    try { aberto = sessionStorage.getItem('lf-app-aberto'); } catch (_) { /* indisponível */ }
    if (aberto !== 'master' && aberto !== 'usuario') {
      aberto = rotaMaster ? 'master' : 'usuario';
      try { sessionStorage.setItem('lf-app-aberto', aberto); } catch (_) { /* indisponível */ }
    }
    lembrarInstalacao(true, aberto);
  }
  // A área do cliente mora em /cliente/ (o escopo do app do usuário), assim ela não cobre o /master e o
  // Master pode ser instalado. Os endereços de antes (/app, /entrar, links de e-mail e push, o app instalado
  // antes da mudança) levam para /cliente com o resto do endereço. A landing continua em "/".
  if (!rotaMaster && !rotaCliente && path !== '/' && !campanha.test(path) && !aliasCampanha.test(path)) return location.replace('/cliente' + path + resto);
  // O pedido vale para o app cujo manifesto estava ativo quando o Chrome o disparou.
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); lembrarInstalacao(false); window.__lfInstalar = e; window.__lfInstalarMaster = rotaMaster; });
  window.addEventListener('appinstalled', function () { lembrarInstalacao(true); window.__lfInstalar = null; });
  var head = document.head;
  function link(rel, href) {
    var el = document.createElement('link');
    el.rel = rel; el.href = href; head.appendChild(el);
  }
  function meta(name, content) {
    var el = document.createElement('meta');
    el.name = name; el.content = content; head.appendChild(el);
  }
  link('manifest', master ? '/master.webmanifest' : '/manifest.webmanifest');
  link('apple-touch-icon', master ? '/icons/master-192.png' : '/icons/icone-192.png');
  meta('apple-mobile-web-app-title', master ? 'LF Master' : 'LicitaForce');
  meta('theme-color', master ? '#09090b' : '#0f172a');
})();
