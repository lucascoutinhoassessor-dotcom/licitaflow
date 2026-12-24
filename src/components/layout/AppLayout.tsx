import { EtiquetaFuncionalidade } from '@/components/EtiquetaFuncionalidade'
import { ProvedorEtiquetaDaTela } from '@/components/EtiquetaDaTela'
import ArquivoConta from '@/components/ArquivoConta'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import * as Menu from '@radix-ui/react-dropdown-menu'
import * as Dialog from '@radix-ui/react-dialog'
import { versaoAppNativo } from '@/lib/pwa'
import { Building, Check, ChevronDown, ChevronsUpDown, CircleHelp, Download, LayoutDashboard, MonitorDown, LogOut, Menu as IconeMais, Moon, Sun, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { IA, itemNavAtivo, rotaAtiva, type GrupoNav, type ItemNav } from '@/lib/navegacao'
import { separarNavegacaoMobile } from '@/lib/navegacaoMobile'
import { useModulos, useNavegacao } from '@/hooks/useModulos'
import { Logo } from '@/components/ui'
import { useAuth } from '@/providers/AuthProvider'
import { sairDaAreaCliente } from '@/lib/saidaCliente'
import { useOrg } from '@/providers/OrgProvider'
import { useInstalacao } from '@/hooks/useInstalacao'
import PedirNotificacoes from '@/components/PedirNotificacoes'
import SinoAvisos from '@/components/SinoAvisos'
import RastreioAparelho from '@/components/RastreioAparelho'
import AvisoAppAntigo from '@/components/AvisoAppAntigo'
import AvisoAtualizacaoExtensao from '@/components/AvisoAtualizacaoExtensao'
import MinhaIA from '@/components/MinhaIA'

let saidaPainelPendente: Promise<void> | null = null
function sairDoPainel(sair: () => Promise<boolean>) {
  if (!saidaPainelPendente) {
    saidaPainelPendente = sairDaAreaCliente(sair, caminho => window.location.replace(caminho))
      .finally(() => { saidaPainelPendente = null })
  }
  return saidaPainelPendente
}

function alternarTema() {
  const escuro = document.documentElement.classList.toggle('dark')
  try {
    localStorage.setItem('lf-tema', escuro ? 'dark' : 'light')
  } catch {
    /* armazenamento indisponível */
  }
}

const cartaoMenu = 'z-50 min-w-[15rem] rounded-xl border border-white/10 bg-sidebar p-1.5 text-sidebar-foreground shadow-2xl'
const itemMenu = 'flex min-h-11 cursor-pointer select-none items-center gap-3 rounded-lg px-3 text-sm text-sidebar-foreground/90 outline-none data-[highlighted]:bg-white/10 data-[highlighted]:text-white'

function EmBreve() {
  return <span className="ml-auto rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">em breve</span>
}

function ItemDoMenu({ item, ativo }: { item: ItemNav; ativo?: boolean }) {
  const Icone = item.icone
  return (
    <Menu.Item asChild>
      <Link to={item.rota} aria-current={ativo ? 'page' : undefined} className={cn(itemMenu, 'lf-menu-item', ativo && 'bg-white/10 font-medium text-white')}>
        <span className="lf-menu-icone lf-menu-icone-p"><Icone className="h-4 w-4" /></span>
        <span className="truncate">{item.rotulo}</span>
        {item.fase ? <EmBreve /> : <EtiquetaFuncionalidade tipo={item.etiqueta} className="ml-auto shrink-0" />}
      </Link>
    </Menu.Item>
  )
}

/** Menu suspenso de um grupo na barra superior (computador). */
function GrupoSuspenso({ grupo }: { grupo: GrupoNav }) {
  const { pathname, search } = useLocation()
  const ativo = grupo.itens.some((i) => rotaAtiva(i.rota, pathname))
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={cn(
          'group inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-medium outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 data-[state=open]:bg-white/10',
          ativo ? 'text-white' : 'text-sidebar-foreground/85',
        )}
      >
        {grupo.rotulo}
        <ChevronDown className="h-4 w-4 opacity-70 transition-transform group-data-[state=open]:rotate-180" />
        {ativo && <span className="sr-only">(seção atual)</span>}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="center" sideOffset={10} className={cartaoMenu}>
          {grupo.itens.map((i) => <ItemDoMenu key={i.rota} item={i} ativo={itemNavAtivo(i, pathname, search, grupo.itens)} />)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function iniciais(email?: string | null) {
  return (email ?? '?').trim().charAt(0).toUpperCase()
}

const CONSULTA_DESKTOP = '(min-width: 1280px)' // breakpoint xl do layout
const desktop = () => typeof window !== 'undefined' && window.matchMedia(CONSULTA_DESKTOP).matches
const observarDesktop = (onChange: () => void) => {
  const media = window.matchMedia(CONSULTA_DESKTOP)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

/** Menu do usuário: conta, organização, tema e sair. */
function MenuUsuario() {
  const nav = useNavegacao()
  const emDesktop = useSyncExternalStore(observarDesktop, desktop, () => true)
  const itens = emDesktop ? nav.conta : separarNavegacaoMobile(nav.conta, nav.ia).perfil
  const { user, sair } = useAuth()
  const { org, organizacoes, trocarOrg } = useOrg()
  const instalacao = useInstalacao()
  const versao = versaoAppNativo()
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="inline-flex h-10 items-center gap-2 rounded-lg px-1.5 text-sm font-medium text-sidebar-foreground outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 data-[state=open]:bg-white/10 sm:px-2" aria-label="Menu da conta">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">{iniciais(user?.email)}</span>
        <span className="hidden max-w-[10rem] truncate 2xl:inline">{org?.nome ?? 'Minha conta'}</span>
        <ChevronDown className="hidden h-4 w-4 opacity-70 2xl:block" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={10} className={cn(cartaoMenu, 'max-h-[calc(100dvh-5rem)] w-72 overflow-y-auto')}>
          <div className="px-3 py-2">
            <p className="truncate text-sm font-medium text-white">{org?.nome}</p>
            <p className="truncate text-xs text-sidebar-muted">{user?.email}</p>
            {versao && <p className="mt-1.5 text-xs font-medium text-sidebar-foreground">LicitaForce Android · versão {versao}</p>}
          </div>
          {organizacoes.length > 1 && <>
            <Menu.Separator className="my-1 h-px bg-white/10" />
            <Menu.Label className="px-3 pb-1 pt-2 text-[11px] uppercase tracking-wide text-sidebar-muted">Trocar organização</Menu.Label>
            {organizacoes.map((o) => (
              <Menu.Item key={o.id} className={itemMenu} onSelect={() => trocarOrg(o.id)}>
                <Check className={cn('h-4 w-4 shrink-0', o.id === org?.id ? 'text-accent' : 'invisible')} />
                <span className="truncate">{o.nome}</span>
              </Menu.Item>
            ))}
          </>}
          <Menu.Separator className="my-1 h-px bg-white/10" />
          {itens.map((i) => <ItemDoMenu key={i.rota} item={i} />)}
          <Menu.Separator className="my-1 h-px bg-white/10" />
          {!instalacao.ocultar && <Menu.Item className={itemMenu} onSelect={() => { void instalacao.instalar() }}>
            <Download className="h-4 w-4 text-sidebar-muted" />
            Instalar aplicativo
          </Menu.Item>}
          <Menu.Item className={itemMenu} onSelect={(e) => { e.preventDefault(); alternarTema() }}>
            <Sun className="hidden h-4 w-4 text-sidebar-muted dark:block" />
            <Moon className="h-4 w-4 text-sidebar-muted dark:hidden" />
            <span className="dark:hidden">Tema escuro</span>
            <span className="hidden dark:inline">Tema claro</span>
          </Menu.Item>
          <Menu.Item className={itemMenu} onSelect={() => { void sairDoPainel(sair) }}>
            <LogOut className="h-4 w-4 text-sidebar-muted" />
            Sair
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

const botaoIcone = 'inline-flex h-10 w-10 items-center justify-center rounded-lg text-sidebar-foreground/85 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40'

/** Gaveta de baixo para cima com os itens de um grupo (celular). */
function Gaveta({ titulo, aberto, aoMudar, itens }: { titulo: string; aberto: boolean; aoMudar: (v: boolean) => void; itens: ItemNav[] }) {
  const { pathname, search } = useLocation()
  return (
    <Dialog.Root open={aberto} onOpenChange={aoMudar}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm xl:hidden" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-2xl border-t border-white/10 bg-sidebar px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 text-sidebar-foreground shadow-2xl focus:outline-none xl:hidden">
          <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-white/20" aria-hidden />
          <div className="mb-1 flex items-center justify-between px-2">
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold text-white">{titulo}</Dialog.Title>
            </div>
            <Dialog.Close className={botaoIcone} aria-label="Fechar"><X className="h-5 w-5" /></Dialog.Close>
          </div>
          <nav aria-label={titulo} className="lf-gaveta space-y-1">
            {itens.map((i) => {
              const Icone = i.icone
              const ativo = itemNavAtivo(i, pathname, search, itens)
              return (
                <Link key={i.rota} to={i.rota} onClick={() => aoMudar(false)} aria-current={ativo ? 'page' : undefined}
                  className={cn('lf-menu-item flex min-h-12 items-center gap-3 rounded-xl px-3 text-[15px]', ativo ? 'bg-white/10 font-medium text-white' : 'text-sidebar-foreground/90 active:bg-white/10')}>
                  <span className={cn('lf-menu-icone', ativo && 'lf-menu-icone-ativo')}><Icone className="h-[18px] w-[18px]" /></span>
                  <span className="truncate">{i.rotulo}</span>
                  {i.fase ? <EmBreve /> : <EtiquetaFuncionalidade tipo={i.etiqueta} className="ml-auto shrink-0" />}
                </Link>
              )
            })}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Barra inferior fixa no celular: Painel, Oportunidades, Negócios, Análise e Mais. */
function BarraInferior() {
  const { pathname, search } = useLocation()
  const [aberta, setAberta] = useState<string | null>(null)
  useEffect(() => setAberta(null), [pathname, search])
  const nav = useNavegacao()
  const { mais } = separarNavegacaoMobile(nav.conta, nav.ia)
  const mostrarMais = mais.length > 0
  const maisAtivo = mais.some((i) => rotaAtiva(i.rota, pathname))
  const botao = (ativo: boolean) => cn('flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 text-[clamp(10px,3vw,12px)] font-semibold leading-none tracking-tight outline-none focus-visible:bg-white/10', ativo ? 'text-white' : 'text-sidebar-muted')
  const marca = (ativo: boolean) => cn('flex h-9 w-full max-w-12 items-center justify-center rounded-full transition-colors', ativo && 'bg-white/15')
  const icone = 'h-[26px] w-[26px] shrink-0'
  return (
    <>
      <nav aria-label="Menu principal" data-barra-inferior style={{ gridTemplateColumns: `repeat(${nav.grupos.length + 1 + Number(mostrarMais)}, minmax(0, 1fr))` }} className="lf-barra-inferior fixed inset-x-0 bottom-0 z-40 grid h-[calc(var(--barra-inferior,4.5rem)+env(safe-area-inset-bottom))] border-t border-white/10 bg-sidebar pb-[env(safe-area-inset-bottom)] xl:hidden">
        <NavLink to="/app" end className={({ isActive }) => botao(isActive)}>
          {({ isActive }) => <><span className={marca(isActive)}><LayoutDashboard className={icone} aria-hidden /></span>Painel</>}
        </NavLink>
        {nav.grupos.map((g) => {
          const ativo = g.itens.some((i) => rotaAtiva(i.rota, pathname))
          const Icone = g.icone
          const etiquetaDoAtalho = g.itens.length === 1 ? g.itens[0].etiqueta : undefined
          const conteudo = <><span className={marca(ativo)}><Icone className={icone} aria-hidden /></span><span className="max-w-full">{g.curto ?? g.rotulo}</span><EtiquetaFuncionalidade tipo={etiquetaDoAtalho} className="pointer-events-none absolute inset-x-0 top-0 mx-auto w-max !px-1 !py-0 !text-[8px] !leading-none" /></>
          return g.itens.length === 1
            ? <Link key={g.id} to={g.itens[0].rota} className={cn(botao(ativo), "relative")} aria-current={ativo ? 'page' : undefined}>{conteudo}</Link>
            : <button key={g.id} type="button" className={botao(ativo)} onClick={() => setAberta(g.id)} aria-haspopup="dialog">{conteudo}</button>
        })}
        {mostrarMais && <button type="button" className={botao(maisAtivo)} onClick={() => setAberta('mais')} aria-haspopup="dialog" aria-expanded={aberta === 'mais'}>
          <span className={marca(maisAtivo)}><IconeMais className={icone} aria-hidden /></span>Mais
        </button>}
      </nav>
      {nav.grupos.filter((g) => g.itens.length > 1).map((g) => (
        <Gaveta key={g.id} titulo={g.rotulo} itens={g.itens} aberto={aberta === g.id} aoMudar={(v) => setAberta(v ? g.id : null)} />
      ))}
      {mostrarMais && <Gaveta titulo="Mais" itens={mais} aberto={aberta === 'mais'} aoMudar={(v) => setAberta(v ? 'mais' : null)} />}
    </>
  )
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { org, empresas, empresa, trocarEmpresa } = useOrg()
  const { pathname } = useLocation()
  const iaAtiva = rotaAtiva(IA.rota, pathname)
  const nav = useNavegacao()
  const instalacao = useInstalacao()
  // Instalador do Pregão ao Vivo: só no computador com Windows e com o módulo liberado.
  const { estado: estadoModulo } = useModulos()
  const instalarPregao = estadoModulo('/app/pregao-ao-vivo/instalar') === 'liberado' && typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)

  return (
    <div className="lf-app flex h-dvh w-full min-w-0 flex-col">
      {/* Barra superior escura, fixa, no padrão de menus agrupados. */}
      <header className="relative z-40 flex min-h-[calc(4rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-white/10 bg-black px-3 pt-[env(safe-area-inset-top)] text-sidebar-foreground sm:px-5">
        <Link to="/app" className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-white/40" aria-label="LicitaForce – ir para o painel">
          <Logo claro />
        </Link>
        <nav aria-label="Módulos do usuário" className="hidden flex-1 items-center justify-center gap-1 xl:flex">
          {nav.ia && <Link to={IA.rota} className={cn('lf-ia mr-2 inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-white/40', iaAtiva && 'lf-ia-ativa')}>
            <span className="lf-ia-icone grid h-3.5 w-3.5 grid-cols-2 gap-[2px]" aria-hidden>
              <span className="rounded-[1px] bg-sky-400" /><span className="rounded-[1px] bg-emerald-400" /><span className="rounded-[1px] bg-amber-400" /><span className="rounded-[1px] bg-rose-400" />
            </span>
            <span className="lf-ia-texto">IA</span>
            <EtiquetaFuncionalidade tipo={nav.ia.etiqueta} className="shrink-0" />
          </Link>}
          {nav.grupos.map((g) => <GrupoSuspenso key={g.id} grupo={g} />)}
        </nav>
        <div className="ml-auto flex items-center gap-1 xl:ml-0">
          {!instalacao.ocultar && <button type="button" onClick={() => { void instalacao.instalar() }} className="hidden h-9 items-center gap-1.5 rounded-full border border-white/15 px-3 text-sm font-medium text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 xl:inline-flex" aria-label="Instalar aplicativo">
            <Download className="h-4 w-4" /><span className="hidden sm:inline">Instalar app</span>
          </button>}
          {instalarPregao && <Link to="/app/pregao-ao-vivo/instalar" className="hidden h-9 items-center gap-1.5 rounded-full border border-emerald-400/40 px-3 text-sm font-medium text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 2xl:inline-flex" title="Baixar o instalador do Pregão ao Vivo">
            <MonitorDown className="h-4 w-4" />Instalar Pregão ao Vivo
          </Link>}
          <SinoAvisos />
          <Link to="/suporte" className={cn(botaoIcone, 'hidden sm:inline-flex')} aria-label="Ajuda e suporte"><CircleHelp className="h-5 w-5" /></Link>
          <MenuUsuario />
        </div>
      </header>

      <main id="conteudo-principal" className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pb-[calc(var(--barra-inferior,4.5rem)+env(safe-area-inset-bottom))] xl:pb-0">
        <AvisoAppAntigo />
        <AvisoAtualizacaoExtensao />
        {(org?.plano === 'trial' || empresas.length > 1) && (
          <div className="border-b bg-card">
            <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-2 px-4 py-2 lg:px-8">
              <div className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {org?.plano === 'trial' && <>Teste grátis até {new Date(`${org.trial_ate}T00:00:00`).toLocaleDateString('pt-BR')}</>}
              </div>
              {empresas.length > 1 && (
                <div className="relative w-full min-w-0 sm:w-auto sm:max-w-[50%]">
                  <Building className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <select
                    value={empresa?.id ?? ''}
                    onChange={(e) => trocarEmpresa(e.target.value || null)}
                    className="h-9 w-full min-w-0 max-w-full appearance-none rounded-md border border-input bg-card pl-8 pr-8 text-sm"
                    aria-label="Empresa"
                  >
                    <option value="">Todas as empresas</option>
                    {empresas.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.nome_fantasia || e.razao_social}
                      </option>
                    ))}
                  </select>
                  <ChevronsUpDown className="pointer-events-none absolute right-2 top-2.5 h-4 w-4 text-muted-foreground" />
                </div>
              )}
            </div>
          </div>
        )}
        <div className="painel-conteudo mx-auto w-full min-w-0 max-w-6xl p-4 lg:p-8"><ProvedorEtiquetaDaTela>{children}</ProvedorEtiquetaDaTela></div>
        <PedirNotificacoes />

        <RastreioAparelho />
        <MinhaIA />
      </main>

      <ArquivoConta />
      <BarraInferior />
    </div>
  )
}
