import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Bot, Check, Play, Sparkles, Target, X } from 'lucide-react'
import { BotaoWhatsapp } from '@/components/BotaoWhatsapp'
import { supabase, mensagemErro } from '@/lib/supabase'
import { Aviso, Badge, Button, Campo, Card, Carregando, Input, Select } from '@/components/ui'
import { formatarDataHora } from '@/lib/format'
import {
  COBRANCAS, INDICADORES, NOMES_COBRANCA, percentualMeta, rotuloIndicador, rotuloPeriodo, textoWhatsapp, usePainelAgente,
  type ConfigAgente, type Indicador, type MensagemAgente, type Meta,
} from '@/lib/mentoria'

/** Aba do master: o assistente do grupo (o que cobra, quando, por onde), as metas e tudo o que ele mandou. */
export function AssistenteMentoria({ grupo, ativoGrupo }: { grupo: string; ativoGrupo: boolean }) {
  const q = usePainelAgente(grupo)
  if (q.isLoading) return <Carregando />
  if (q.isError || !q.data?.config) return <Aviso>Não foi possível carregar o assistente. Se acabou de publicar, aplique a migração 20261204200000_mentoria_agente no Supabase.</Aviso>
  return <div className="space-y-4">
    {!ativoGrupo && <Aviso tipo="info">O grupo está pausado: o assistente só volta a cobrar quando o grupo for reativado.</Aviso>}
    <Configuracao key={q.data.config.grupo_id + q.data.config.updated_at} grupo={grupo} inicial={q.data.config} />
    <Metas grupo={grupo} metas={q.data.metas} />
    <Historico mensagens={q.data.mensagens} />
  </div>
}

function Configuracao({ grupo, inicial }: { grupo: string; inicial: ConfigAgente }) {
  const qc = useQueryClient()
  const [cfg, setCfg] = useState(inicial)
  const [ocupado, setOcupado] = useState(false)
  const mudou = JSON.stringify(cfg) !== JSON.stringify(inicial)
  const mudar = (p: Partial<ConfigAgente>) => setCfg((c) => ({ ...c, ...p }))
  async function salvar() {
    setOcupado(true)
    try {
      const { error } = await supabase.rpc('mentoria_agente_salvar', { p_grupo: grupo, p_cfg: cfg })
      if (error) throw error
      await qc.invalidateQueries({ queryKey: ['mentoria-agente', grupo] }); toast.success('Assistente atualizado.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const [rodando, setRodando] = useState(false)
  async function rodar() {
    setRodando(true)
    try {
      const { data, error } = await supabase.rpc('mentoria_agente_rodar', { p_grupo: grupo })
      if (error) throw error
      const r = data as { mensagens: number; rascunhos: number }
      await qc.invalidateQueries({ queryKey: ['mentoria-agente', grupo] })
      toast.success(r.mensagens ? `O assistente mandou ${r.mensagens} mensagem(ns)${r.rascunhos ? ' (a IA está redigindo)' : ''}. Veja abaixo em "O que o assistente mandou".` : 'Nada a cobrar agora: nenhuma pendência nova (o que já foi cobrado não se repete).')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setRodando(false) }
  }
  return <Card className="space-y-4 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Bot className="h-5 w-5" /></span>
        <div>
          <p className="font-semibold">{cfg.nome} {cfg.ativo ? <Badge cor="verde">Cobrando</Badge> : <Badge cor="amarelo">Desligado</Badge>}</p>
          <p className="text-xs text-muted-foreground">Cobra cada empresa sozinho, sem você precisar aprovar: uma mensagem por dia no horário escolhido, com até 4 pontos, e na hora o que é urgente (disputa e prazo de proposta). Nunca repete a mesma cobrança.</p>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={cfg.ativo} onChange={(e) => mudar({ ativo: e.target.checked })} />Ligado</label>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Campo rotulo="Nome do assistente" htmlFor="ag-nome"><Input id="ag-nome" maxLength={40} value={cfg.nome} onChange={(e) => mudar({ nome: e.target.value })} /></Campo>
      <Campo rotulo="Horário da mensagem do dia" htmlFor="ag-hora"><Select id="ag-hora" value={cfg.hora} onChange={(e) => mudar({ hora: Number(e.target.value) })}>{Array.from({ length: 14 }, (_, i) => i + 7).map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select></Campo>
      <Campo rotulo="Inatividade a partir de" htmlFor="ag-dias"><Select id="ag-dias" value={cfg.dias_inatividade} onChange={(e) => mudar({ dias_inatividade: Number(e.target.value) })}>{[3, 5, 7, 10, 15].map((d) => <option key={d} value={d}>{d} dias sem entrar</option>)}</Select></Campo>
    </div>
    <div>
      <p className="mb-2 text-sm font-semibold">O que ele cobra</p>
      <div className="grid gap-2 sm:grid-cols-2">{COBRANCAS.map((c) => <label key={c.campo} className="flex gap-2 rounded-lg border p-2.5 text-sm">
        <input type="checkbox" className="mt-0.5" checked={!!cfg[c.campo]} onChange={(e) => mudar({ [c.campo]: e.target.checked } as Partial<ConfigAgente>)} />
        <span><span className="font-medium">{c.rotulo}</span><span className="block text-xs text-muted-foreground">{c.ajuda}</span></span>
      </label>)}</div>
    </div>
    <div>
      <p className="mb-2 text-sm font-semibold">Por onde</p>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked disabled />Sino e celular (push)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.canal_whatsapp} onChange={(e) => mudar({ canal_whatsapp: e.target.checked })} />WhatsApp</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.canal_email} onChange={(e) => mudar({ canal_email: e.target.checked })} />E-mail</label>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">WhatsApp e e-mail usam a configuração de Notificações e lembretes. Quem desligou o canal de reserva nas preferências recebe só no sino e no celular.</p>
    </div>
    <label className="flex gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-sm">
      <input type="checkbox" className="mt-0.5" checked={cfg.ia_redigir} onChange={(e) => mudar({ ia_redigir: e.target.checked })} />
      <span><span className="inline-flex items-center gap-1 font-medium"><Sparkles className="h-4 w-4" />A IA escreve as mensagens</span><span className="block text-xs text-muted-foreground">Com a chave da IA cadastrada na Vercel, cada mensagem é reescrita no tom de um mentor, só com os fatos. Sem a chave (ou se a IA falhar), sai o texto pronto, no máximo 30 minutos depois.</span></span>
    </label>
    <div className="flex flex-wrap justify-end gap-2">
      <Button variante="contorno" onClick={rodar} carregando={rodando} disabled={mudou || !inicial.ativo} title={mudou ? 'Salve antes de rodar' : undefined}><Play className="h-4 w-4" />Rodar agora (teste)</Button>
      <Button onClick={salvar} carregando={ocupado} disabled={!mudou}>Salvar assistente</Button>
    </div>
  </Card>
}

function Metas({ grupo, metas }: { grupo: string; metas: Meta[] }) {
  const qc = useQueryClient()
  const [titulo, setTitulo] = useState(''), [indicador, setIndicador] = useState<Indicador>('propostas'), [alvo, setAlvo] = useState(3), [periodo, setPeriodo] = useState<'semana' | 'mes'>('semana')
  const [ocupado, setOcupado] = useState(false)
  const atualizar = () => Promise.all([qc.invalidateQueries({ queryKey: ['mentoria-agente', grupo] }), qc.invalidateQueries({ queryKey: ['mentoria-painel'] })])
  async function criar(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const { error } = await supabase.rpc('mentoria_meta_salvar', { p_grupo: grupo, p_titulo: titulo || `${alvo} ${rotuloIndicador(indicador).toLowerCase()} ${rotuloPeriodo(periodo)}`, p_indicador: indicador, p_alvo: alvo, p_periodo: periodo })
      if (error) throw error
      await atualizar(); setTitulo(''); toast.success('Meta criada e avisada ao grupo.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  async function encerrar(m: Meta) {
    if (!confirm(`Encerrar a meta "${m.titulo}"? O assistente para de cobrá-la.`)) return
    const { error } = await supabase.rpc('mentoria_meta_encerrar', { p_meta: m.id })
    if (error) return toast.error(mensagemErro(error))
    await atualizar()
  }
  return <Card className="space-y-3 p-4">
    <p className="inline-flex items-center gap-2 font-semibold"><Target className="h-4 w-4" />Metas do grupo</p>
    <form onSubmit={criar} className="grid gap-2 sm:grid-cols-[1fr_200px_90px_130px_auto] sm:items-end">
      <Campo rotulo="Nome (opcional)" htmlFor="meta-titulo"><Input id="meta-titulo" maxLength={120} value={titulo} placeholder="Ritmo de propostas" onChange={(e) => setTitulo(e.target.value)} /></Campo>
      <Campo rotulo="O que conta" htmlFor="meta-ind"><Select id="meta-ind" value={indicador} onChange={(e) => setIndicador(e.target.value as Indicador)}>{INDICADORES.map((i) => <option key={i.id} value={i.id}>{i.rotulo}</option>)}</Select></Campo>
      <Campo rotulo="Quantidade" htmlFor="meta-alvo"><Input id="meta-alvo" type="number" min={1} max={1000} value={alvo} onChange={(e) => setAlvo(Math.max(1, Number(e.target.value)))} /></Campo>
      <Campo rotulo="Período" htmlFor="meta-per"><Select id="meta-per" value={periodo} onChange={(e) => setPeriodo(e.target.value as 'semana' | 'mes')}><option value="semana">Por semana</option><option value="mes">Por mês</option></Select></Campo>
      <Button type="submit" carregando={ocupado}>Criar meta</Button>
    </form>
    {!metas.length ? <p className="text-sm text-muted-foreground">Nenhuma meta ativa. Ex.: 3 propostas enviadas por semana.</p> : metas.map((m) => <div key={m.id} className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{m.titulo} <span className="font-normal text-muted-foreground">· {m.alvo} {rotuloIndicador(m.indicador).toLowerCase()} {rotuloPeriodo(m.periodo)}</span></p>
        <Button tamanho="sm" variante="fantasma" onClick={() => encerrar(m)}><X className="h-4 w-4" />Encerrar</Button>
      </div>
      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">{(m.empresas ?? []).map((e) => <div key={e.org_id} className="text-xs">
        <div className="flex justify-between"><span className="truncate">{e.nome}</span><span className="tabular-nums">{e.feito}/{m.alvo}{e.feito >= m.alvo && <Check className="ml-1 inline h-3.5 w-3.5 text-success" />}</span></div>
        <div className="mt-0.5 h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${percentualMeta(e.feito, m.alvo)}%` }} /></div>
      </div>)}</div>
    </div>)}
  </Card>
}

function Historico({ mensagens }: { mensagens: MensagemAgente[] }) {
  return <Card className="p-4">
    <p className="font-semibold">O que o assistente mandou</p>
    {!mensagens.length ? <p className="mt-2 text-sm text-muted-foreground">Nada ainda. A primeira rodada sai no horário escolhido (ou na hora, se houver disputa ou prazo urgente).</p> : <ul className="mt-3 divide-y">
      {mensagens.map((m) => <li key={m.id} className="py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{m.empresa}</span><span>{formatarDataHora(m.criada_em)}</span>
          {m.status === 'rascunho' ? <Badge cor="amarelo">Com a IA</Badge> : m.lida ? <Badge cor="verde">Lida</Badge> : <Badge>Não lida</Badge>}
          {m.ia && <Badge cor="azul">Escrita pela IA</Badge>}
          {m.itens.map((i, k) => <span key={k} className="rounded bg-muted px-1.5">{NOMES_COBRANCA[i.chave] ?? i.chave}</span>)}
        </div>
        <p className="mt-1 font-medium">{m.titulo}</p>
        <p className="whitespace-pre-wrap text-muted-foreground">{m.texto}</p>
        {m.status === 'enviada' && <div className="mt-1.5"><BotaoWhatsapp mensagem={textoWhatsapp(m.titulo, m.texto)} rotulo={`Mandar no grupo da ${m.empresa}`} /></div>}
      </li>)}
    </ul>}
  </Card>
}
