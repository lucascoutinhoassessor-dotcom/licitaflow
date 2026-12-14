/** Encaminha o toque pela ponte do Vigia sem abrir outra sessão no navegador. */
export function abrirPortalPelaPonte(nativo, loginRecusado) {
  if (!nativo) return
  const entrar = loginRecusado || !nativo.portalLogado?.()
  if (typeof nativo.abrirPortalModo === 'function') nativo.abrirPortalModo(entrar)
  else nativo.abrirPortal?.() // versões antigas continuam usando a ponte anterior
}
