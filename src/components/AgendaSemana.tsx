import { useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Gavel, Plus } from 'lucide-react'
import { TIPOS_PRAZO } from '@/lib/dominio'
import { cn } from '@/lib/utils'
import type { Prazo, Processo } from '@/types/db'

export interface EventoAgenda { id: string; titulo: string; rotulo: string; quando: Date; link: string; sessao: boolean }

const chaveDia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const inicioDia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const somarDias = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const hora = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

/** Prazos em aberto + sessões dos processos ativos (sem duplicar quando já há um prazo de sessão do mesmo processo). */
export function eventosAgenda(prazos: Prazo[], processos: Processo[]): EventoAgenda[] {
  const comSessao = new Set(prazos.filter(p => p.tipo === 'sessao' && p.processo_id).map(p => p.processo_id))
  const lista: EventoAgenda[] = prazos.filter(p => !p.concluido).map(p => ({
    id: `p-${p.id}`, titulo: p.titulo, rotulo: TIPOS_PRAZO[p.tipo] ?? 'Prazo', quando: new Date(p.data_hora),
    link: p.processo_id ? `/app/processos/${p.processo_id}` : '/app/prazos', sessao: p.tipo === 'sessao',
  }))
  for (const pr of processos) {
    if (!pr.data_abertura || pr.arquivado_em || comSessao.has(pr.id)) continue
    lista.push({ id: `s-${pr.id}`, titulo: pr.numero ? `${pr.numero} · ${pr.objeto}` : pr.objeto, rotulo: 'Sessão pública', quando: new Date(pr.data_abertura), link: `/app/processos/${pr.id}`, sessao: true })
  }
  return lista.filter(e => !Number.isNaN(e.quando.getTime())).sort((a, b) => a.quando.getTime() - b.quando.getTime())
}

/** Grade mensal completa, com semanas de domingo a sábado, sem cálculos em UTC. */
export function diasDoMes(referencia: Date): Date[] {
  const primeiro = new Date(referencia.getFullYear(), referencia.getMonth(), 1)
  const quantidade = new Date(referencia.getFullYear(), referencia.getMonth() + 1, 0).getDate()
  return Array.from({ length: Math.ceil((primeiro.getDay() + quantidade) / 7) * 7 }, (_, i) => somarDias(primeiro, i - primeiro.getDay()))
}

/** Agenda da semana: faixa de 7 dias navegável, marcadores por dia e lista do dia escolhido. */
export default function AgendaSemana({ prazos, processos, carregando, className }: { prazos: Prazo[]; processos: Processo[]; carregando?: boolean; className?: string }) {
  const hoje = inicioDia(new Date())
  const tituloId = useId()
  const [visualizacao, setVisualizacao] = useState<'semana' | 'mes'>('semana')
  const [mes, setMes] = useState(() => new Date(hoje.getFullYear(), hoje.getMonth(), 1))
  const [semana, setSemana] = useState(0)
  const [escolhido, setEscolhido] = useState<string | null>(null)
  const eventos = useMemo(() => eventosAgenda(prazos, processos), [prazos, processos])
  const porDia = useMemo(() => {
    const m = new Map<string, EventoAgenda[]>()
    for (const e of eventos) { const k = chaveDia(e.quando); m.set(k, [...(m.get(k) ?? []), e]) }
    return m
  }, [eventos])
  const agora = Date.now()
  const atrasados = eventos.filter(e => e.quando.getTime() < agora && !e.sessao).length
  const inicio = somarDias(hoje, semana * 7)
  const mensal = visualizacao === 'mes'
  const dias = mensal ? diasDoMes(mes) : Array.from({ length: 7 }, (_, i) => somarDias(inicio, i))
  const diaAtivo = escolhido && dias.some(d => chaveDia(d) === escolhido) ? escolhido : chaveDia(mensal ? (mes.getMonth() === hoje.getMonth() && mes.getFullYear() === hoje.getFullYear() ? hoje : mes) : dias[0])
  const doDia = (porDia.get(diaAtivo) ?? [])
  const proximo = doDia.length ? null : eventos.find(e => e.quando >= somarDias(new Date(`${diaAtivo}T00:00:00`), 1))
  const daSemana = dias.reduce((n, d) => n + (porDia.get(chaveDia(d))?.length ?? 0), 0)
  const titulo = new Date(`${diaAtivo}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })

  function botaoDia(d: Date, grade: boolean) {
    const k = chaveDia(d), lista = porDia.get(k) ?? [], ativo = k === diaAtivo
    return <button key={k} type="button" aria-pressed={ativo} aria-label={`${d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}: ${lista.length} compromisso(s)`} onClick={() => setEscolhido(k)}
      className={cn('flex min-h-12 w-full min-w-0 flex-col items-center justify-center rounded-lg py-2 text-xs transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', ativo ? 'bg-primary text-primary-foreground shadow' : 'hover:bg-muted', !ativo && k === chaveDia(hoje) && 'ring-1 ring-primary/50', grade && d.getMonth() !== mes.getMonth() && !ativo && 'text-muted-foreground opacity-60')}>
      {!grade && <span className="text-[10px] uppercase sm:text-xs">{SEMANA[d.getDay()]}</span>}
      <span className="text-base font-semibold tabular-nums">{d.getDate()}</span>
      <span className="mt-1 flex h-1.5 gap-0.5" aria-hidden>{lista.slice(0, 3).map(e => <span key={e.id} className={cn('h-1.5 w-1.5 rounded-full', ativo ? 'bg-primary-foreground' : e.sessao ? 'bg-amber-500' : 'bg-sky-500')} />)}</span>
    </button>
  }

  return <section aria-labelledby={tituloId} className={cn('flex min-w-0 flex-col overflow-hidden rounded-3xl border bg-card text-card-foreground shadow-sm', className)}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-5">
      <div><h2 id={tituloId} className="flex items-center gap-2 text-lg font-semibold tracking-tight"><CalendarDays className="h-5 w-5 text-primary" />Agenda</h2>
        <p className="text-xs text-muted-foreground">{carregando ? 'Carregando…' : mensal ? mes.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : `${daSemana} compromisso${daSemana === 1 ? '' : 's'} ${semana === 0 ? 'nos próximos 7 dias' : 'nesta semana'}`}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label={mensal ? 'Mês anterior' : 'Semana anterior'} onClick={() => { if (mensal) setMes(d => new Date(d.getFullYear(), d.getMonth() - 1, 1)); else setSemana(s => s - 1); setEscolhido(null) }} className="inline-flex h-10 w-10 items-center justify-center rounded-full border hover:bg-muted"><ChevronLeft className="h-4 w-4" /></button>
        <button type="button" aria-label={mensal ? 'Próximo mês' : 'Próxima semana'} onClick={() => { if (mensal) setMes(d => new Date(d.getFullYear(), d.getMonth() + 1, 1)); else setSemana(s => s + 1); setEscolhido(null) }} className="inline-flex h-10 w-10 items-center justify-center rounded-full border hover:bg-muted"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2">
        <div role="group" aria-label="Visualização da agenda" className="flex rounded-lg border p-0.5">
          {(['semana', 'mes'] as const).map(v => <button key={v} type="button" aria-pressed={visualizacao === v} onClick={() => { setVisualizacao(v); setEscolhido(null) }} className={cn('min-h-10 rounded-md px-3 text-xs font-medium', visualizacao === v ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{v === 'semana' ? 'Semana' : 'Mês'}</button>)}
        </div>
        <button type="button" onClick={() => { setSemana(0); setMes(new Date(hoje.getFullYear(), hoje.getMonth(), 1)); setEscolhido(chaveDia(hoje)) }} className="min-h-10 rounded-lg border px-2 text-xs hover:bg-muted">Hoje</button>
      </div>
    </div>

    {atrasados > 0 && <Link to="/app/prazos" className="mx-5 mt-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"><AlertTriangle className="h-4 w-4" />{atrasados} prazo{atrasados === 1 ? '' : 's'} vencido{atrasados === 1 ? '' : 's'} sem conclusão</Link>}

    {mensal ? <div className="px-2 pt-4 sm:px-4">
      <table className="w-full table-fixed border-collapse" aria-label={mes.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}>
        <thead><tr>{SEMANA.map(d => <th key={d} scope="col" className="pb-2 text-[10px] font-medium uppercase text-muted-foreground sm:text-xs">{d}</th>)}</tr></thead>
        <tbody>{Array.from({ length: dias.length / 7 }, (_, semana) => <tr key={semana}>{dias.slice(semana * 7, semana * 7 + 7).map(d => <td key={chaveDia(d)} className="p-0.5">{botaoDia(d, true)}</td>)}</tr>)}</tbody>
      </table>
    </div> : <div role="group" aria-label="Dias da semana" className="grid grid-cols-7 gap-1 px-2 pt-4 sm:px-4">{dias.map(d => botaoDia(d, false))}</div>}

    <div className="flex-1 px-5 py-4">
      <p className="mb-2 text-xs font-semibold capitalize text-muted-foreground">{titulo}</p>
      {doDia.length ? <ul className="space-y-2">{doDia.map(e => <li key={e.id}>
        <Link to={e.link} className="group flex gap-3 rounded-xl border p-3 transition hover:border-primary/40 hover:bg-muted/30">
          <span className={cn('w-1 shrink-0 rounded-full', e.sessao ? 'bg-amber-500' : e.quando.getTime() < agora ? 'bg-rose-500' : 'bg-sky-500')} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-xs text-muted-foreground"><span className="font-semibold tabular-nums text-foreground">{hora(e.quando)}</span>{e.sessao && <Gavel className="h-3 w-3 text-amber-500" />}{e.rotulo}</span>
            <span className="mt-0.5 line-clamp-2 block text-sm group-hover:text-primary">{e.titulo}</span>
          </span>
        </Link></li>)}</ul>
        : <div className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
          Nada marcado para este dia.
          {proximo && <Link to={proximo.link} className="mt-2 block text-xs text-primary hover:underline">Próximo: {proximo.quando.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às {hora(proximo.quando)} · {proximo.rotulo}</Link>}
        </div>}
    </div>

    <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-5 py-3 text-xs">
      <span className="flex items-center gap-3 text-muted-foreground"><span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" />Sessões</span><span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-500" />Prazos</span></span>
      <Link to="/app/prazos" className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><Plus className="h-3.5 w-3.5" />Ver e criar prazos</Link>
    </div>
  </section>
}
