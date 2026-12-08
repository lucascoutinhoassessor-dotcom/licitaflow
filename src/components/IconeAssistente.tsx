import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'
import './IconeAssistente.css'

export type TomAssistente = 'esmeralda' | 'ciano' | 'ambar' | 'violeta' | 'azul' | 'rosa' | 'turquesa'
export type GestoAssistente = 'sino' | 'radar' | 'calculo' | 'dupla' | 'leitura' | 'martelo' | 'carteira'

export function IconeAssistente({ icone: Icone, tom, gesto, ordem }: {
  icone: LucideIcon
  tom: TomAssistente
  gesto: GestoAssistente
  ordem: number
}) {
  return <span aria-hidden="true" className="lf-icone-assistente" data-tom={tom} data-gesto={gesto}
    style={{ '--lf-agente-intervalo': `${Math.min(6, Math.max(0, ordem)) * -.86}s` } as CSSProperties}>
    <span className="lf-icone-assistente-orbita" />
    <Icone className="lf-icone-assistente-glyph" focusable="false" strokeWidth={1.85} />
  </span>
}
