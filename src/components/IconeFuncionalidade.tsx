import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import './IconeFuncionalidade.css'

export function IconeFuncionalidade({
  icone: Icone,
  compacto = false,
  movimento = 'pulso',
  ordem = 0,
  corHerdada = false,
}: {
  icone: LucideIcon
  compacto?: boolean
  movimento?: 'pulso' | 'giro' | 'sino'
  ordem?: number
  corHerdada?: boolean
}) {
  return (
    <span
      aria-hidden="true"
      data-icone-funcionalidade={movimento}
      className={cn('inline-flex shrink-0 items-center justify-center', !corHerdada && 'text-primary', compacto ? 'h-4 w-4' : 'h-10 w-10 rounded-xl bg-primary/10')}
      style={{ '--lf-icone-atraso': `${Math.min(Math.max(ordem, 0), 6) * 42}ms` } as CSSProperties}
    >
      <Icone focusable="false" className={cn(compacto ? 'h-4 w-4' : 'h-5 w-5')} />
    </span>
  )
}
