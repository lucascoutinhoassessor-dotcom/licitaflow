import { CalendarDays, BarChart3, Layers3 } from 'lucide-react'
import { formatarMoeda } from '@/lib/format'
import type { ResumoItensPcaOrgao } from '@/lib/contratacoesFuturas'

const num = (n: number) => n.toLocaleString('pt-BR')
const formatoMes = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' })
type Barra = { id: string; nome: string; itens: number }

function GraficoPca({ titulo, barras, vazio, mensal = false }: { titulo: string; barras: Barra[]; vazio: string; mensal?: boolean }) {
  const maior = Math.max(1, ...barras.map(b => b.itens))
  const Icone = mensal ? CalendarDays : Layers3
  return <figure className="min-w-0 rounded-xl border border-border/70 bg-card px-4 py-3">
    <figcaption className="flex items-center gap-2 text-sm font-semibold">
      <Icone className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{titulo}
    </figcaption>
    {barras.length ? <dl className="mt-3 space-y-2.5">
      {barras.map(b => <div key={b.id} className="grid grid-cols-[minmax(0,1fr)_2.75rem] gap-x-2 gap-y-1 text-xs">
        <dt className="min-w-0 break-words text-muted-foreground">{b.nome}</dt>
        <dd className="text-right font-medium tabular-nums">{num(b.itens)}</dd>
        <div aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={mensal ? 'h-full rounded-full bg-sky-500' : 'h-full rounded-full bg-emerald-500'} style={{ width: `${b.itens / maior * 100}%` }} />
        </div>
      </div>)}
    </dl> : <p className="mt-2 text-xs text-muted-foreground">{vazio}</p>}
  </figure>
}

export default function ResumoPcaOrgao({ nome, resumo, encontrados }: { nome: string; resumo: ResumoItensPcaOrgao; encontrados: number }) {
  const porMes = resumo.porMes.map(x => ({ ...x, nome: formatoMes.format(new Date(`${x.id}-01T00:00:00Z`)).replace('.', '') }))
  const textoValores = resumo.valorEstimado != null
    ? `${num(resumo.comValor)} de ${num(encontrados)} itens têm valor publicado`
    : resumo.comValor > 0 ? 'Não foi possível somar os valores publicados' : 'Nenhum item tem valor publicado'
  return <section aria-label={`Resumo de ${nome}`} className="min-w-0 space-y-3 rounded-2xl border border-border/70 bg-muted/20 p-3 sm:p-4">
    <div className="flex items-start gap-3">
      <span className="rounded-lg bg-primary/10 p-2 text-primary"><BarChart3 className="h-4 w-4" aria-hidden="true" /></span>
      <div className="min-w-0">
        <h5 className="text-sm font-semibold">Resumo do recorte</h5>
        <p className="text-xs text-muted-foreground">Cobertura parcial. Inclui somente itens verificados que atendem aos filtros; não representa todo o planejamento do órgão.</p>
      </div>
    </div>
    <dl className="grid gap-2 sm:grid-cols-2">
      <div className="min-w-0 rounded-xl border border-border/70 bg-card p-3">
        <dt className="text-xs text-muted-foreground">Itens no recorte</dt>
        <dd className="text-lg font-semibold tabular-nums">{num(encontrados)}</dd>
      </div>
      <div className="min-w-0 rounded-xl border border-border/70 bg-card p-3">
        <dt className="text-xs text-muted-foreground">Soma dos valores estimados publicados</dt>
        <dd className="break-words text-lg font-semibold tabular-nums">{resumo.valorEstimado != null ? formatarMoeda(resumo.valorEstimado) : 'Indisponível'}</dd>
        <dd className="text-xs text-muted-foreground">{textoValores}</dd>
      </div>
    </dl>
    <div className="grid gap-2 sm:grid-cols-2">
      <GraficoPca titulo="Itens por mês desejado" barras={porMes} vazio="Nenhum item tem data desejada publicada." mensal />
      <GraficoPca titulo="Itens por categoria publicada" barras={resumo.porCategoria} vazio="Nenhuma categoria publicada no recorte." />
    </div>
    {resumo.semData > 0 && <p className="text-xs text-muted-foreground">{num(resumo.semData)} {resumo.semData === 1 ? 'item sem data desejada não entra' : 'itens sem data desejada não entram'} no gráfico por mês.</p>}
  </section>
}
