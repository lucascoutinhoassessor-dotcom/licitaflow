import { Badge } from '@/components/ui'
import { TEXTO_ETIQUETA, type EtiquetaFuncionalidade as Tipo } from '@/lib/etiquetasFuncionalidades'

export function EtiquetaFuncionalidade({ tipo, className }: { tipo?: Tipo; className?: string }) {
  if (!tipo) return null
  return <Badge cor={tipo === 'beta' ? 'azul' : 'verde'} className={className}>{TEXTO_ETIQUETA[tipo]}</Badge>
}
