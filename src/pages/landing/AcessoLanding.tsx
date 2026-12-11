import type { ReactNode } from 'react'
import { CAMINHO_PAINEL_CLIENTE, PREFIXO_CLIENTE } from '@/lib/pwa'

type Acesso = { painel?: boolean; previa?: boolean; className?: string; children: ReactNode }

/** Abrir o endereço final sem iniciar uma navegação React intermediária antes da troca de escopo. */
export function LinkAcessoLanding({ painel, previa, className, children }: Acesso) {
  if (previa) return <span className={className}>{children}</span>
  return <a href={painel ? CAMINHO_PAINEL_CLIENTE : PREFIXO_CLIENTE + '/entrar'} className={className}>{children}</a>
}

export function oferecerPainelNaLanding(destino: string, logado: boolean, previa = false) {
  // Links editáveis com cupom/parâmetros ou externos continuam com seu destino original.
  return logado && !previa && /^\/(?:cliente\/)?(?:checkout|cadastro)\/?$/.test(destino)
}

export function AvisoNavegadorInstagram({ agente = typeof navigator === 'undefined' ? '' : navigator.userAgent }: { agente?: string }) {
  if (!/\bInstagram\b/i.test(agente)) return null
  return <p className="mt-1 rounded-lg border border-white/10 px-3 py-2 text-xs leading-relaxed text-slate-300">
    Se o painel não abrir aqui, use o menu do Instagram para abrir no navegador ou abra o LicitaForce pelo ícone na tela inicial.
  </p>
}
