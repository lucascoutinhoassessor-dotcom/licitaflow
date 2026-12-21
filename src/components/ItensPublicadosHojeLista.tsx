import { useState } from 'react'
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'

export interface PaginaItensPublicadosHoje {
  data: string
  itens: Array<{
    controle: string; numero: number; descricao: string | null; tipo: string | null
    orgao: string; uf: string; publicacao: string; editalHref: string
  }>
  proximo: string | null
}

interface Props {
  /** Identidade da consulta na interface (org, dia de Brasília e assinatura do recorte autorizado). */
  escopo: readonly string[]
  carregar: (cursor: string | null, signal: AbortSignal) => Promise<PaginaItensPublicadosHoje>
}

export default function ItensPublicadosHojeLista({ escopo, carregar }: Props) {
  const [aberto, setAberto] = useState(false)
  const q = useInfiniteQuery<PaginaItensPublicadosHoje, Error, InfiniteData<PaginaItensPublicadosHoje, string | null>, readonly string[], string | null>({
    queryKey:['itens-publicados-hoje', ...escopo], enabled:aberto, staleTime:60_000, retry:false,
    initialPageParam:null as string | null, getNextPageParam:p => p.proximo,
    queryFn:({ pageParam, signal }) => carregar(pageParam, signal),
  })
  const itens = q.data?.pages.flatMap(p => p.itens) ?? []
  return <details className="rounded-xl border px-3 py-2" onToggle={e => setAberto(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Ver itens publicados hoje</summary>
    {aberto && <div className="mt-3 space-y-2">
      <p className="text-xs text-muted-foreground">Itens já coletados de editais publicados hoje. Editais novos podem aparecer antes de seus itens.</p>
      {q.isPending && <p role="status">Consultando os itens…</p>}
      {q.isError && <div role="alert" className="space-y-2">
        <p>Não foi possível atualizar os itens publicados.</p>
        <Button type="button" variante="contorno" tamanho="sm" onClick={() => void (q.isFetchNextPageError ? q.fetchNextPage() : q.refetch())}>Tentar novamente</Button>
      </div>}
      {!q.isError && q.isSuccess && !itens.length && <p role="status">Nenhum item coletado para este recorte até agora.</p>}
      {!!itens.length && <ul aria-label="Itens coletados" className="divide-y">
        {itens.map(i => <li key={`${i.controle}:${i.numero}`} className="min-w-0 space-y-1 py-2">
          <p className="break-words text-sm"><span className="font-semibold">Item {i.numero}.</span> {i.descricao || 'Descrição não informada'}</p>
          <p className="break-words text-xs text-muted-foreground">{[i.orgao, i.uf, i.tipo === 'M' ? 'Material' : i.tipo === 'S' ? 'Serviço' : null].filter(Boolean).join(' · ')}</p>
          <Link to={i.editalHref} className="inline-block text-sm text-primary underline underline-offset-2">Ver edital</Link>
        </li>)}
      </ul>}
      {q.hasNextPage && !q.isError && <Button type="button" variante="contorno" tamanho="sm" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
        {q.isFetchingNextPage ? 'Carregando…' : 'Ver mais itens'}
      </Button>}
    </div>}
  </details>
}
