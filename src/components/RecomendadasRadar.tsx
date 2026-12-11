import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useModulos } from '@/hooks/useModulos'
import { aderencia, faltam, linkSugestao, type SugestaoRadar } from '@/lib/radar'
import { formatarMoeda } from '@/lib/format'
import { Badge, Card } from '@/components/ui'

const QUANTAS = 4

/**
 * "Recomendadas para você" no painel: as sugestões novas do Radar com maior aderência e o motivo do match.
 * Só aparece quando o módulo de agentes está liberado (ou em teste) e há sugestões em aberto; não mostra nada em caso de falha.
 */
export default function RecomendadasRadar() {
  const { org, empresa } = useOrg()
  const { estado } = useModulos()
  const liberado = ['liberado', 'teste'].includes(estado('/app/agentes/radar'))
  const q = useQuery({
    queryKey: ['radar-recomendadas', org?.id, empresa?.id ?? null],
    enabled: !!org && liberado,
    staleTime: 120_000,
    retry: false,
    queryFn: async () => {
      let consulta = supabase.from('radar_sugestoes')
        .select('id, org_id, empresa_id, controle, objeto, orgao, uf, valor, encerramento, pontuacao, motivos', { count: 'exact' })
        .eq('org_id', org!.id).eq('status', 'nova')
        .or(`encerramento.is.null,encerramento.gt.${new Date().toISOString()}`)
      if (empresa) consulta = consulta.eq('empresa_id', empresa.id)
      const { data, error, count } = await consulta.order('pontuacao', { ascending: false }).order('encerramento').limit(QUANTAS)
      if (error) throw error
      return { lista: (data ?? []) as SugestaoRadar[], total: count ?? 0 }
    },
  })
  const lista = q.data?.lista ?? []
  if (!liberado || !lista.length) return null
  const total = q.data?.total ?? lista.length

  return (
    <Card className="mt-6 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="h-5 w-5 text-primary" /> Recomendadas para você</h2>
        <Link to="/app/agentes/radar" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
          {total > lista.length ? `Ver todas (${total})` : 'Abrir o Radar'} <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Editais abertos que combinam com o perfil das suas empresas, encontrados pelo Radar.</p>
      <ul className="mt-4 grid gap-3 md:grid-cols-2">
        {lista.map((s) => {
          const a = aderencia(s.pontuacao)
          const motivo = Array.isArray(s.motivos) ? s.motivos[0] : null
          return (
            <li key={s.id}>
              <Link to={linkSugestao(s)} className="group flex h-full flex-col gap-1.5 rounded-xl border p-3 transition hover:border-primary/40 hover:bg-muted/30">
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge cor={a.cor}>{a.rotulo}</Badge>
                  {s.encerramento && <span>{faltam(s.encerramento)}</span>}
                  {s.valor != null && s.valor > 0 && <span className="font-medium text-foreground">{formatarMoeda(s.valor)}</span>}
                </span>
                <span className="line-clamp-2 text-sm font-medium group-hover:text-primary">{s.objeto || s.controle}</span>
                <span className="truncate text-xs text-muted-foreground">{[s.orgao, s.uf].filter(Boolean).join(' · ')}</span>
                {motivo && <span className="line-clamp-1 text-xs text-emerald-700 dark:text-emerald-400">Por quê: {motivo}</span>}
              </Link>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
