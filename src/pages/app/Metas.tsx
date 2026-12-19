// Metas e pontos: Plano de hoje, metas próprias (o cliente cria), metas da Mentoria, nível, sequência e histórico.
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check, GraduationCap, Pencil, Plus, Target, Trash2, Trophy, X } from 'lucide-react'
import { Aviso, Badge, Button, CabecalhoPagina, Campo, Card, Carregando, Input, Select } from '@/components/ui'
import { LinhaMetaDia, ResumoNivel } from '@/components/PlanoDeHoje'
import { mensagemErro, supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useOrg } from '@/providers/OrgProvider'
import { rotuloIndicador } from '@/lib/mentoria'
import {
  ehValor, encerrarMetaPropria, excluirRegistro, FONTES_PLANO, formatarMeta, INDICADORES_PLANO, NIVEIS, percentual, PERIODOS_PLANO, PONTOS,
  podeMudarMeta, podeRegistrar, REGRAS_PLANO, registrarManual, salvarMetaPropria, usePlanoHoje,
  type FontePlano, type FormMeta, type IndicadorPlano, type MetaPropria, type PeriodoPlano, type PlanoHoje, type RegraPlano,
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

    <MinhasMetas org={org} plano={plano} />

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
          <li>Meta da equipe batida: do dia <b>{PONTOS.propria_dia}</b> · da semana ou do mês <b>{PONTOS.propria}</b> · do trimestre <b>{PONTOS.propria_trimestre}</b> · do ano <b>{PONTOS.propria_ano}</b></li>
          <li>Meta da Mentoria batida: <b>{PONTOS.mentoria}</b></li>
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">Pontos não se perdem. A sequência conta os dias seguidos com pelo menos uma meta cumprida; sábado e domingo sem meta não quebram.</p>
        <div className="mt-3 flex flex-wrap gap-1.5">{NIVEIS.map((n) => <span key={n.nivel} className={cn('rounded-full border px-2.5 py-0.5 text-xs', plano.nivel?.nivel === n.nivel && 'border-violet-500 bg-violet-500/10 font-semibold text-violet-600 dark:text-violet-300')}>{n.nivel}. {n.nome} · {n.minimo}</span>)}</div>
      </Card>
    </div>
  </>
}

function Progresso({ titulo, sub, feito, alvo, batida, unidade }: { titulo: string; sub: string; feito: number; alvo: number; batida: boolean; unidade?: string }) {
  return <div>
    <div className="flex justify-between gap-2 text-sm"><span>{titulo} <span className="text-xs text-muted-foreground">· {sub}</span></span>
      <span className="shrink-0 font-semibold tabular-nums">{unidade ? `${formatarMeta(feito, unidade)} de ${formatarMeta(alvo, unidade)}` : `${feito}/${alvo}`}{batida && <Check className="ml-1 inline h-4 w-4 text-success" aria-label="Batida" />}</span></div>
    <div className="mt-1 h-2 rounded-full bg-muted"><div className={batida ? 'h-2 rounded-full bg-success' : 'h-2 rounded-full bg-primary'} style={{ width: `${percentual(feito, alvo)}%` }} /></div>
  </div>
}

const VAZIA: FormMeta = { titulo: '', indicador: 'oportunidades', alvo: 3, periodo: 'semana', responsavel: null, fonte: 'automatica', regra: 'responsavel' }

function MinhasMetas({ org, plano }: { org: string; plano: PlanoHoje }) {
  const qc = useQueryClient()
  const metas = plano.minhas ?? [], podeEditar = !!plano.pode_editar, membros = plano.membros ?? []
  const [form, setForm] = useState<FormMeta | null>(null), [editando, setEditando] = useState<string | null>(null), [salvando, setSalvando] = useState(false)
  const [registrando, setRegistrando] = useState<string | null>(null)
  const atualizar = () => qc.invalidateQueries({ queryKey: ['plano-hoje', org] })
  const unidadeForm = form && ehValor(form.indicador) ? 'reais' : 'quantidade'
  function sugestao(f: FormMeta) {
    const alvo = ehValor(f.indicador) ? formatarMeta(f.alvo, 'reais') : String(f.alvo)
    return `${INDICADORES_PLANO[f.indicador]}: ${alvo} ${PERIODOS_PLANO[f.periodo]}`
  }
  async function salvar() {
    if (!form) return
    const titulo = form.titulo.trim() || sugestao(form)
    setSalvando(true)
    try {
      await salvarMetaPropria(org, { ...form, titulo: titulo.slice(0, 80), fonte: form.indicador === 'livre' ? 'manual' : form.fonte }, editando ?? undefined)
      toast.success(editando ? 'Meta atualizada.' : 'Meta criada.')
      setForm(null); setEditando(null)
      await atualizar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  async function encerrar(m: MetaPropria) {
    if (!window.confirm(`Encerrar a meta "${m.titulo}"? Os pontos já ganhos continuam.`)) return
    try { await encerrarMetaPropria(m.id); toast.success('Meta encerrada.'); await atualizar() } catch (e) { toast.error(mensagemErro(e)) }
  }
  const nomeDe = (id?: string | null) => (id ? (id === plano.eu ? 'Você' : membros.find((x) => x.id === id)?.nome ?? 'Colaborador') : 'Empresa toda')
  return <Card className="mb-6 p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold">Metas da equipe</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {plano.pode_atribuir ? 'Defina metas para a empresa toda ou para cada colaborador.' : 'Metas da empresa e as suas.'} O LicitaForce conta sozinho pelo que é feito no app; registros à mão aparecem marcados como manuais e nada é contado duas vezes.
        </p>
      </div>
      {podeEditar && !form && metas.length < 40 && <Button tamanho="sm" onClick={() => { setForm({ ...VAZIA, responsavel: plano.pode_atribuir ? null : plano.eu ?? null }); setEditando(null) }}><Plus className="h-4 w-4" />Nova meta</Button>}
    </div>
    {form && <div className="mt-4 grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_9rem_9rem]">
      <Campo rotulo="O que medir" htmlFor="meta-indicador">
        <Select id="meta-indicador" value={form.indicador} onChange={(e) => {
          const indicador = e.target.value as IndicadorPlano
          setForm({ ...form, indicador, alvo: ehValor(indicador) ? Math.max(form.alvo, 1000) : Math.min(form.alvo, 10000), fonte: indicador === 'livre' ? 'manual' : form.fonte === 'manual' ? 'automatica' : form.fonte })
        }}>
          {Object.entries(INDICADORES_PLANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      <Campo rotulo={unidadeForm === 'reais' ? 'Alvo (R$)' : 'Quantos'} htmlFor="meta-alvo">
        <Input id="meta-alvo" type="number" min={1} max={unidadeForm === 'reais' ? 2000000000 : 10000} value={form.alvo}
          onChange={(e) => setForm({ ...form, alvo: Math.min(unidadeForm === 'reais' ? 2000000000 : 10000, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
      </Campo>
      <Campo rotulo="Período" htmlFor="meta-periodo">
        <Select id="meta-periodo" value={form.periodo} onChange={(e) => setForm({ ...form, periodo: e.target.value as PeriodoPlano })}>
          {Object.entries(PERIODOS_PLANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      <Campo rotulo="Responsável" htmlFor="meta-responsavel">
        <Select id="meta-responsavel" value={form.responsavel ?? ''} onChange={(e) => setForm({ ...form, responsavel: e.target.value || null })}>
          <option value="">Empresa toda</option>
          {(plano.pode_atribuir ? membros : membros.filter((x) => x.id === plano.eu)).map((x) => <option key={x.id} value={x.id}>{x.id === plano.eu ? `${x.nome} (você)` : x.nome}</option>)}
        </Select>
      </Campo>
      <Campo rotulo="Regra de contagem" htmlFor="meta-regra">
        <Select id="meta-regra" disabled={!form.responsavel} value={form.responsavel ? form.regra : 'equipe'} onChange={(e) => setForm({ ...form, regra: e.target.value as RegraPlano })}>
          {Object.entries(REGRAS_PLANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      <Campo rotulo="Fonte" htmlFor="meta-fonte">
        <Select id="meta-fonte" disabled={form.indicador === 'livre'} value={form.indicador === 'livre' ? 'manual' : form.fonte} onChange={(e) => setForm({ ...form, fonte: e.target.value as FontePlano })}>
          {Object.entries(FONTES_PLANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      {form.indicador === 'valor_ganho' && <p className="text-xs text-muted-foreground sm:col-span-3">Conta o valor adjudicado dos processos que chegaram a homologado ou concluído (o proposto, se o adjudicado não foi preenchido). O valor estimado nunca entra aqui.</p>}
      {form.indicador === 'valor_disputado' && <p className="text-xs text-muted-foreground sm:col-span-3">Conta o valor estimado dos editais em que a proposta foi enviada. Não é valor ganho.</p>}
      <div className="sm:col-span-3">
        <Campo rotulo="Nome da meta (opcional)" htmlFor="meta-titulo">
          <Input id="meta-titulo" maxLength={80} placeholder={sugestao(form)} value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
        </Campo>
      </div>
      <div className="flex gap-2 sm:col-span-3">
        <Button tamanho="sm" carregando={salvando} onClick={salvar}>{editando ? 'Salvar meta' : 'Criar meta'}</Button>
        <Button tamanho="sm" variante="fantasma" onClick={() => { setForm(null); setEditando(null) }}>Cancelar</Button>
      </div>
    </div>}
    {metas.length === 0 && !form
      ? <p className="mt-4 text-sm text-muted-foreground">{podeEditar ? 'Nenhuma meta ainda. Exemplo: decidir 10 oportunidades do Radar por semana.' : 'Nenhuma meta definida pela empresa.'}</p>
      : <div className="mt-4 space-y-4">{metas.map((m) => {
        const unidade = m.unidade ?? (ehValor(m.indicador) ? 'reais' : 'quantidade'), fonte = m.fonte ?? 'automatica'
        const regs = (plano.registros ?? []).filter((r) => r.meta_id === m.id)
        return <div key={m.id} className="rounded-xl border p-3">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Progresso titulo={m.titulo} unidade={unidade} feito={m.realizado ?? m.feito} alvo={m.alvo} batida={m.batida}
                sub={`${INDICADORES_PLANO[m.indicador] ?? m.indicador} ${PERIODOS_PLANO[m.periodo] ?? ''} · ${m.pontos} pontos`} />
            </div>
            {podeMudarMeta(plano, m) && <>
              <Button tamanho="sm" variante="fantasma" aria-label={`Editar a meta ${m.titulo}`} onClick={() => { setForm({ titulo: m.titulo, indicador: m.indicador, alvo: m.alvo, periodo: m.periodo, responsavel: m.responsavel_id ?? null, fonte, regra: m.regra === 'equipe' && m.responsavel_id ? 'equipe' : 'responsavel' }); setEditando(m.id) }}><Pencil className="h-4 w-4" /></Button>
              <Button tamanho="sm" variante="fantasma" aria-label={`Encerrar a meta ${m.titulo}`} onClick={() => encerrar(m)}><X className="h-4 w-4" /></Button>
            </>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            <Badge cor={m.responsavel_id ? 'azul' : 'neutro'}>{m.responsavel_id ? (m.responsavel_id === plano.eu ? 'Você' : m.responsavel ?? nomeDe(m.responsavel_id)) : 'Empresa toda'}</Badge>
            {m.responsavel_id && <Badge>{REGRAS_PLANO[m.regra ?? 'responsavel']}</Badge>}
            {fonte !== 'manual' && <Badge cor="verde">App: {formatarMeta(m.auto ?? 0, unidade)}</Badge>}
            {fonte !== 'automatica' && <Badge cor="amarelo">Manual: {formatarMeta(m.manual ?? 0, unidade)}</Badge>}
            {(m.repetidos ?? 0) > 0 && <span className="text-muted-foreground">{m.repetidos} registro(s) manual(is) ignorado(s): o app já contou</span>}
            {podeRegistrar(plano, m) && registrando !== m.id && <Button tamanho="sm" variante="contorno" className="ml-auto h-7" onClick={() => setRegistrando(m.id)}><Plus className="h-3.5 w-3.5" />Registrar manual</Button>}
          </div>
          {registrando === m.id && <FormRegistro org={org} meta={m} unidade={unidade} fechar={() => setRegistrando(null)} salvo={atualizar} />}
          {regs.length > 0 && <ul className="mt-2 divide-y text-xs">{regs.slice(0, 5).map((r) => <li key={r.id} className="flex items-center gap-2 py-1.5">
            <Badge cor="amarelo">manual</Badge>
            <span className="min-w-0 flex-1 truncate">{r.descricao}{r.quem ? ` · ${r.quem}` : ''}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">+{formatarMeta(r.quantidade, unidade)} · {new Date(`${r.dia}T12:00:00`).toLocaleDateString('pt-BR')}</span>
            {r.pode_excluir && <button className="text-muted-foreground hover:text-destructive" aria-label={`Excluir o registro ${r.descricao}`} onClick={async () => {
              if (!window.confirm('Excluir este registro manual?')) return
              try { await excluirRegistro(r.id); toast.success('Registro excluído.'); await atualizar() } catch (e) { toast.error(mensagemErro(e)) }
            }}><Trash2 className="h-3.5 w-3.5" /></button>}
          </li>)}</ul>}
        </div>
      })}</div>}
  </Card>
}

function FormRegistro({ org, meta, unidade, fechar, salvo }: { org: string; meta: MetaPropria; unidade: string; fechar: () => void; salvo: () => Promise<unknown> }) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  const [qtd, setQtd] = useState(1), [descricao, setDescricao] = useState(''), [dia, setDia] = useState(hoje), [processo, setProcesso] = useState(''), [salvando, setSalvando] = useState(false)
  const processos = useQuery({
    queryKey: ['processos-registro', org], staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('processos').select('id,objeto').eq('org_id', org).order('created_at', { ascending: false }).limit(100)
      if (error) throw error
      return (data ?? []) as { id: string; objeto: string }[]
    },
  })
  async function salvar() {
    if (descricao.trim().length < 3) { toast.error('Descreva o que foi feito.'); return }
    setSalvando(true)
    try {
      await registrarManual(meta.id, { quantidade: qtd, descricao: descricao.trim(), dia, processo: processo || null })
      toast.success('Registro manual salvo.')
      fechar(); await salvo()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  return <div className="mt-3 grid gap-2 rounded-lg bg-muted/40 p-3 sm:grid-cols-[8rem_1fr_9rem]">
    <Campo rotulo={unidade === 'reais' ? 'Valor (R$)' : 'Quantidade'} htmlFor={`reg-qtd-${meta.id}`}>
      <Input id={`reg-qtd-${meta.id}`} type="number" min={unidade === 'reais' ? 0.01 : 1} step={unidade === 'reais' ? 0.01 : 1} value={qtd} onChange={(e) => setQtd(Number(e.target.value) || 0)} />
    </Campo>
    <Campo rotulo="O que foi feito" htmlFor={`reg-desc-${meta.id}`}>
      <Input id={`reg-desc-${meta.id}`} maxLength={200} placeholder="Ex.: proposta enviada no pregão presencial" value={descricao} onChange={(e) => setDescricao(e.target.value)} />
    </Campo>
    <Campo rotulo="Data" htmlFor={`reg-dia-${meta.id}`}>
      <Input id={`reg-dia-${meta.id}`} type="date" max={hoje} value={dia} onChange={(e) => setDia(e.target.value)} />
    </Campo>
    <div className="sm:col-span-3">
      <Campo rotulo="Processo (opcional, evita contar duas vezes)" htmlFor={`reg-proc-${meta.id}`}>
        <Select id={`reg-proc-${meta.id}`} value={processo} onChange={(e) => setProcesso(e.target.value)}>
          <option value="">Sem processo</option>
          {(processos.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.objeto.slice(0, 90)}</option>)}
        </Select>
      </Campo>
    </div>
    <div className="flex gap-2 sm:col-span-3">
      <Button tamanho="sm" carregando={salvando} onClick={salvar}>Salvar registro</Button>
      <Button tamanho="sm" variante="fantasma" onClick={fechar}>Cancelar</Button>
    </div>
  </div>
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
