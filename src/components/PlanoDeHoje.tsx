// Cartão "Plano de hoje" do Painel: nível, pontos, sequência e as metas do dia com o andamento de cada uma.
import { Link } from 'react-router-dom'
import { ArrowRight, Check, Circle, Flame, Star, Target, Trophy } from 'lucide-react'
import { Card } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useOrg } from '@/providers/OrgProvider'
import { percentual, PONTOS, progressoNivel, textoSequencia, usePlanoHoje, type MetaDia, type Nivel, type PlanoHoje } from '@/lib/planoHoje'

export default function PlanoDeHoje() {
  const { org } = useOrg()
  const q = usePlanoHoje(org?.id)
  // Sem o plano (desligado pelo master, migração pendente ou falha): o Painel segue sem o cartão.
  if (!q.data?.ativo) return null
  return <CartaoPlano plano={q.data} />
}

export function CartaoPlano({ plano }: { plano: PlanoHoje }) {
  const metas = plano.metas ?? [], minhasDia = (plano.minhas ?? []).filter((m) => m.periodo === 'dia')
  const feitas = plano.feitas ?? 0, total = plano.total ?? 0
  return (
    <Card className="mb-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="inline-flex items-center gap-2 font-semibold"><Target className="h-5 w-5 text-primary" />Plano de hoje</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {total === 0 ? 'Nada pendente hoje. Que tal criar uma meta sua?' : feitas >= total ? 'Tudo feito hoje. Parabéns!' : `${feitas} de ${total} metas cumpridas · cada uma vale ${PONTOS.meta_dia} pontos, e o plano completo vale mais ${PONTOS.plano_completo}.`}
          </p>
        </div>
        <ResumoNivel plano={plano} compacto />
      </div>
      {(metas.length > 0 || minhasDia.length > 0) && <ul className="mt-4 grid gap-2 md:grid-cols-3">
        {metas.map((m) => <LinhaMetaDia key={m.id} meta={m} />)}
        {minhasDia.map((m) => <LinhaMetaDia key={m.id} meta={{ id: m.id, titulo: m.titulo, indicador: m.indicador, alvo: m.alvo, feito: m.feito, feita: m.batida, link: '/app/metas' }} propria />)}
      </ul>}
      <Link to="/app/metas" className="mt-3 inline-flex items-center gap-1 text-sm text-primary hover:underline">Ver metas e pontos <ArrowRight className="h-4 w-4" /></Link>
    </Card>
  )
}

export function LinhaMetaDia({ meta, propria }: { meta: MetaDia; propria?: boolean }) {
  return (
    <li>
      <Link to={meta.link} className={cn('block rounded-xl border p-3 transition hover:border-primary/50', meta.feita && 'border-success/40 bg-success/5')}>
        <div className="flex items-start gap-2 text-sm">
          {meta.feita ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Cumprida" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Pendente" />}
          <span className={cn('min-w-0 flex-1 font-medium', meta.feita && 'text-muted-foreground line-through')}>{meta.titulo}</span>
          {meta.alvo > 1 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{meta.feito}/{meta.alvo}</span>}
        </div>
        <div className="mt-2 h-1.5 rounded-full bg-muted"><div className={cn('h-1.5 rounded-full', meta.feita ? 'bg-success' : 'bg-primary')} style={{ width: `${percentual(meta.feito, meta.alvo)}%` }} /></div>
        {propria && <p className="mt-1 text-[11px] text-muted-foreground">Meta sua · {PONTOS.propria_dia} pontos</p>}
      </Link>
    </li>
  )
}

export function ResumoNivel({ plano, compacto }: { plano: PlanoHoje; compacto?: boolean }) {
  const pontos = plano.pontos ?? 0, n: Nivel = plano.nivel ?? { nivel: 1, nome: 'Iniciante', minimo: 0, proximo: 100, proximo_nome: 'Em ritmo' }
  const seq = plano.sequencia ?? 0
  return (
    <div className={cn('flex flex-wrap items-center gap-2', !compacto && 'gap-3')}>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/10 px-3 py-1 text-sm font-semibold text-violet-600 dark:text-violet-300" title={n.proximo !== null ? `Faltam ${n.proximo - pontos} pontos para ${n.proximo_nome}` : 'Nível máximo'}>
        <Trophy className="h-4 w-4" />Nível {n.nivel} · {n.nome}
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-3 py-1 text-sm font-semibold tabular-nums text-amber-600 dark:text-amber-300"><Star className="h-4 w-4" />{pontos} pontos</span>
      <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold', seq > 0 ? 'bg-orange-500/10 text-orange-600 dark:text-orange-300' : 'bg-muted text-muted-foreground')}>
        <Flame className="h-4 w-4" />{seq > 0 ? textoSequencia(seq) : 'Comece uma sequência'}
      </span>
      {!compacto && n.proximo !== null && <div className="basis-full">
        <div className="flex justify-between text-xs text-muted-foreground"><span>{n.nome}</span><span>faltam {n.proximo - pontos} pontos para {n.proximo_nome}</span></div>
        <div className="mt-1 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-violet-500" style={{ width: `${progressoNivel(pontos, n)}%` }} /></div>
      </div>}
    </div>
  )
}
