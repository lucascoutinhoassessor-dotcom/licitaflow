import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { slugValido } from '@/lib/campanhas'

const etapas = [
  { id: 'novo', label: 'Novos leads' },
  { id: 'contatado', label: 'Contato iniciado' },
  { id: 'qualificado', label: 'Qualificados' },
  { id: 'arquivado', label: 'Arquivados' },
]
const campo = 'mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm'

export default function MarketingVisaoGeral() {
  const [dias, setDias] = useState('30')
  const [campanha, setCampanha] = useState('')
  const filtroValido = !campanha || slugValido(campanha)
  const resumo = useQuery({
    queryKey: ['marketing-resumo', dias, campanha],
    enabled: filtroValido,
    queryFn: async ({ signal }) => {
      const desde = new Date(Date.now() - Number(dias) * 86400000).toISOString()
      return Promise.all(etapas.map(async etapa => {
        let consulta = supabase.from('marketing_leads').select('id', { count: 'exact', head: true })
          .gte('criado_em', desde).eq('etapa', etapa.id)
        if (campanha) consulta = consulta.eq('campanha', campanha)
        const { count, error } = await consulta.abortSignal(signal)
        if (error) throw error
        return { ...etapa, total: count ?? 0 }
      }))
    },
  })
  const total = resumo.data?.reduce((soma, etapa) => soma + etapa.total, 0)

  return <section className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-2xl font-bold">Visão geral de marketing</h1>
      <div className="flex gap-4 text-sm">
        <Link className="underline" to="/master/campanhas">Campanhas</Link>
        <Link className="underline" to="/master/marketing/leads">Central de Leads</Link>
      </div>
    </header>
    <div className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Período de captação
        <select className={campo} value={dias} onChange={e => setDias(e.target.value)}>
          <option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option>
        </select>
      </label>
      <label className="text-sm font-medium">Endereço da campanha
        <input className={campo} value={campanha} maxLength={64} placeholder="Todas as campanhas" onChange={e => setCampanha(e.target.value)} />
      </label>
    </div>
    {!filtroValido && <p role="alert">Informe o endereço com letras minúsculas, números e hífens.</p>}
    {filtroValido && resumo.isPending && <p role="status">Consultando dados comerciais…</p>}
    {resumo.isError && <p role="alert">Não foi possível consultar os dados. <button className="underline" onClick={() => void resumo.refetch()}>Tentar novamente</button></p>}
    {resumo.data && <div className="space-y-5 rounded-xl border p-5">
      <div>
        <h2 className="text-sm font-medium text-muted-foreground">Leads captados no período</h2>
        <p className="mt-1 text-4xl font-bold tabular-nums">{total}</p>
      </div>
      <ul className="grid gap-4" aria-label="Leads por etapa atual">
        {resumo.data.map(etapa => <li key={etapa.id}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><span>{etapa.label}</span><strong>{etapa.total}</strong></div>
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${total ? 100 * etapa.total / total : 0}%` }} />
          </div>
        </li>)}
      </ul>
    </div>}
    <dl className="grid gap-3 rounded-xl border p-4 text-sm sm:grid-cols-2">
      {['Audiência e retenção da VSL', 'Vendas e receita atribuída', 'Custos e retorno de anúncios', 'Conversão do checkout'].map(metrica =>
        <div key={metrica}><dt className="font-medium">{metrica}</dt><dd className="text-muted-foreground">Não disponível</dd></div>)}
    </dl>
  </section>
}
