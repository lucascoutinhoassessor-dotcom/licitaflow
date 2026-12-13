import { Button } from '@/components/ui'

export function paginasOrgaosPca(pagina: number, total: number): (number | 'antes' | 'depois')[] {
  if (total <= 1) return []
  const inicio = Math.min(Math.max(pagina - 2, 1), Math.max(total - 4, 1))
  const fim = Math.min(inicio + 4, total)
  return [
    ...(inicio > 1 ? [1] : []), ...(inicio > 2 ? ['antes' as const] : []),
    ...Array.from({ length: fim - inicio + 1 }, (_, i) => inicio + i),
    ...(fim < total - 1 ? ['depois' as const] : []), ...(fim < total ? [total] : []),
  ]
}
export default function PaginacaoOrgaosPca({ pagina, totalPaginas, aoMudar, carregando = false }: {
  pagina: number; totalPaginas: number; aoMudar: (n: number) => void; carregando?: boolean
}) {
  if (totalPaginas <= 1) return null
  return <nav aria-label="Páginas de órgãos" className="space-y-2 border-t border-border/60 pt-3">
    <p role="status" className="text-center text-sm tabular-nums text-muted-foreground">Página {pagina} de {totalPaginas}</p>
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button tamanho="sm" type="button" variante="contorno" disabled={carregando || pagina <= 1} onClick={() => aoMudar(pagina - 1)}>Anterior</Button>
      <div className="order-first flex w-full flex-wrap items-center justify-center gap-1 sm:order-none sm:w-auto">
        {paginasOrgaosPca(pagina, totalPaginas).map(n => typeof n === 'number'
          ? <Button key={n} tamanho="sm" type="button" variante={n === pagina ? 'primario' : 'contorno'} className="min-w-9 px-2 tabular-nums" aria-label={`Página ${n}`} aria-current={n === pagina ? 'page' : undefined} disabled={carregando || n === pagina} onClick={() => aoMudar(n)}>{n}</Button>
          : <span key={n} aria-hidden="true" className="px-0.5 text-muted-foreground">…</span>)}
      </div>
      <Button tamanho="sm" type="button" variante="contorno" disabled={carregando || pagina >= totalPaginas} onClick={() => aoMudar(pagina + 1)}>Próxima</Button>
    </div>
  </nav>
}
