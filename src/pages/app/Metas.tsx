// Metas e pontos: Plano de hoje, metas próprias (o cliente cria), metas da Mentoria, nível, sequência e histórico.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check, GraduationCap, Pencil, Plus, Target, Trophy, X } from 'lucide-react'
import { Aviso, Button, CabecalhoPagina, Campo, Card, Carregando, Input, Select } from '@/components/ui'
import { LinhaMetaDia, ResumoNivel } from '@/components/PlanoDeHoje'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useOrg } from '@/providers/OrgProvider'
import { rotuloIndicador } from '@/lib/mentoria'
import {
  encerrarMetaPropria, INDICADORES_PLANO, NIVEIS, percentual, PERIODOS_PLANO, PONTOS, salvarMetaPropria, usePlanoHoje,
  type IndicadorPlano, type MetaPropria, type PeriodoPlano, type PlanoHoje,
} from '@/lib/planoHoje'

export default function Metas() {
  const { org } = useOrg()
  const q = usePlanoHoje(org?.id)
  if (q.isLoading) return <Carregando />
  if (q.isError) return <Aviso>Não foi possível carregar as metas agora. Tente de novo em instantes.</Aviso>
  if (!q.data?.ativo) return <>
    <CabecalhoPagina titulo="Metas e pontos" />
    <Aviso tipo="info">O Plano de hoje está desligado no momento.</Aviso>
  </>
  return <TelaMetas plano={q.data} org={org!.id} />
}

export function TelaMetas({ plano, org }: { plano: PlanoHoje; org: string }) {
  const metas = plano.metas ?? [], minhas = plano.minhas ?? [], mentoria = plano.mentoria ?? []
  const minhasDia = minhas.filter((m) => m.periodo === 'dia')
  return <>
    <CabecalhoPagina titulo="Metas e pontos" descricao="Seu plano de hoje, as metas que você define e as da Mentoria. Cada meta cumprida vale pontos e mantém a sua sequência de dias." />
    <Card className="mb-6 p-5"><ResumoNivel plano={plano} /></Card>

    <Card className="mb-6 p-5">
      <h2 className="inline-flex items-center gap-2 text-lg font-semibold"><Target className="h-5 w-5 text-primary" />Plano de hoje</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Montado pelo LicitaForce de manhã com o que a sua empresa tem para fazer hoje, mais as suas metas do dia. {plano.feitas ?? 0} de {plano.total ?? 0} cumpridas · {plano.pontos_dia ?? 0} pontos hoje.
      </p>
      {metas.length + minhasDia.length === 0
        ? <p className="mt-4 text-sm text-muted-foreground">Nenhuma meta para hoje. Crie uma meta sua logo abaixo.</p>
        : <ul className="mt-4 grid gap-2 md:grid-cols-3">
          {metas.map((m) => <LinhaMetaDia key={m.id} meta={m} />)}
          {minhasDia.map((m) => <LinhaMetaDia key={m.id} meta={{ id: m.id, titulo: m.titulo, indicador: m.indicador, alvo: m.alvo, feito: m.feito, feita: m.batida, link: '/app/metas' }} propria />)}
        </ul>}
    </Card>

    <MinhasMetas org={org} metas={minhas} podeEditar={!!plano.pode_editar} />

    {mentoria.length > 0 && <Card className="mb-6 p-5">
      <h2 className="inline-flex items-center gap-2 text-lg font-semibold"><GraduationCap className="h-5 w-5 text-primary" />Metas da Mentoria</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">Definidas pelo seu mentor. Cada uma batida vale {PONTOS.mentoria} pontos.</p>
      <div className="mt-3 space-y-3">{mentoria.map((m) => <Progresso key={m.id} titulo={m.titulo} sub={`${rotuloIndicador(m.indicador).toLowerCase()} ${m.periodo === 'semana' ? 'por semana' : 'por mês'}`} feito={m.feito} alvo={m.alvo} batida={m.batida} />)}</div>
    </Card>}

    <div className="grid gap-6 lg:grid-cols-2">
      <Historico plano={plano} />
      <Card className="p-5">
        <h2 className="inline-flex items-center gap-2 text-lg font-semibold"><Trophy className="h-5 w-5 text-primary" />Como ganhar pontos</h2>
        <ul className="mt-3 space-y-1 text-sm">
          <li>Meta do plano de hoje cumprida: <b>{PONTOS.meta_dia}</b></li>
          <li>Plano de hoje completo: <b>+{PONTOS.plano_completo}</b></li>
          <li>Meta sua do dia batida: <b>{PONTOS.propria_dia}</b> · da semana ou do mês: <b>{PONTOS.propria}</b></li>
          <li>Meta da Mentoria batida: <b>{PONTOS.mentoria}</b></li>
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">Pontos não se perdem. A sequência conta os dias seguidos com pelo menos uma meta cumprida; sábado e domingo sem meta não quebram.</p>
        <div className="mt-3 flex flex-wrap gap-1.5">{NIVEIS.map((n) => <span key={n.nivel} className={cn('rounded-full border px-2.5 py-0.5 text-xs', plano.nivel?.nivel === n.nivel && 'border-violet-500 bg-violet-500/10 font-semibold text-violet-600 dark:text-violet-300')}>{n.nivel}. {n.nome} · {n.minimo}</span>)}</div>
      </Card>
    </div>
  </>
}

function Progresso({ titulo, sub, feito, alvo, batida }: { titulo: string; sub: string; feito: number; alvo: number; batida: boolean }) {
  return <div>
    <div className="flex justify-between gap-2 text-sm"><span>{titulo} <span className="text-xs text-muted-foreground">· {sub}</span></span>
      <span className="shrink-0 font-semibold tabular-nums">{feito}/{alvo}{batida && <Check className="ml-1 inline h-4 w-4 text-success" aria-label="Batida" />}</span></div>
    <div className="mt-1 h-2 rounded-full bg-muted"><div className={batida ? 'h-2 rounded-full bg-success' : 'h-2 rounded-full bg-primary'} style={{ width: `${percentual(feito, alvo)}%` }} /></div>
  </div>
}

const VAZIA = { titulo: '', indicador: 'oportunidades' as IndicadorPlano, alvo: 3, periodo: 'semana' as PeriodoPlano }

function MinhasMetas({ org, metas, podeEditar }: { org: string; metas: MetaPropria[]; podeEditar: boolean }) {
  const qc = useQueryClient()
  const [form, setForm] = useState<typeof VAZIA | null>(null), [editando, setEditando] = useState<string | null>(null), [salvando, setSalvando] = useState(false)
  async function salvar() {
    if (!form) return
    const titulo = form.titulo.trim() || `${INDICADORES_PLANO[form.indicador]}: ${form.alvo} ${PERIODOS_PLANO[form.periodo]}`
    setSalvando(true)
    try {
      await salvarMetaPropria(org, { ...form, titulo: titulo.slice(0, 80) }, editando ?? undefined)
      toast.success(editando ? 'Meta atualizada.' : 'Meta criada.')
      setForm(null); setEditando(null)
      await qc.invalidateQueries({ queryKey: ['plano-hoje', org] })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  async function encerrar(m: MetaPropria) {
    if (!window.confirm(`Encerrar a meta "${m.titulo}"? Os pontos já ganhos continuam.`)) return
    try { await encerrarMetaPropria(m.id); toast.success('Meta encerrada.'); await qc.invalidateQueries({ queryKey: ['plano-hoje', org] }) } catch (e) { toast.error(mensagemErro(e)) }
  }
  return <Card className="mb-6 p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold">Minhas metas</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Você escolhe o que medir e quanto. O LicitaForce conta sozinho pelo que a empresa faz no app.</p>
      </div>
      {podeEditar && !form && metas.length < 10 && <Button tamanho="sm" onClick={() => { setForm(VAZIA); setEditando(null) }}><Plus className="h-4 w-4" />Nova meta</Button>}
    </div>
    {form && <div className="mt-4 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_7rem_9rem]">
      <Campo rotulo="O que medir" htmlFor="meta-indicador">
        <Select id="meta-indicador" value={form.indicador} onChange={(e) => setForm({ ...form, indicador: e.target.value as IndicadorPlano })}>
          {Object.entries(INDICADORES_PLANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      <Campo rotulo="Quantos" htmlFor="meta-alvo">
        <Input id="meta-alvo" type="number" min={1} max={1000} value={form.alvo} onChange={(e) => setForm({ ...form, alvo: Math.min(1000, Math.max(1, Number(e.target.value) || 1)) })} />
      </Campo>
      <Campo rotulo="Período" htmlFor="meta-periodo">
        <Select id="meta-periodo" value={form.periodo} onChange={(e) => setForm({ ...form, periodo: e.target.value as PeriodoPlano })}>
          {Object.entries(PERIODOS_PLANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      <div className="sm:col-span-3">
        <Campo rotulo="Nome da meta (opcional)" htmlFor="meta-titulo">
          <Input id="meta-titulo" maxLength={80} placeholder={`${INDICADORES_PLANO[form.indicador]}: ${form.alvo} ${PERIODOS_PLANO[form.periodo]}`} value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
        </Campo>
      </div>
      <div className="flex gap-2 sm:col-span-3">
        <Button tamanho="sm" carregando={salvando} onClick={salvar}>{editando ? 'Salvar meta' : 'Criar meta'}</Button>
        <Button tamanho="sm" variante="fantasma" onClick={() => { setForm(null); setEditando(null) }}>Cancelar</Button>
      </div>
    </div>}
    {metas.length === 0 && !form
      ? <p className="mt-4 text-sm text-muted-foreground">{podeEditar ? 'Nenhuma meta sua ainda. Exemplo: decidir 10 oportunidades do Radar por semana.' : 'Nenhuma meta definida pela empresa.'}</p>
      : <div className="mt-4 space-y-4">{metas.map((m) => <div key={m.id} className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><Progresso titulo={m.titulo} sub={`${INDICADORES_PLANO[m.indicador] ?? m.indicador} ${PERIODOS_PLANO[m.periodo]} · ${m.pontos} pontos`} feito={m.feito} alvo={m.alvo} batida={m.batida} /></div>
        {podeEditar && <>
          <Button tamanho="sm" variante="fantasma" aria-label={`Editar a meta ${m.titulo}`} onClick={() => { setForm({ titulo: m.titulo, indicador: m.indicador, alvo: m.alvo, periodo: m.periodo }); setEditando(m.id) }}><Pencil className="h-4 w-4" /></Button>
          <Button tamanho="sm" variante="fantasma" aria-label={`Encerrar a meta ${m.titulo}`} onClick={() => encerrar(m)}><X className="h-4 w-4" /></Button>
        </>}
      </div>)}</div>}
  </Card>
}

function Historico({ plano }: { plano: PlanoHoje }) {
  const hist = plano.historico ?? [], conquistas = plano.conquistas ?? []
  const dias = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(`${plano.dia ?? new Date().toISOString().slice(0, 10)}T12:00:00`)
    d.setDate(d.getDate() - (13 - i))
    const iso = d.toISOString().slice(0, 10)
    return { iso, dia: d, reg: hist.find((h) => h.dia === iso) }
  })
  return <Card className="p-5">
    <h2 className="text-lg font-semibold">Últimos 14 dias</h2>
    <div className="mt-3 grid grid-cols-7 gap-1.5">{dias.map(({ iso, dia, reg }) => {
      const cheio = reg && reg.total > 0 && reg.feitas >= reg.total, algum = reg && reg.feitas > 0
      return <div key={iso} title={reg ? `${reg.feitas} de ${reg.total} metas · ${reg.pontos} pontos` : 'Sem plano'}
        className={cn('flex h-12 flex-col items-center justify-center rounded-lg border text-xs', cheio ? 'border-success/50 bg-success/15' : algum ? 'border-primary/40 bg-primary/10' : 'bg-muted/40 text-muted-foreground')}>
        <span className="text-[10px] uppercase text-muted-foreground">{dia.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</span>
        <span className="font-semibold tabular-nums">{dia.getDate()}</span>
      </div>
    })}</div>
    {conquistas.length > 0 && <>
      <p className="mt-4 text-sm font-medium">Metas batidas</p>
      <ul className="mt-1 divide-y text-sm">{conquistas.map((c) => <li key={`${c.titulo}-${c.dia}`} className="flex justify-between gap-2 py-1.5"><span className="min-w-0 truncate">{c.titulo}</span><span className="shrink-0 tabular-nums text-muted-foreground">+{c.pontos} · {new Date(`${c.dia}T12:00:00`).toLocaleDateString('pt-BR')}</span></li>)}</ul>
    </>}
  </Card>
}
