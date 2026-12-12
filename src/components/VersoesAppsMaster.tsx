import { useQuery } from '@tanstack/react-query'
import { Smartphone } from 'lucide-react'
import { semDados, supabase } from '@/lib/supabase'
import { Badge, Card } from '@/components/ui'
import { compararVersoes, versoesPublicadas, type AppLicitaForce } from '@/lib/versoesApps'

interface Instalacao { app: AppLicitaForce; org_nome: string | null; usuario: string | null; aparelho: string | null; versao: string | null; visto_em: string | null }

const NOMES: Record<AppLicitaForce, string> = { licitaforce: 'LicitaForce', sentinela: 'LicitaForce Sentinela', pregao: 'Pregão ao Vivo' }
const ONDE: Record<AppLicitaForce, string> = { licitaforce: 'celular', sentinela: 'celular', pregao: 'computador' }
const ORDEM: AppLicitaForce[] = ['licitaforce', 'sentinela', 'pregao']
const data = (iso: string | null) => iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—'

/** Master: versão atual de cada app e a versão instalada em cada aparelho dos clientes. */
export function VersoesAppsMaster() {
  const atual = versoesPublicadas()
  const q = useQuery({
    queryKey: ['master-versoes-apps'], refetchInterval: 60_000,
    queryFn: async () => {
      const { data: d, error } = await supabase.rpc('admin_versoes_apps')
      if (error) throw error
      if (!d) throw semDados()
      return d as Instalacao[]
    },
  })
  const lista = q.data ?? []
  const desatualizado = (i: Instalacao) => !!atual[i.app] && (!i.versao || compararVersoes(i.versao, atual[i.app]) < 0)

  return (
    <Card className="mb-6 p-5">
      <h2 className="mb-1 flex items-center gap-2 font-semibold"><Smartphone className="h-5 w-5 text-primary" />Versões dos apps</h2>
      <p className="mb-4 text-xs text-muted-foreground">Versão atual de cada app e a instalada em cada aparelho. O app LicitaForce aparece depois que o cliente entra na conta por ele.</p>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {ORDEM.map((app) => {
          const deste = lista.filter((i) => i.app === app)
          const atrasados = deste.filter(desatualizado).length
          return (
            <div key={app} className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">{NOMES[app]} · {ONDE[app]}</p>
              <p className="text-2xl font-semibold">{atual[app] || '—'}</p>
              <p className="text-xs text-muted-foreground">{deste.length} aparelho(s){atrasados ? <> · <span className="text-amber-600 dark:text-amber-400">{atrasados} desatualizado(s)</span></> : ''}</p>
            </div>
          )
        })}
      </div>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p>
        : q.error ? <p className="text-sm text-destructive">{/admin_versoes_apps/.test((q.error as Error).message) ? 'Falta aplicar a migração 20261212180000_versoes_apps_master.sql no Supabase.' : (q.error as Error).message}</p>
        : !lista.length ? <p className="text-sm text-muted-foreground">Nenhum aparelho ainda.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="py-2 pr-3">App</th><th className="py-2 pr-3">Cliente / usuário</th><th className="py-2 pr-3">Aparelho</th><th className="py-2 pr-3">Versão</th><th className="py-2 pr-3">Último sinal</th></tr>
              </thead>
              <tbody className="divide-y">
                {[...lista].sort((a, b) => ORDEM.indexOf(a.app) - ORDEM.indexOf(b.app)).map((i, n) => (
                  <tr key={n} className="align-top">
                    <td className="py-2 pr-3 font-medium">{NOMES[i.app]}</td>
                    <td className="py-2 pr-3">{i.org_nome ?? '—'}<span className="block text-xs text-muted-foreground">{i.usuario ?? '—'}</span></td>
                    <td className="py-2 pr-3">{i.aparelho ?? '—'}</td>
                    <td className="py-2 pr-3">{desatualizado(i) ? <Badge cor="amarelo">{i.versao ?? '?'} · atualizar</Badge> : <Badge cor="verde">{i.versao}</Badge>}</td>
                    <td className="py-2 pr-3 text-xs">{data(i.visto_em)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  )
}
