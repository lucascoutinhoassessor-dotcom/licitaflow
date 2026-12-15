import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { espelharBarra, fecharNotificacoesLidas } from '@/lib/sinoSincronia'
import { useQueryClient } from '@tanstack/react-query'
import * as Popover from '@radix-ui/react-popover'
import { Bell, Check, CheckCheck, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { mensagemErro } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'
import { useOrg } from '@/providers/OrgProvider'
import { useAuth } from '@/providers/AuthProvider'
import {useCentralNotificacoes} from '@/hooks/useCentralNotificacoes'
import {CHAVE_NOTIFICACOES,lerNotificacoes,destinoNotificacao,type NotificacaoCentral} from '@/lib/centralNotificacoes'
import {ativarPush,estadoPush,precisaInstalar,type EstadoPush} from '@/lib/push'
import { noAppNativo } from '@/lib/pwa'
import {abrirAjustesNotificacoesDoApp, estadoNotificacoesDoApp, sincronizarSinoDoApp, type EstadoNotificacoesAndroid} from '@/lib/appNativo'

type ItemSino = NotificacaoCentral

/** Número no ícone do app instalado e, quando tudo foi lido, limpa as notificações da bandeja do aparelho. */
function sincronizarAparelho(n: number) {
  // O worker serializa push e leituras para uma atualização antiga não repor o badge.
  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ tipo: 'sincronizar-badge', naoLidas: n })
    return
  }
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  try {
    if (n > 0) void nav.setAppBadge?.(n).catch(() => undefined)
    else void nav.clearAppBadge?.().catch(() => undefined)
  } catch { /* sem suporte */ }
  if (n === 0 && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistration().then((reg) => reg?.getNotifications())
      .then((lista) => lista?.forEach((x) => x.close())).catch(() => undefined)
  }
}

/** Fecha na barra do celular as notificações que levam às telas dos itens lidos: o número do ícone desce junto. */
const fecharNaBarra=fecharNotificacoesLidas

const linkInterno = destinoNotificacao
const botaoIcone = 'relative inline-flex h-10 w-10 items-center justify-center rounded-lg text-sidebar-foreground/85 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 data-[state=open]:bg-white/10'
const avisoAndroid: Record<EstadoNotificacoesAndroid, string> = {
  bloqueado: 'As notificações do LicitaForce estão bloqueadas nas configurações do Android. Os avisos continuam no sino.',
  indisponivel: 'O serviço de notificações do app está indisponível. Seus avisos continuam no sino.',
  aguardando: 'O app ainda não conseguiu se conectar ao serviço de notificações. Confira a internet e abra o app novamente.',
  permitido: 'Notificações do Android permitidas. O número no ícone depende das configurações do aparelho.',
  'app-antigo': 'Para conferir o estado das notificações neste app, atualize o LicitaForce. Você também pode conferir as permissões em Configurações → Apps → LicitaForce → Notificações.',
}
const botaoAcao = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 text-xs font-medium text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 disabled:opacity-50'

/** Sino da barra superior: avisos do LicitaForce e mensagens das IAs, com "Marcar como lido". */
export default function SinoAvisos() {
  const {org,organizacoes}=useOrg()
  const {user}=useAuth()
  const qc = useQueryClient()
  const q = useCentralNotificacoes(1,true)
  const [aberto, setAberto] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const itens = q.data?.itens ?? []
  // Sem push neste aparelho, o aviso chega no sino mas nunca na barra nem no ícone: o sino mostra e deixa ativar.
  const [push, setPush] = useState<EstadoPush | null>(null)
  const [ativando, setAtivando] = useState(false)
  const [android, setAndroid] = useState<EstadoNotificacoesAndroid | null>(null)
  useEffect(() => {
    if (!aberto) return
    let atual = true
    const conferir = () => {
      const estado = estadoNotificacoesDoApp()
      setAndroid(estado)
      if (estado) setPush(null)
      else void estadoPush().then((p) => { if (atual) setPush(p) }).catch(() => { if (atual) setPush(null) })
    }
    conferir()
    window.addEventListener('lf-app-token', conferir)
    window.addEventListener('focus', conferir)
    return () => {
      atual = false
      window.removeEventListener('lf-app-token', conferir)
      window.removeEventListener('focus', conferir)
    }
  }, [aberto])
  async function ativar() {
    setAtivando(true)
    try {
      const e = await ativarPush()
      setPush(e)
      if (e === 'ativo') toast.success('Notificações ativadas neste aparelho.')
      else if (e === 'negado') toast.error('As notificações do LicitaForce estão bloqueadas neste aparelho. Libere em Configurações → Apps → LicitaForce → Notificações (ou nas permissões do site no navegador) e toque em Ativar de novo.', { duration: 15000 })
    } catch (e) {
      toast.error(`Não foi possível ativar as notificações: ${mensagemErro(e)}`)
    } finally { setAtivando(false) }
  }
  const n = q.data?.naoLidas ?? 0

  useEffect(() => {
    if (!q.isSuccess || !org || !user) return
    sincronizarSinoDoApp({ org: org.id, usuario: user.id, nome: org.nome, naoLidas: n, consultadoEm: q.data?.consultadoEm ?? 0, orgUnica: organizacoes.length === 1 })
  }, [q.isSuccess, q.data?.consultadoEm, org, user, n, organizacoes.length])

  // Só o PWA espelha a barra. O sino tem escopo de organização; o Android nativo recebe avisos da conta toda.
  useEffect(() => {
    if (!q.isSuccess || noAppNativo()) return
    sincronizarAparelho(n)
    espelharBarra(itens, n, q.dataUpdatedAt)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, q.isSuccess, q.dataUpdatedAt])

  // O push de um comunicado identifica o aviso. Um destino genérico nunca lê outros avisos da mesma tela.
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const tratado = useRef<string | null>(null)
  useEffect(() => {
    const p = new URLSearchParams(search)
    if (p.get('de') !== 'push' || !q.isSuccess||!org) return
    const chave = pathname + search
    if (tratado.current === chave) return
    tratado.current = chave
    const aviso=p.get('aviso')
    p.delete('de')
    p.delete('aviso')
    navigate({ pathname, search: p.toString() ? `?${p}` : '' }, { replace: true })
    if(aviso&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(aviso)){
      void lerNotificacoes(org.id,[{tipo:'aviso',id:aviso}]).then(()=>qc.invalidateQueries({queryKey:CHAVE_NOTIFICACOES})).catch(e=>toast.error(mensagemErro(e)))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, search, q.isSuccess,org?.id])

  async function marcar(lista: ItemSino[],todas=false) {
    if ((!lista.length&&!todas)||!org) return
    setOcupado(true)
    try {
      await lerNotificacoes(org.id,lista,todas)
      fecharNaBarra(lista)
      await qc.invalidateQueries({ queryKey: CHAVE_NOTIFICACOES })
    } catch (e) {
      toast.error(mensagemErro(e))
    } finally {
      setOcupado(false)
    }
  }

  return (
    <Popover.Root open={aberto} onOpenChange={setAberto}>
      <Popover.Trigger className={botaoIcone} aria-label={n ? `Notificações: ${n} não ${n === 1 ? 'lida' : 'lidas'}` : 'Notificações'}>
        <Bell className="h-5 w-5" />
        {n > 0 && <span className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-black" aria-hidden>{n > 9 ? '9+' : n}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} collisionPadding={12}
          className="z-50 flex max-h-[min(32rem,calc(100dvh-6rem))] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-white/10 bg-sidebar text-sidebar-foreground shadow-2xl outline-none">
          <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
            <p className="min-w-0 flex-1 text-sm font-semibold text-white">Notificações {n > 0 && <span className="font-normal text-sidebar-muted">· {n} não {n === 1 ? 'lida' : 'lidas'}</span>}</p>
            {n > 1 && <button type="button" disabled={ocupado} onClick={() => void marcar(itens,true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-accent outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 disabled:opacity-50">
              <CheckCheck className="h-4 w-4" />Marcar todas
            </button>}
          </div>
          {android && <div className={cn('flex items-center gap-2 border-b border-white/10 px-4 py-2.5', android === 'permitido' ? 'bg-white/5' : 'bg-amber-500/10')}>
            <p className={cn('min-w-0 flex-1 text-xs', android === 'permitido' ? 'text-sidebar-foreground/85' : 'text-amber-100')}>{avisoAndroid[android]}</p>
            {android === 'bloqueado' && <button type="button" className={botaoAcao} onClick={() => {
              if (!abrirAjustesNotificacoesDoApp()) toast.info('Abra Configurações → Apps → LicitaForce → Notificações no Android.')
            }}>Abrir ajustes</button>}
          </div>}
          {!android && (push === 'inativo' || push === 'negado') && <div className="flex items-center gap-2 border-b border-white/10 bg-amber-500/10 px-4 py-2.5">
            <p className="min-w-0 flex-1 text-xs text-amber-100">{push === 'negado' ? 'Notificações bloqueadas neste aparelho: os avisos não chegam na barra nem no ícone.' : 'Este aparelho não está recebendo as notificações: os avisos não chegam na barra nem no ícone.'}</p>
            <button type="button" disabled={ativando} onClick={() => void ativar()} className={botaoAcao}>{ativando ? 'Ativando…' : 'Ativar'}</button>
          </div>}
          {!android && push === 'sem-suporte' && precisaInstalar() && <p className="border-b border-white/10 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100">No iPhone, as notificações só chegam com o LicitaForce instalado: Compartilhar → Adicionar à Tela de Início.</p>}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {q.isLoading && <p className="px-4 py-6 text-center text-sm text-sidebar-muted">Carregando…</p>}
            {q.isError && <p className="px-4 py-6 text-center text-sm text-sidebar-muted">Não foi possível consultar as notificações.</p>}
            {q.isSuccess && n === 0 && <p className="px-4 py-8 text-center text-sm text-sidebar-muted">Nenhuma notificação nova. Tudo lido.</p>}
            {itens.map((x) => {
              const destino = linkInterno(x.link)
              return (
                <div key={`${x.tipo}-${x.id}`} className="border-b border-white/5 px-4 py-3 last:border-b-0">
                  <p className="flex items-start gap-1.5 text-sm font-medium text-white">
                    {x.ia && <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-label="Mensagem da IA" />}
                    <span>{x.titulo}</span>
                  </p>
                  <p className="mt-1 line-clamp-5 whitespace-pre-wrap text-sm text-sidebar-foreground/85">{x.texto}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 text-xs text-sidebar-muted">{formatarDataHora(x.data)}</span>
                    {destino && <Link to={destino} onClick={() => { setAberto(false); void marcar([x]) }} className={botaoAcao}>Abrir</Link>}
                    <button type="button" disabled={ocupado} onClick={() => void marcar([x])} className={botaoAcao}>
                      <Check className="h-3.5 w-3.5" />Marcar como lida
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          <Link to="/app/avisos" onClick={() => setAberto(false)} className={cn('block border-t border-white/10 px-4 py-3 text-center text-sm font-medium text-accent outline-none hover:bg-white/5 focus-visible:bg-white/10')}>
            Ver todas as notificações
          </Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
