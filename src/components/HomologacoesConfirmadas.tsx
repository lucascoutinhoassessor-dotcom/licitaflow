import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'
import { rotaPorControle, type HomologacaoEmpresa } from '@/lib/analiseEmpresa'
import { formatarData, formatarMoeda } from '@/lib/format'

const TAM = 10
const singular = (n: number, a: string, b: string) => n === 1 ? a : b

export default function HomologacoesConfirmadas({ compras, incompleto, acoesCompra }: { compras?: HomologacaoEmpresa[]; incompleto: boolean; acoesCompra?: (compra: HomologacaoEmpresa) => ReactNode }) {
  const [pagina, setPagina] = useState(1)
  if (!compras) return <p className="text-sm text-muted-foreground">A lista ainda não está disponível nesta consulta.</p>
  if (!compras.length) return <p className="text-sm text-muted-foreground">Sem homologações confirmadas nos resultados consultados para este período.</p>
  const paginas = Math.ceil(compras.length / TAM), atual = Math.min(pagina, paginas)
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">{compras.length.toLocaleString('pt-BR')} {singular(compras.length, 'compra com homologação confirmada', 'compras com homologações confirmadas')}{incompleto ? ' nos resultados disponíveis. Consulta parcial.' : ' no período selecionado.'}</p>
    <ul className="divide-y rounded-lg border">
      {compras.slice((atual - 1) * TAM, atual * TAM).map(c => {
        const rota = rotaPorControle(c.controle)
        return <li key={c.controle} className="min-w-0 space-y-2 p-3 text-sm">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <div className="min-w-0">
              <p className="break-words font-semibold">{c.numero ? 'Compra ' + c.numero : 'Compra ' + c.controle}</p>
              {c.numero && <p className="break-all text-xs text-muted-foreground">Controle {c.controle}</p>}
              <p className="text-xs text-muted-foreground">Última homologação no período: {formatarData(c.data)}</p>
            </div>
            <div className="sm:text-right">
              <p className="font-semibold">{c.valor === null ? 'Valor total não confirmado' : formatarMoeda(c.valor)}</p>
              {c.valor !== null && <p className="text-xs text-muted-foreground">Valor homologado</p>}
              {rota && <Link to={rota} className="mt-1 inline-flex text-xs font-semibold text-primary underline">Ver compra</Link>}
            </div>
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-medium">{c.itens.length.toLocaleString('pt-BR')} {singular(c.itens.length, 'item vencido', 'itens vencidos')}</summary>
            <ul className="mt-2 space-y-1 border-l pl-3">
              {c.itens.map(i => <li key={i.item} className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground"><span>Item {i.item} · {formatarData(i.data)}</span><span>{i.valor === null ? 'Valor não confirmado' : formatarMoeda(i.valor)}</span></li>)}
            </ul>
          </details>
          {acoesCompra?.(c)}
        </li>
      })}
    </ul>
    {paginas > 1 && <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Paginação de homologações">
      <Button tamanho="sm" variante="contorno" disabled={atual <= 1} onClick={() => setPagina(atual - 1)}>Anterior</Button>
      <span className="text-xs text-muted-foreground" aria-live="polite">Página {atual} de {paginas}</span>
      <Button tamanho="sm" variante="contorno" disabled={atual >= paginas} onClick={() => setPagina(atual + 1)}>Próxima</Button>
    </nav>}
  </div>
}
