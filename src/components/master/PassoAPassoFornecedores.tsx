import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Info, Users, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { acaoSaude } from '@/lib/saude'
import { passosFornecedores, type Passo } from '@/lib/passoFornecedores'
import { cn } from '@/lib/utils'
import { Card, Carregando } from '@/components/ui'

const ICONE: Record<Passo['estado'], { icone: typeof Info; cor: string }> = {
  ok: { icone: CheckCircle2, cor: 'text-emerald-500' },
  atencao: { icone: AlertTriangle, cor: 'text-amber-500' },
  falha: { icone: XCircle, cor: 'text-red-500' },
  info: { icone: Info, cor: 'text-sky-500' },
}
const mes = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }

/** Master: o que falta para o agente Fornecedores com IA funcionar para os clientes, com o estado real de cada etapa. */
export default function PassoAPassoFornecedores() {
  const modulos = useQuery({ queryKey: ['admin-modulos'], retry: false, queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_modulos'); if (error) throw error; return (data ?? {}) as Record<string, { estado: string }>
  } })
  const saude = useQuery({ queryKey: ['saude-resumo'], retry: false, staleTime: 60_000, queryFn: () => acaoSaude('saude_resumo') })
  const planos = useQuery({ queryKey: ['admin-planos-limites'], retry: false, queryFn: async () => {
    const { data, error } = await supabase.from('plataforma_planos').select('id,nome,ativo,limites_ia').order('mensal_centavos'); if (error) throw error
    return (data ?? []) as { id: string; nome: string; ativo: boolean; limites_ia: Record<string, number | null> | null }[]
  } })
  const consumo = useQuery({ queryKey: ['admin-consumo-ia', mes().slice(0, 7)], retry: false, queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_consumo_ia', { p_mes: mes() }); if (error) throw error
    return data as { linhas: { org_id: string; agente: string; novas: number }[] }
  } })
  const carregando = [modulos, saude, planos].some((q) => q.isLoading)
  const passos = passosFornecedores({ modulos: modulos.data, diagnostico: saude.data?.diagnostico, planos: planos.data, consumo: consumo.data?.linhas })
  const pendentes = passos.filter((p) => p.estado === 'falha').length

  return (
    <Card className="mb-5 space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold"><Users className="h-5 w-5 text-primary" />Fornecedores com IA: passo a passo</h2>
          <p className="mt-1 text-sm text-muted-foreground">O cliente abre em Agentes de IA → Fornecedores com IA, ou pelo botão "Encontrar fornecedores" do Cotador e da oportunidade. Cada busca conta uma no limite do plano.</p>
          <Link to="/master/fornecedores" className="mt-1 inline-block text-sm font-semibold text-primary hover:underline">Fazer uma busca pelo master (para você ou na conta de um cliente)</Link>
        </div>
        {!carregando && <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', pendentes ? 'bg-red-500/10 text-red-600 dark:text-red-300' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300')}>{pendentes ? `${pendentes} pendência(s)` : 'Pronto para os clientes'}</span>}
      </div>
      {carregando ? <Carregando /> : (
        <ol className="space-y-3">
          {passos.map((p, i) => {
            const { icone: Icone, cor } = ICONE[p.estado]
            return (
              <li key={p.id} className="flex gap-3 rounded-lg border p-3">
                <Icone className={cn('mt-0.5 h-5 w-5 shrink-0', cor)} aria-label={p.estado} />
                <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{i + 1}. {p.titulo}</p>
                    <p className="mt-0.5 break-words text-sm text-muted-foreground">{p.detalhe}</p>
                  </div>
                  <Link to={p.link} className="mt-1.5 inline-block shrink-0 text-sm font-semibold text-primary hover:underline sm:mt-0">{p.acao}</Link>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}
