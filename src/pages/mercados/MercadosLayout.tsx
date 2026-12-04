import { Suspense, useEffect } from 'react'
import { Link, NavLink, Navigate, Outlet } from 'react-router-dom'
import { Gavel, LogOut, Store } from 'lucide-react'
import { useAuth } from '@/providers/AuthProvider'
import { useOrg } from '@/providers/OrgProvider'
import { MERCADO_DAS_LICITACOES, rotaMercado, useCatalogoMercados } from '@/lib/mercados'
import { Carregando, Logo, Select } from '@/components/ui'
import { cn } from '@/lib/utils'

/**
 * Área própria dos Mercados especializados (licitaforce.com.br/mercados): outra interface, mesma marca e mesmo login.
 * Não depende do plano de licitações: quem só contratou Mercados (ou teve o acesso liberado pelo master) entra direto.
 */
export default function MercadosLayout() {
  const { sair } = useAuth()
  const { carregando, org, organizacoes, trocarOrg } = useOrg()
  const catalogo = useCatalogoMercados(org?.id)
  useEffect(() => {
    const antes = document.title
    document.title = 'LicitaForce Mercados'
    return () => { document.title = antes }
  }, [])

  if (carregando) return <Carregando telaCheia />
  if (!org) return <Navigate to="/onboarding" replace />
  const contratados = (catalogo.data ?? []).filter((m) => m.acesso && m.id !== MERCADO_DAS_LICITACOES)
  const link = ({ isActive }: { isActive: boolean }) => cn('inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary/40', isActive ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted')

  return (
    <div className="flex min-h-dvh w-full min-w-0 flex-col bg-background">
      <header className="sticky top-0 z-40 border-b bg-card/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-4 lg:px-8">
          <Link to="/mercados" className="flex shrink-0 items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-primary/40" aria-label="LicitaForce Mercados – início">
            <Logo />
            <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-accent-foreground dark:text-accent">Mercados</span>
          </Link>
          <div className="ml-auto flex items-center gap-1">
            {organizacoes.length > 1 && (
              <Select aria-label="Organização" className="hidden h-9 max-w-[12rem] sm:block" value={org.id} onChange={(e) => trocarOrg(e.target.value)}>
                {organizacoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
              </Select>
            )}
            <Link to="/app" className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium hover:bg-muted" title="Ir para o LicitaForce Licitações">
              <Gavel className="h-4 w-4" /><span className="hidden sm:inline">Licitações</span>
            </Link>
            <button type="button" onClick={() => { void sair() }} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium hover:bg-muted" aria-label="Sair da conta">
              <LogOut className="h-4 w-4" /><span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>
        <nav aria-label="Mercados" className="mx-auto flex w-full max-w-6xl gap-1 overflow-x-auto px-4 pb-2 lg:px-8">
          <NavLink to="/mercados" end className={link}><Store className="mr-1.5 h-4 w-4" />Todos os mercados</NavLink>
          {contratados.map((m) => <NavLink key={m.id} to={rotaMercado(m.id)} className={link}>{m.nome}</NavLink>)}
        </nav>
      </header>
      <main id="conteudo-principal" className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 lg:px-8">
        <Suspense fallback={<Carregando />}><Outlet /></Suspense>
      </main>
      <footer className="border-t py-4 text-center text-xs text-muted-foreground">LicitaForce Mercados · {org.nome}</footer>
    </div>
  )
}
