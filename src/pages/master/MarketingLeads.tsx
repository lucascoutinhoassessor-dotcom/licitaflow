import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

const etapas = { novo: 'Novo lead', contatado: 'Contato iniciado', qualificado: 'Lead qualificado', arquivado: 'Arquivado' }
type Etapa = keyof typeof etapas

interface Lead {
  id: string
  campanha: string
  email: string
  respostas: Record<string, { pergunta: string; valor: string }>
  origem: Record<string, string>
  finalidade: string
  promocional: boolean
  criado_em: string
  etapa: Etapa
}

const tamanho = 25
const botao = 'rounded-md border px-3 py-2 text-sm disabled:opacity-50'
const data = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })

export default function MarketingLeads() {
  const [pagina, setPagina] = useState(0)
  const [filtro, setFiltro] = useState<Etapa | ''>('')
  const [email, setEmail] = useState('')
  const [busca, setBusca] = useState('')
  const [erro, setErro] = useState('')
  const [dias, setDias] = useState<number | null>(null)
  const [aviso, setAviso] = useState('')
  const qc = useQueryClient()
  const leads = useQuery({
    queryKey: ['marketing-leads', pagina, filtro, busca],
    queryFn: async ({ signal }) => {
      let consulta = supabase.from('marketing_leads').select('*', { count: 'exact' })
      if (filtro) consulta = consulta.eq('etapa', filtro)
      if (busca) consulta = consulta.ilike('email', `%${busca.replace(/[\\%_]/g, caractere => '\\' + caractere)}%`)
      const { data, count, error } = await consulta.order('criado_em', { ascending: false }).order('id')
        .range(pagina * tamanho, (pagina + 1) * tamanho - 1).abortSignal(signal)
      if (error) throw error
      return { itens: data as Lead[], total: count ?? 0 }
    },
  })
  const alterar = useMutation({
    mutationFn: async ({ id, etapa }: { id: string; etapa?: Etapa }) => {
      const tabela = supabase.from('marketing_leads')
      const { error } = await (etapa ? tabela.update({ etapa }).eq('id', id) : tabela.delete().eq('id', id))
      if (error) throw error
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['marketing-leads'] }) },
    onError: () => setErro('Não foi possível atualizar o lead. Tente novamente.'),
  })
  const config = useQuery({
    queryKey: ['marketing-config'],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('marketing_config').select('retencao_leads_dias').eq('id', true).abortSignal(signal).single()
      if (error) throw error
      return data.retencao_leads_dias as number
    },
  })
  const salvarRetencao = useMutation({
    mutationFn: async (prazo: number) => {
      const { error } = await supabase.from('marketing_config').update({ retencao_leads_dias: prazo }).eq('id', true)
      if (error) throw error
    },
    onSuccess: async () => {
      setAviso('Prazo de retenção salvo.')
      setDias(null)
      await qc.invalidateQueries({ queryKey: ['marketing-config'] })
    },
    onError: () => setAviso('Não foi possível salvar a retenção. Tente novamente.'),
  })

  function pesquisar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    setPagina(0)
    setBusca(email.trim())
  }

  return <section className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">Central de Leads</h1>
      <Link className="text-sm underline" to="/master/campanhas">Voltar para Campanhas</Link>
    </header>
    <form onSubmit={pesquisar} className="flex flex-wrap items-end gap-3 rounded-xl border p-4">
      <label className="grid gap-1 text-sm">Buscar por e-mail
        <input className={botao + ' bg-background'} value={email} maxLength={254} onChange={e => setEmail(e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm">Etapa
        <select className={botao + ' bg-background'} value={filtro} onChange={e => { setFiltro(e.target.value as Etapa | ''); setPagina(0) }}>
          <option value="">Todas</option>
          {Object.entries(etapas).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
        </select>
      </label>
      <button className={botao}>Buscar</button>
    </form>
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer font-semibold">Retenção de dados</summary>
      <p className="mt-2 text-sm text-muted-foreground">Os dados de leads vencidos são excluídos em lotes diários. O prazo é contado a partir da captação.</p>
      {config.isError && <p role="alert">Não foi possível consultar a retenção. <button type="button" className="underline" onClick={() => void config.refetch()}>Tentar novamente</button></p>}
      {config.data && <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={e => {
        e.preventDefault()
        if (dias === null || dias < 30 || dias > 730) return
        if (dias < config.data && !window.confirm('Reduzir a retenção pode excluir leads antigos na próxima execução. Confirmar?')) return
        setAviso('')
        salvarRetencao.mutate(dias)
      }}>
        <label className="grid gap-1 text-sm">Prazo em dias
          <input className={botao + ' bg-background'} type="number" min={30} max={730} value={dias ?? config.data} required
            onChange={e => setDias(e.target.valueAsNumber || null)} />
        </label>
        <button className={botao} disabled={salvarRetencao.isPending || dias === null}>Salvar retenção</button>
      </form>}
      {aviso && <p className="mt-2 text-sm" role="status">{aviso}</p>}
    </details>
    {leads.isPending && <p role="status">Carregando leads…</p>}
    {leads.isError && <p role="alert">Não foi possível carregar os leads. <button className="underline" onClick={() => void leads.refetch()}>Tentar novamente</button></p>}
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {leads.data && <p className="text-sm text-muted-foreground">{leads.data.total} lead(s)</p>}
    {leads.data?.itens.map(lead => <article key={lead.id} className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="break-all font-semibold">{lead.email}</h2>
        <span className="text-sm text-muted-foreground">{data.format(new Date(lead.criado_em))}</span>
      </div>
      <p className="text-sm">Campanha <span className="font-medium">{lead.campanha}</span></p>
      <label className="flex flex-wrap items-center gap-2 text-sm">Etapa
        <select className={botao + ' bg-background'} value={lead.etapa} disabled={alterar.isPending}
          onChange={e => { setErro(''); alterar.mutate({ id: lead.id, etapa: e.target.value as Etapa }) }}>
          {Object.entries(etapas).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
        </select>
      </label>
      <details className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Respostas e origem</summary>
        <dl className="mt-3 grid gap-2 break-words">
          {Object.values(lead.respostas).map((resp, i) => <div key={i}><dt className="font-medium">{resp.pergunta}</dt><dd>{resp.valor}</dd></div>)}
          {Object.entries(lead.origem).map(([chave, valor]) => <div key={chave}><dt className="font-medium">{chave}</dt><dd>{valor}</dd></div>)}
          <div><dt className="font-medium">Finalidade do atendimento</dt><dd>{lead.finalidade}</dd></div>
          <div><dt className="font-medium">Autorizou comunicações promocionais</dt><dd>{lead.promocional ? 'Sim' : 'Não'}</dd></div>
        </dl>
        <button type="button" className={botao + ' mt-4 text-destructive'} disabled={alterar.isPending} onClick={() => {
          if (!window.confirm('Excluir este lead e suas respostas?')) return
          setErro('')
          alterar.mutate({ id: lead.id })
        }}>Excluir lead</button>
      </details>
    </article>)}
    {(pagina > 0 || (leads.data?.total ?? 0) > tamanho) && <div className="flex items-center gap-3">
      <button className={botao} disabled={pagina === 0} onClick={() => setPagina(p => p - 1)}>Anterior</button>
      <span className="text-sm">Página {pagina + 1}</span>
      <button className={botao} disabled={(pagina + 1) * tamanho >= (leads.data?.total ?? 0)} onClick={() => setPagina(p => p + 1)}>Próxima</button>
    </div>}
  </section>
}
