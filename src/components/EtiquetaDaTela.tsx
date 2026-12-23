import { useContext, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { EtiquetaFuncionalidade } from '@/components/EtiquetaFuncionalidade'
import { SeloTelaContext } from '@/components/ui/seloTela'
import { useEtiquetasFuncionalidades } from '@/hooks/useModulos'
import { idsEtiquetaDaTela } from '@/lib/etiquetaDaTela'

/** Entrega ao título de cada tela a etiqueta definida no Master para aquela rota. */
export function ProvedorEtiquetaDaTela({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const etiqueta = useEtiquetasFuncionalidades()
  const tipo = idsEtiquetaDaTela(pathname).map(etiqueta).find(Boolean)
  return <SeloTelaContext.Provider value={tipo ? <EtiquetaFuncionalidade tipo={tipo} className="shrink-0" /> : null}>{children}</SeloTelaContext.Provider>
}

/** Para telas com título próprio; as que usam CabecalhoPagina já recebem o selo sozinhas. */
export function EtiquetaDaTela() {
  return <>{useContext(SeloTelaContext)}</>
}
