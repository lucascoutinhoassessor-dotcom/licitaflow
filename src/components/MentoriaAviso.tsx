import { Link } from 'react-router-dom'
import { CalendarClock, ExternalLink, Lightbulb, Megaphone, Radar, Target } from 'lucide-react'
import { Badge, Button, Card } from '@/components/ui'
import { formatarDataHora, formatarMoeda } from '@/lib/format'
import { rotuloTipo, type AvisoMentoria } from '@/lib/mentoria'
import { cn } from '@/lib/utils'

const ICONES = { oportunidade: Radar, dica: Lightbulb, meta: Target, mensagem: Megaphone }

/** Um aviso do mentor: oportunidade (com órgão, valor e data da disputa), dica, meta ou mensagem. */
export function CartaoAvisoMentoria({ aviso, rodape, destacado }: { aviso: AvisoMentoria; rodape?: React.ReactNode; destacado?: boolean }) {
  const Icone = ICONES[aviso.tipo] ?? Megaphone
  const d = aviso.dados ?? {}
  const interno = aviso.link.startsWith('/')
  return (
    <Card id={aviso.id} className={cn('scroll-mt-24 p-4', destacado && 'ring-2 ring-primary')}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icone className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge cor={aviso.tipo === 'oportunidade' ? 'verde' : aviso.tipo === 'meta' ? 'amarelo' : 'azul'}>{rotuloTipo(aviso.tipo)}</Badge>
            <span>{formatarDataHora(aviso.criado_em)}</span>
          </div>
          <p className="mt-1 break-words font-semibold">{aviso.titulo}</p>
          {aviso.tipo === 'oportunidade' && (d.orgao || d.valor || d.abertura) && (
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {d.orgao && <span className="uppercase">{d.orgao}{d.cidade ? ` · ${d.cidade}/${d.uf ?? ''}` : ''}</span>}
              {d.valor ? <span className="font-medium text-foreground">{formatarMoeda(d.valor)}</span> : null}
              {d.abertura && <span className="inline-flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" />Propostas até {formatarDataHora(d.abertura)}</span>}
            </div>
          )}
          {aviso.texto && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{aviso.texto}</p>}
          {aviso.link && (
            <div className="mt-3">
              {interno
                ? <Link to={aviso.link}><Button tamanho="sm" variante={aviso.tipo === 'oportunidade' ? 'primario' : 'contorno'}>{aviso.tipo === 'oportunidade' ? 'Ver o edital' : 'Abrir'}</Button></Link>
                : <a href={aviso.link} target="_blank" rel="noopener noreferrer"><Button tamanho="sm" variante="contorno"><ExternalLink className="h-4 w-4" />Abrir link</Button></a>}
            </div>
          )}
          {rodape}
        </div>
      </div>
    </Card>
  )
}
