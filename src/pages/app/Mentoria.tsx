import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Bot, Check, GraduationCap, MessageCircle, Target } from 'lucide-react'
import { Aviso, Button, CabecalhoPagina, Card, Carregando, Vazio } from '@/components/ui'
import { CartaoAvisoMentoria } from '@/components/MentoriaAviso'
import { useOrg } from '@/providers/OrgProvider'
import { formatarDataHora, formatarMoeda } from '@/lib/format'
import { percentualMeta, rotuloIndicador, rotuloPeriodo, taxaVitoria, useMensagensAssistente, useConvitesWhatsapp, useMinhaMentoria, useMinhasMetas, type GrupoMentorado, type Meta } from '@/lib/mentoria'

/** Área do mentorado: avisos do mentor (oportunidades, dicas, metas) e o próprio desempenho comparado à média do grupo. */
export default function Mentoria() {
  const { org } = useOrg()
  const q = useMinhaMentoria(org?.id)
  const metas = useMinhasMetas(org?.id)
  const assistente = useMensagensAssistente(org?.id)
  const convites = useConvitesWhatsapp({ org: org?.id })
  const { hash } = useLocation()
  const alvo = hash.slice(1)
  // Notificação do sino abre /app/mentoria#<aviso>: rola até o aviso.
  useEffect(() => { if (alvo && q.isSuccess) document.getElementById(alvo)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, [alvo, q.isSuccess])

  if (q.isLoading) return <Carregando />
  if (q.isError) return <Aviso>Não foi possível carregar a mentoria agora. Tente de novo em instantes.</Aviso>
  const grupos = q.data ?? []
  if (!grupos.length) return <Vazio icone={GraduationCap} titulo="Você ainda não está em um grupo de mentoria" texto="Quando o seu mentor incluir a sua empresa num grupo, os avisos de oportunidades, dicas e metas aparecem aqui e no sino." />
  return <>
    <CabecalhoPagina titulo="Mentoria" descricao="Oportunidades, dicas e metas enviadas pelo seu mentor, e como está o seu desempenho no grupo." />
    <div className="space-y-8">{grupos.map((g) => <Grupo key={g.id} grupo={g} alvo={alvo} metas={(metas.data ?? []).filter((m) => m.grupo_id === g.id)} mensagens={(assistente.data ?? []).filter((m) => m.grupo_id === g.id)} convite={convites.data?.find((c) => c.grupo_id === g.id)?.whatsapp_convite} />)}</div>
  </>
}

type MsgAssistente = { id: string; titulo: string; texto: string; enviada_em: string }
function Grupo({ grupo, alvo, metas, mensagens, convite }: { grupo: GrupoMentorado; alvo: string; metas: Meta[]; mensagens: MsgAssistente[]; convite?: string }) {
  return <section className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-bold">{grupo.nome}</h2>
        <p className="text-sm text-muted-foreground">Mentor: {grupo.mentor}{grupo.descricao ? ` · ${grupo.descricao}` : ''}</p>
      </div>
      {convite && <a href={convite} target="_blank" rel="noopener noreferrer"><Button tamanho="sm"><MessageCircle className="h-4 w-4" />Entrar no grupo do WhatsApp</Button></a>}
    </div>
    {grupo.eu && <Desempenho grupo={grupo} />}
    {metas.length > 0 && <Metas metas={metas} />}
    {mensagens.length > 0 && <Assistente mensagens={mensagens} />}
    <div className="space-y-3">
      {grupo.avisos.length ? grupo.avisos.map((a) => <CartaoAvisoMentoria key={a.id} aviso={a} destacado={a.id === alvo} />)
        : <Card className="p-6 text-center text-sm text-muted-foreground">O mentor ainda não mandou avisos neste grupo.</Card>}
    </div>
  </section>
}

function Desempenho({ grupo }: { grupo: GrupoMentorado }) {
  const eu = grupo.eu!, media = grupo.media
  const vitoria = taxaVitoria(eu)
  const itens: [string, string, string | null][] = [
    ['Processos novos', String(eu.processos), media ? String(media.processos) : null],
    ['Oportunidades do mentor aproveitadas', `${eu.aproveitadas} de ${eu.oportunidades}`, media ? String(media.aproveitadas) : null],
    ['Vitórias', `${eu.ganhos}${vitoria !== null ? ` (${vitoria}%)` : ''}`, media ? String(media.ganhos) : null],
    ['Valor ganho', formatarMoeda(Number(eu.valor_ganho)), media ? formatarMoeda(Number(media.valor_ganho)) : null],
  ]
  return <Card className="p-4">
    <p className="font-semibold">Seu desempenho desde que entrou no grupo</p>
    <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {itens.map(([r, v, m]) => <div key={r} className="rounded-lg bg-muted/50 p-3">
        <p className="text-xs text-muted-foreground">{r}</p>
        <p className="text-lg font-bold tabular-nums">{v}</p>
        {m !== null && (media?.participantes ?? 0) > 1 && <p className="text-[11px] text-muted-foreground">média do grupo: {m}</p>}
      </div>)}
    </div>
  </Card>
}

function Metas({ metas }: { metas: Meta[] }) {
  return <Card className="p-4">
    <p className="inline-flex items-center gap-2 font-semibold"><Target className="h-4 w-4" />Suas metas</p>
    <div className="mt-3 space-y-3">{metas.map((m) => {
      const feito = m.feito ?? 0, batida = feito >= m.alvo
      return <div key={m.id}>
        <div className="flex justify-between gap-2 text-sm"><span>{m.titulo} <span className="text-xs text-muted-foreground">· {rotuloIndicador(m.indicador).toLowerCase()} {rotuloPeriodo(m.periodo)}</span></span>
          <span className="shrink-0 font-semibold tabular-nums">{feito}/{m.alvo}{batida && <Check className="ml-1 inline h-4 w-4 text-success" />}</span></div>
        <div className="mt-1 h-2 rounded-full bg-muted"><div className={batida ? 'h-2 rounded-full bg-success' : 'h-2 rounded-full bg-primary'} style={{ width: `${percentualMeta(feito, m.alvo)}%` }} /></div>
      </div>
    })}</div>
  </Card>
}

function Assistente({ mensagens }: { mensagens: MsgAssistente[] }) {
  return <Card className="p-4">
    <p className="inline-flex items-center gap-2 font-semibold"><Bot className="h-4 w-4" />Assistente do grupo</p>
    <ul className="mt-2 divide-y">{mensagens.slice(0, 5).map((m) => <li key={m.id} className="py-2 text-sm">
      <p className="text-xs text-muted-foreground">{formatarDataHora(m.enviada_em)}</p>
      <p className="font-medium">{m.titulo}</p>
      <p className="whitespace-pre-wrap text-muted-foreground">{m.texto}</p>
    </li>)}</ul>
  </Card>
}
