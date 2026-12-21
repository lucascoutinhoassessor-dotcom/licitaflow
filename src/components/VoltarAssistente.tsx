import type { MouseEventHandler } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

export function VoltarAssistente({ to = '/app/agentes', rotulo = 'Voltar à Central de assistentes', onClick, state }: {
  to?: string; rotulo?: string; state?: unknown; onClick?: MouseEventHandler<HTMLAnchorElement>
}) {
  return <Link to={to} state={state} onClick={onClick} className="mb-4 inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm font-medium text-foreground hover:border-primary hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
    <ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
    <span>{rotulo}</span>
  </Link>
}
