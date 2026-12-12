import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Download, ExternalLink, MoreVertical, Share, SquarePlus, X } from 'lucide-react'
import { adiarAvisoNativo, appAberto, appJaInstalado, appNativoInstalado, appUsuarioInstalado, avisoNativoAdiado, instalacaoLembrada, lembrarInstalacao, linkAbrirNoApp, painelAtual } from '@/lib/instalacao'
import { emAppInstalado, noAppNativo } from '@/lib/pwa'
import { LINK_APP_LICITAFORCE } from '@/lib/triadeVigia'
import { CtxInstalacao } from '@/hooks/useInstalacao'

interface InstallEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
type JanelaLF = Window & { __lfInstalar?: InstallEvent | null; __lfInstalarMaster?: boolean }

/**
 * pronto   = o Chrome liberou a instalação deste app (um toque)
 * ios      = iPhone/iPad: passo a passo pelo Safari
 * manual   = Android/computador sem o pedido do Chrome: passo a passo pelo menu
 * conflito = master: o app LicitaForce já instalado cobre /master e o Chrome não oferece o Master
 * noApp    = master aberto de dentro do app LicitaForce: o Master se instala pelo navegador
 */
type Modo = 'pronto' | 'ios' | 'manual' | 'conflito' | 'noApp'

const ehIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const ehAndroid = () => /Android/i.test(navigator.userAgent)
/** Celular ou tablet. No computador o botão de instalar não aparece. */
const ehMovel = () => (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile === true
  || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || ehIOS()
/** Pedido de instalação guardado por public/pwa.js antes do React carregar (o Chrome pode disparar cedo). */
const pedidoAntecipado = () => ((window as JanelaLF).__lfInstalar ?? null)
const URL_MASTER = '/master'

/** Abre o /master no Chrome, fora do app LicitaForce, onde dá para instalar o Master. */
function abrirNoNavegador() {
  const url = new URL(URL_MASTER, location.origin)
  if (ehAndroid()) location.href = `intent://${url.host}${url.pathname}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.href)};end`
  else window.open(url.href, '_blank', 'noopener')
}

export function InstalacaoProvider({ children }: { children: ReactNode }) {
  const [master, setMaster] = useState(() => painelAtual() === 'master')
  const [standalone, setStandalone] = useState(emAppInstalado)
  const [aberto, setAberto] = useState(appAberto)
  const [instaladoNestaVisita, setInstaladoNestaVisita] = useState(false)
  const [mobile, setMobile] = useState(ehMovel)
  const [jaInstalado, setJaInstalado] = useState(() => instalacaoLembrada())
  const [usuarioInstalado, setUsuarioInstalado] = useState(false)
  const [conferindo, setConferindo] = useState(true)
  // O Chrome só oferece a instalação (beforeinstallprompt) quando o app NÃO está instalado neste aparelho.
  // Guardamos para qual app (manifesto) o pedido veio: o do usuário não pode virar o botão do master.
  const [pedidoDoMaster, setPedidoDoMaster] = useState<boolean | null>(() => pedidoAntecipado() ? !!(window as JanelaLF).__lfInstalarMaster : null)
  const [descartado, setDescartado] = useState(false)
  const [ajuda, setAjuda] = useState(false)
  const [instalando, setInstalando] = useState(false)
  const evento = useRef<InstallEvent | null>(pedidoAntecipado())
  const emAndamento = useRef(false)
  const aviso = useRef<HTMLElement | null>(null)
  const [ios] = useState(ehIOS)
  // Android: o LicitaForce é um app de verdade (APK), não o atalho do navegador. Dentro dele nada se oferece.
  const [dentroDoApp] = useState(noAppNativo)
  const [android] = useState(ehAndroid)
  const [temNativo, setTemNativo] = useState(false)
  const [adiado, setAdiado] = useState(() => avisoNativoAdiado())
  // Depois de tocar em "Baixar o app" o aviso só diz o próximo toque (sem janela de passo a passo).
  const [baixando, setBaixando] = useState(false)
  const usaNativo = android && !master && !dentroDoApp

  const disponivel = pedidoDoMaster !== null && pedidoDoMaster === master && !!evento.current
  const modo: Modo = disponivel ? 'pronto'
    : master && standalone && aberto !== 'master' ? 'noApp'
    : ios ? 'ios'
    : master && usuarioInstalado ? 'conflito'
    : 'manual'
  // Dentro do app do usuário o /master não é o app Master: aí ele ainda pode ser instalado.
  const instaladoPwa = (master ? aberto === 'master' : standalone) || instaladoNestaVisita || jaInstalado
  const instalado = (!master && dentroDoApp) || (usaNativo ? false : instaladoPwa)
  // Some no computador e quando o app já está instalado. No Android, o app do usuário só aparece quando o
  // navegador pode instalar na hora; o Master aparece sempre, com o caminho certo para cada caso.
  const ocultar = usaNativo ? false : conferindo || instalado || !mobile || (!master && !ios && !disponivel)
  const mostrarAviso = usaNativo ? !adiado && !descartado : mobile && !ocultar && !descartado
  const nome = master ? 'LicitaForce Master' : 'LicitaForce'
  const icone = master ? '/icons/master-192.png' : '/icons/icone-192.png'

  // Reconhece o app Android já instalado (o Chrome confirma pelo manifesto e pela declaração do app).
  useEffect(() => {
    if (!usaNativo) return
    let ativo = true
    const conferir = () => { void appNativoInstalado().then(v => { if (ativo) setTemNativo(v) }) }
    conferir()
    const visivel = () => { if (document.visibilityState === 'visible') conferir() }
    document.addEventListener('visibilitychange', visivel)
    return () => { ativo = false; document.removeEventListener('visibilitychange', visivel) }
  }, [usaNativo])

  useEffect(() => {
    const elemento = aviso.current
    const atualizar = () => document.documentElement.style.setProperty('--instalacao-espaco', elemento ? `${elemento.getBoundingClientRect().height + 24}px` : '0px')
    atualizar()
    const observer = elemento ? new ResizeObserver(atualizar) : null
    if (elemento) observer?.observe(elemento)
    return () => { observer?.disconnect(); document.documentElement.style.removeProperty('--instalacao-espaco') }
  }, [mostrarAviso])

  // O painel muda sem recarregar (MasterLayout chama usarAppDoPainel): cada app tem a sua instalação.
  useEffect(() => {
    const trocar = (e: Event) => {
      setMaster(!!(e as CustomEvent<boolean>).detail)
      setInstaladoNestaVisita(false)
      setDescartado(false)
      setAjuda(false)
    }
    window.addEventListener('lf-painel', trocar)
    return () => window.removeEventListener('lf-painel', trocar)
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)')
    const painel = master ? 'master' : 'usuario'
    let versao = 0
    let ativo = true
    const atualizar = () => {
      const consulta = ++versao
      setStandalone(emAppInstalado())
      setAberto(appAberto())
      setMobile(ehMovel())
      void Promise.all([appJaInstalado(painel), master ? appUsuarioInstalado() : Promise.resolve(false)]).then(([valor, usuario]) => {
        if (!ativo || consulta !== versao) return
        setJaInstalado(valor)
        setUsuarioInstalado(usuario)
        setConferindo(false)
      })
    }
    const receber = (e: Event) => {
      ++versao
      e.preventDefault()
      const doMaster = painelAtual() === 'master'
      lembrarInstalacao(false, doMaster ? 'master' : 'usuario')
      evento.current = e as InstallEvent
      setPedidoDoMaster(doMaster)
      if (doMaster === master) {
        setJaInstalado(false)
        setConferindo(false)
        // Elegibilidade nova permite oferecer novamente, inclusive após uma desinstalação.
        setInstaladoNestaVisita(false)
        setDescartado(false)
        setAjuda(false)
      }
    }
    const concluir = () => {
      ++versao
      lembrarInstalacao(true, painel)
      evento.current = null
      ;(window as JanelaLF).__lfInstalar = null
      setPedidoDoMaster(null)
      setInstaladoNestaVisita(true)
      setJaInstalado(true)
      setConferindo(false)
      setAjuda(false)
    }
    atualizar()
    const visivel = () => { if (document.visibilityState === 'visible') atualizar() }
    const armazenamento = () => atualizar()
    window.addEventListener('beforeinstallprompt', receber)
    window.addEventListener('appinstalled', concluir)
    window.addEventListener('pageshow', atualizar)
    window.addEventListener('focus', atualizar)
    window.addEventListener('storage', armazenamento)
    document.addEventListener('visibilitychange', visivel)
    media.addEventListener('change', atualizar)
    return () => {
      ativo = false
      window.removeEventListener('beforeinstallprompt', receber)
      window.removeEventListener('appinstalled', concluir)
      window.removeEventListener('pageshow', atualizar)
      window.removeEventListener('focus', atualizar)
      window.removeEventListener('storage', armazenamento)
      document.removeEventListener('visibilitychange', visivel)
      media.removeEventListener('change', atualizar)
    }
  }, [master])

  async function instalar() {
    if (usaNativo) {
      if (temNativo) location.href = linkAbrirNoApp(location.pathname + location.search)
      else setAjuda(true)
      return
    }
    if (emAndamento.current) return
    const pedido = evento.current
    if (modo !== 'pronto' || !pedido) { setAjuda(true); return }
    // prompt() só é chamado por clique; o navegador mantém o controle da instalação.
    emAndamento.current = true
    setInstalando(true)
    evento.current = null
    ;(window as JanelaLF).__lfInstalar = null
    setPedidoDoMaster(null)
    try {
      await pedido.prompt()
      const resposta = await pedido.userChoice
      if (resposta.outcome === 'accepted') { lembrarInstalacao(true, master ? 'master' : 'usuario'); setInstaladoNestaVisita(true) }
      else setDescartado(true)
    } catch { setAjuda(true) }
    finally { emAndamento.current = false; setInstalando(false) }
  }

  const passo = (n: number, conteudo: ReactNode) => <li className="flex gap-3"><span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${master ? 'bg-amber-500 text-zinc-950' : 'bg-blue-600'}`}>{n}</span><span>{conteudo}</span></li>
  const subtitulo = modo === 'noApp' ? 'Você está dentro do app LicitaForce. O Master se instala pelo navegador.'
    : modo === 'conflito' ? 'O app LicitaForce já instalado impede o Chrome de oferecer o Master. Toque para ver como instalar os dois.'
    : master ? 'Instale e abra o painel master pelo ícone próprio, separado do app dos clientes.'
    : 'Instale e abra pelo ícone da tela inicial, sem a barra de endereço do navegador.'
  const botao = master ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400' : 'bg-blue-600 hover:bg-blue-500'

  return <CtxInstalacao.Provider value={{ ocultar, instalado, conferindo, instalando, ajuda, instalar, nativo: usaNativo ? (temNativo ? 'instalado' : 'baixar') : false }}>
    {children}
    {mostrarAviso && usaNativo && <section ref={aviso} aria-label="App LicitaForce para Android" className="fixed inset-x-3 bottom-[calc(var(--barra-inferior,0px)+max(.75rem,env(safe-area-inset-bottom)))] z-30 mx-auto max-w-lg rounded-xl border border-slate-600 bg-slate-900 p-4 text-white shadow-2xl">
      <div className="flex items-start gap-3">
        <img src="/icons/icone-192.png" alt="" className="h-10 w-10 shrink-0 rounded-lg"/>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{temNativo ? 'Abrir no app LicitaForce' : baixando ? 'Baixando o app LicitaForce…' : 'Baixe o app LicitaForce'}</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">{temNativo ? 'O app já está neste celular: continue por ele.'
            : baixando ? <>Quando o download terminar, toque em <b>Abrir</b> e depois em <b>Instalar</b>.</>
            : 'O seu painel do LicitaForce como app no celular, sem a barra do navegador.'}</p>
        </div>
        <button aria-label="Fechar aviso do app" onClick={() => { adiarAvisoNativo(); setAdiado(true); setAjuda(false) }} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"><X className="h-5 w-5"/></button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {temNativo
          ? <a href={linkAbrirNoApp(location.pathname + location.search)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium hover:bg-blue-500"><ExternalLink className="h-4 w-4"/>Abrir no app</a>
          : <>
              <a href={LINK_APP_LICITAFORCE} onClick={() => setBaixando(true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium hover:bg-blue-500"><Download className="h-4 w-4"/>{baixando ? 'Baixar de novo' : 'Baixar o app'}</a>
              {baixando
                ? <button onClick={() => setAjuda(true)} className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium hover:bg-white/10">Não instalou?</button>
                : <a href={linkAbrirNoApp(location.pathname + location.search)} className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium hover:bg-white/10">Já tenho o app</a>}
            </>}
      </div>
    </section>}
    {mostrarAviso && !usaNativo && <section ref={aviso} aria-label={`Instalação do ${nome}`} className={`fixed inset-x-3 bottom-[calc(var(--barra-inferior,0px)+max(.75rem,env(safe-area-inset-bottom)))] z-30 mx-auto max-w-lg rounded-xl border p-4 text-white shadow-2xl ${master ? 'border-amber-500/40 bg-zinc-950' : 'border-slate-600 bg-slate-900'}`}>
      <div className="flex items-start gap-3">
        <img src={icone} alt="" className="h-10 w-10 shrink-0 rounded-lg"/>
        <div className="min-w-0 flex-1"><h2 className="text-sm font-semibold">{master ? 'Instalar o app LicitaForce Master' : 'Use o LicitaForce como aplicativo'}</h2><p className="mt-1 text-xs leading-relaxed text-slate-300">{subtitulo}</p></div>
        <button aria-label="Fechar aviso de instalação" onClick={() => { setDescartado(true); setAjuda(false) }} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"><X className="h-5 w-5"/></button>
      </div>
      {modo === 'noApp'
        ? <button onClick={abrirNoNavegador} className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-medium ${botao}`}><ExternalLink className="h-4 w-4"/>Abrir no Chrome</button>
        : <button onClick={instalar} disabled={instalando} className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-medium disabled:opacity-50 ${botao}`}><Download className="h-4 w-4"/>{instalando ? 'Aguarde…' : modo === 'conflito' ? 'Como instalar' : `Instalar ${master ? 'o Master' : 'aplicativo'}`}</button>}
      {ios && modo !== 'noApp' && <button onClick={() => { lembrarInstalacao(true, master ? 'master' : 'usuario'); setJaInstalado(true); setAjuda(false) }} className="ml-2 inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium hover:bg-white/10">Já instalei</button>}
    </section>}
    <Dialog.Root open={ajuda} onOpenChange={setAjuda}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm" />
        <Dialog.Content className={`fixed inset-x-3 bottom-[max(.75rem,env(safe-area-inset-bottom))] z-[60] mx-auto max-w-md rounded-2xl border p-5 text-white shadow-2xl focus:outline-none sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:-translate-x-1/2 sm:-translate-y-1/2 ${master ? 'border-amber-500/30 bg-zinc-950' : 'border-slate-700 bg-slate-900'}`}>
          <div className="flex items-start gap-3">
            <img src={icone} alt="" className="h-11 w-11 shrink-0 rounded-xl"/>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="font-semibold">{usaNativo ? 'Instalar o app LicitaForce' : `Instalar ${nome}`}</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-slate-300">{usaNativo ? 'O app abre direto no seu painel.' : master ? 'App separado, com ícone próprio, que abre direto no painel master. O login é o mesmo do site.' : 'O app abre direto no seu painel.'}</Dialog.Description>
            </div>
            <Dialog.Close aria-label="Fechar" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"><X className="h-5 w-5"/></Dialog.Close>
          </div>
          {usaNativo
            ? <>
                <ol className="mt-4 space-y-3 text-sm">
                  {passo(1, <>Toque em <b>Baixar o app</b> e espere o download terminar.</>)}
                  {passo(2, <>Abra o arquivo <b>LicitaForce.apk</b> (na notificação do download ou em <b>Downloads</b>).</>)}
                  {passo(3, <>Se o Android avisar, toque em <b>Configurações</b> e permita <b>instalar apps desta fonte</b>. Depois volte e toque em <b>Instalar</b>.</>)}
                  {passo(4, <>Abra o <b>LicitaForce</b> pelo ícone e entre com o mesmo e-mail e senha do site.</>)}
                </ol>
                <a href={LINK_APP_LICITAFORCE} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium hover:bg-blue-500"><Download className="h-4 w-4"/>Baixar o app</a>
              </>
            : modo === 'conflito'
            ? <ol className="mt-4 space-y-3 text-sm">
                {passo(1, <>Abra o app <b>LicitaForce</b> (azul) uma vez pelo ícone. Ele se atualiza sozinho para não cobrir mais o master; o Chrome pode levar até um dia para isso.</>)}
                {passo(2, <>Volte a esta página (<b>licitaforce.com.br/master</b>) no Chrome, toque no menu <MoreVertical className="inline h-4 w-4 align-[-2px]"/> e em <b>Instalar app</b>: entra o <b>LicitaForce Master</b>.</>)}
                {passo(3, <>Com pressa? Segure o ícone <b>LicitaForce</b>, toque em <b>Desinstalar</b> (nada da conta se perde), instale o Master e depois instale o LicitaForce de novo.</>)}
              </ol>
            : modo === 'noApp'
            ? <ol className="mt-4 space-y-3 text-sm">
                {passo(1, <>Abra <b>licitaforce.com.br/master</b> no {ios ? 'Safari' : 'Chrome'}, fora do app LicitaForce.</>)}
                {passo(2, ios ? <>Toque em <b>Compartilhar</b> <Share className="inline h-4 w-4 align-[-2px]"/> e em <b>Adicionar à Tela de Início</b>.</> : <>Siga o aviso de instalação que aparece lá.</>)}
              </ol>
            : ios
            ? <ol className="mt-4 space-y-3 text-sm">
                {passo(1, <>Abra esta página no <b>Safari</b>.</>)}
                {passo(2, <>Toque em <b>Compartilhar</b> <Share className="inline h-4 w-4 align-[-2px]"/> na barra do Safari.</>)}
                {passo(3, <>Escolha <b>Adicionar à Tela de Início</b> <SquarePlus className="inline h-4 w-4 align-[-2px]"/> e confirme.</>)}
              </ol>
            : <ol className="mt-4 space-y-3 text-sm">
                {passo(1, <>Abra esta página no <b>Chrome</b> (ou Edge).</>)}
                {passo(2, <>Toque no menu <MoreVertical className="inline h-4 w-4 align-[-2px]"/> do navegador.</>)}
                {passo(3, <>Escolha <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.</>)}
              </ol>}
          {modo === 'noApp' && <button onClick={abrirNoNavegador} className={`mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-medium ${botao}`}><ExternalLink className="h-4 w-4"/>Abrir no {ios ? 'navegador' : 'Chrome'}</button>}
          <p className="mt-4 text-xs leading-relaxed text-slate-400">
            {usaNativo ? 'O app é o oficial do LicitaForce, assinado por nós. As versões novas aparecem dentro do próprio app: é só tocar em Atualizar e confirmar.'
              : master && modo === 'manual'
              ? 'Se o Chrome mostrar só "Abrir no app LicitaForce", abra o app LicitaForce uma vez pelo ícone para ele se atualizar e tente de novo (pode levar até um dia), ou desinstale-o, instale o Master e depois o LicitaForce de novo.'
              : 'Depois, abra pelo ícone criado na tela inicial. Navegadores internos de outros apps (Instagram, WhatsApp) não oferecem a instalação.'}
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </CtxInstalacao.Provider>
}
