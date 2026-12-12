import { createContext, useContext } from 'react'
interface Instalacao {
  ocultar: boolean
  instalado: boolean
  conferindo: boolean
  instalando: boolean
  ajuda: boolean
  instalar: () => Promise<void>
  /** Android: oferta do app LicitaForce (APK). 'instalado' quando ele já está no aparelho. */
  nativo?: false | 'baixar' | 'instalado'
}
export const CtxInstalacao = createContext<Instalacao | null>(null)
export function useInstalacao() {
  const ctx = useContext(CtxInstalacao)
  if (!ctx) throw new Error('Instalação exige InstalacaoProvider')
  return ctx
}
