import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'
import './IconeAssistente.css'

export type TomAssistente = 'esmeralda' | 'ciano' | 'ambar' | 'violeta' | 'azul' | 'rosa' | 'turquesa'

export function IconeAssistente({ icone: Icone, tom, ordem }: {
  icone: LucideIcon
  tom: TomAssistente
  ordem: number
}) {
  return <span aria-hidden="true" className="lf-menu-icone lf-central-icone" data-tom={tom}
    style={{ '--lf-agente-intervalo': `${Math.min(6, Math.max(0, ordem)) * -.55}s` } as CSSProperties}>
    <Icone className="h-[22px] w-[22px]" focusable="false" />
  </span>
}
