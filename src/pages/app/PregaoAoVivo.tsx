import { Link } from 'react-router-dom'
import { CheckCircle2, ShieldCheck } from 'lucide-react'
import { conectado, PORTAIS, type Portal } from '@/lib/pregaoAoVivo'
import { CartaoComputadores, LinhaDoTempo, useSessoes } from '@/components/PregaoAoVivo'
import { Badge, CabecalhoPagina, Card, Carregando } from '@/components/ui'
import { formatarDataHora } from '@/lib/format'
import { useRecursos } from '@/hooks/useModulos'
import { idRecursoPortalPregao } from '@/lib/recursosPregaoPortais'

const PASSOS = [
  'Baixe e instale o programa no computador que fica ligado durante a sessão.',
  'Entre com a mesma conta do LicitaForce.',
  'Clique em "Abrir portal" e faça o login no portal você mesmo (senha e captcha são sempre seus).',
  'Para receber avisos do chat e de convocações, mantenha o programa rodando na bandeja e o login ativo. A sala do pregão não precisa estar aberta.',
  'Abra a sala da disputa se quiser acompanhar os lances, as fases dos itens e a sua posição.',
  'Abra Avisos no celular e ative as notificações. Se o PC desligar ou o portal pedir novo login, confira os avisos no portal oficial.',
]

export default function PregaoAoVivo() {
  const q = useSessoes()
  const { estado } = useRecursos()
  const sessoes = q.data ?? []
  const portais = (Object.keys(PORTAIS) as Portal[]).map(id => ({id, ...PORTAIS[id], acesso: estado(idRecursoPortalPregao(id))}))
  const liberados = new Set(portais.filter(p => p.disponivel && p.acesso === 'liberado').map(p => p.id))
  const ativas = sessoes.filter((s) => liberados.has(s.portal) && s.situacao === 'acompanhando' && conectado(s.sinal_em))
  const assistindo = sessoes.filter(s => s.situacao !== 'encerrada' && liberados.has(s.portal))

  return (
    <>
      <CabecalhoPagina titulo="Pregão ao Vivo" descricao="Acompanhe a sala de disputa em tempo real, com a sessão que você abriu no portal, pelo programa instalado no seu computador." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <CartaoComputadores />
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">O que aconteceu nas salas {ativas.length > 0 && <Badge cor="verde" className="ml-2">{ativas.length} ao vivo</Badge>}</h2>
            {q.isLoading ? <Carregando /> : <LinhaDoTempo sessoes={assistindo} vazio="Nenhuma sessão acompanhada agora. Siga os passos ao lado para começar." />}
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Sessões</h2>
            {!sessoes.length ? <p className="text-sm text-muted-foreground">Nenhuma ainda.</p> : (
              <ul className="space-y-2 text-sm">
                {sessoes.map((s) => (
                  <li key={s.id} className="rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{s.titulo ?? s.chave}</span>
                      <Badge cor={!liberados.has(s.portal) ? 'neutro' : s.situacao === 'acompanhando' ? (conectado(s.sinal_em) ? 'verde' : 'amarelo') : s.situacao === 'vigia' ? (Date.parse(s.sinal_em) > Date.now() - 20 * 60_000 ? 'azul' : 'amarelo') : 'neutro'}>
                        {!liberados.has(s.portal) ? 'portal indisponível' : s.situacao === 'acompanhando' ? (conectado(s.sinal_em) ? 'ao vivo' : 'sem sinal') : s.situacao === 'vigia' ? (Date.parse(s.sinal_em) > Date.now() - 20 * 60_000 ? 'vigia do chat' : 'vigia sem leitura') : s.situacao}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{PORTAIS[s.portal]?.nome ?? s.portal}{s.ultimo_evento_em ? ` · último evento ${formatarDataHora(s.ultimo_evento_em)}` : ''}</p>
                    {s.processo_id ? (
                      <Link to={`/app/processos/${s.processo_id}`} className="mt-1 block truncate text-xs font-semibold text-primary">{s.processos?.objeto ?? 'Abrir processo'}</Link>
                    ) : <p className="mt-1 text-xs text-muted-foreground">{s.situacao === 'vigia' ? 'Sem processo ligado: as mensagens do pregoeiro avisam assim mesmo. Cadastre a UASG e o número no processo para guardar no histórico dele.' : 'Sem processo ligado (cadastre a UASG e o número no processo).'}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Como começar</h2>
            <ol className="space-y-2 text-sm">
              {PASSOS.filter((_, i) => liberados.has('comprasgov') || i !== 3).map((p, i) => <li key={i} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{p}</li>)}
            </ol>
            <h3 className="mt-4 text-sm font-medium">Portais da sua conta</h3>
            <ul className="mt-2 space-y-2 text-xs text-muted-foreground">
              {portais.filter(p => p.acesso !== 'oculto').map(p => <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">{p.nome}</span>
                {p.disponivel && p.acesso === 'liberado' ? <span>{p.lances ? 'Acompanha a sala e permite a máquina de lances' : 'Acompanha a sala, sem lances automáticos'}</span> : <Badge cor="amarelo">Em breve</Badge>}
              </li>)}
            </ul>
            {!portais.some(p => p.acesso !== 'oculto') && <p className="mt-2 text-xs text-muted-foreground">Nenhum portal está liberado para esta conta.</p>}
          </Card>
          <Card className="flex gap-3 p-5 text-sm text-muted-foreground">
            <ShieldCheck className="h-5 w-5 shrink-0 text-primary" />
            <p>O programa não guarda a sua senha do portal e não resolve captcha. Ele só lê o que a sala mostra para você e envia os eventos para a sua conta.</p>
          </Card>
        </div>
      </div>
    </>
  )
}
