import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { GraduationCap } from 'lucide-react'
import { Aviso, CabecalhoPagina, Card, Carregando, Vazio } from '@/components/ui'
import { CartaoAvisoMentoria } from '@/components/MentoriaAviso'
import { useOrg } from '@/providers/OrgProvider'
import { formatarMoeda } from '@/lib/format'
import { taxaVitoria, useMinhaMentoria, type GrupoMentorado } from '@/lib/mentoria'

/** Área do mentorado: avisos do mentor (oportunidades, dicas, metas) e o próprio desempenho comparado à média do grupo. */
export default function Mentoria() {
  const { org } = useOrg()
  const q = useMinhaMentoria(org?.id)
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
    <div className="space-y-8">{grupos.map((g) => <Grupo key={g.id} grupo={g} alvo={alvo} />)}</div>
  </>
}

function Grupo({ grupo, alvo }: { grupo: GrupoMentorado; alvo: string }) {
  return <section className="space-y-4">
    <div>
      <h2 className="text-lg font-bold">{grupo.nome}</h2>
      <p className="text-sm text-muted-foreground">Mentor: {grupo.mentor}{grupo.descricao ? ` · ${grupo.descricao}` : ''}</p>
    </div>
    {grupo.eu && <Desempenho grupo={grupo} />}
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
