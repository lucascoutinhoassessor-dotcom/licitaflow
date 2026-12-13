/**
 * Tudo mora no domínio próprio: o painel master é licitaforce.com.br/master, com o mesmo login do site
 * (conta master que entra pela tela de login vai direto para /master). Os endereços antigos da Vercel,
 * inclusive os do master, levam ao domínio. public/pwa.js repete esta regra antes do React carregar.
 */
export const HOST_SITE = 'licitaforce.com.br'
export const URL_SITE = `https://${HOST_SITE}`
/** Endereços antigos de produção, que levam ao domínio próprio. Prévias e localhost não redirecionam. */
const HOSTS_SITE = ['licitaforce-app.vercel.app', 'licitaflow-prod.vercel.app']
/** Endereços antigos do painel master: a raiz deles abre /master no domínio. */
const HOSTS_MASTER = ['licitaforce-master.vercel.app', 'licitaflow-master.vercel.app']

/**
 * Prefixo do app do usuário instalado. O escopo dele é /cliente/, separado do /master (outro app): com escopos
 * aninhados o Android trata o /master como parte do app do usuário e não deixa instalar o Master.
 */
export const PREFIXO_CLIENTE = '/cliente'
export const CAMINHO_PAINEL_CLIENTE = PREFIXO_CLIENTE + '/app'
/** Base do roteador: '/cliente' quando a página foi aberta por esse prefixo; senão as rotas de sempre. */
export const baseDoRoteador = () => {
  const p = typeof location === 'undefined' ? '' : location.pathname
  return p === PREFIXO_CLIENTE || p.startsWith(PREFIXO_CLIENTE + '/') ? PREFIXO_CLIENTE : undefined
}

/** Aberto pelo ícone do app instalado (não pela aba do navegador). */
export const emAppInstalado = () => typeof window !== 'undefined' && (
  (navigator as Navigator & { standalone?: boolean }).standalone === true
  || ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'].some(m => window.matchMedia?.(`(display-mode: ${m})`).matches))

/** Aberto dentro do app LicitaForce para Android (o app acrescenta "LicitaForceApp/<versão>" ao navegador). */
/** Versão do app LicitaForce para Android ("1.0.4"), lida do navegador do app; '' fora dele. */
export const versaoAppNativo = () => typeof navigator === 'undefined' ? '' : (navigator.userAgent.match(/\bLicitaForceApp\/(\d+\.\d+\.\d+)(?=\s|\)|$)/)?.[1] ?? '')
export const noAppNativo = () => typeof navigator !== 'undefined' && /\bLicitaForceApp\//.test(navigator.userAgent)

/** App instalado pelo endereço antigo (marca LicitaFlow): continua nele e pede para instalar o novo. */
export const appAntigo = () => emAppInstalado() && [...HOSTS_SITE, ...HOSTS_MASTER].includes(location.hostname)

/**
 * URL no domínio próprio quando a página foi aberta por um endereço antigo; null se já está no certo.
 * `instalado`: no app instalado pelo endereço antigo não troca de endereço (o Android mostraria a barra do navegador).
 */
export function enderecoCorreto(host: string, path: string, resto = '', instalado = false): string | null {
  const master = HOSTS_MASTER.includes(host)
  if (instalado || (!master && !HOSTS_SITE.includes(host))) return null
  return `${URL_SITE}${master && path === '/' ? '/master' : path}${resto}`
}

/** Aponta o manifesto, o ícone e a cor para o app do painel atual (ver public/pwa.js). */
export function usarAppDoPainel(master: boolean) {
  const trocar = (seletor: string, attr: 'href' | 'content', valor: string) => {
    const el = document.head.querySelector(seletor)
    if (el && el.getAttribute(attr) !== valor) el.setAttribute(attr, valor)
  }
  trocar('link[rel="manifest"]', 'href', master ? '/master.webmanifest' : '/manifest.webmanifest')
  trocar('link[rel="apple-touch-icon"]', 'href', master ? '/icons/master-192.png' : '/icons/icone-192.png')
  trocar('meta[name="apple-mobile-web-app-title"]', 'content', master ? 'LF Master' : 'LicitaForce')
  trocar('meta[name="theme-color"]', 'content', master ? '#09090b' : '#0f172a')
  // O InstalacaoProvider fica fora do roteador: avisa que o painel mudou.
  window.dispatchEvent(new CustomEvent('lf-painel', { detail: master }))
}
