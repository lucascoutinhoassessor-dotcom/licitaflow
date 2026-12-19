import { Info } from 'lucide-react'
import { Badge } from '@/components/ui'
import { cn } from '@/lib/utils'
import type { CicloContratacao, FaseContratacao } from '@/lib/cicloContratacao'

const COR: Record<FaseContratacao, 'neutro' | 'azul' | 'verde' | 'amarelo' | 'vermelho'> = {
  futura: 'azul', 'recebendo-propostas': 'verde', 'em-andamento': 'amarelo', 'com-resultado': 'neutro',
  suspensa: 'amarelo', cancelada: 'vermelho', deserta: 'vermelho', fracassada: 'vermelho', 'nao-confirmada': 'neutro',
}

/** Situação da contratação (regra única de cicloContratacao), com a divergência entre fontes quando houver. */
export function SeloCicloContratacao({ ciclo, className }: { ciclo: CicloContratacao; className?: string }) {
  return <div className={cn('flex flex-wrap items-center gap-2', className)}>
    <Badge cor={COR[ciclo.fase]} data-fase={ciclo.fase}>{ciclo.rotulo}</Badge>
    {ciclo.divergencia && <span className="text-xs text-muted-foreground">{ciclo.divergencia}</span>}
  </div>
}

const TEXTO_SEM_CONCORRENTES: Partial<Record<FaseContratacao, string>> = {
  suspensa: 'Contratação suspensa antes do fim do prazo de propostas. Propostas e classificação só serão públicas quando a disputa ocorrer.',
  cancelada: 'Contratação revogada, anulada ou cancelada antes da disputa: não há propostas nem classificação públicas.',
  deserta: 'Contratação deserta: nenhuma proposta foi apresentada.',
}

/** Texto discreto no lugar dos concorrentes quando eles ainda não são (ou nunca serão) públicos. Não é erro. */
export function AvisoCicloContratacao({ ciclo, className }: { ciclo: CicloContratacao; className?: string }) {
  const texto = ciclo.aviso ?? TEXTO_SEM_CONCORRENTES[ciclo.fase]
  if (!texto) return null
  return <p role="note" className={cn('flex items-start gap-2 rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground', className)}>
    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{texto}
  </p>
}
