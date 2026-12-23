import { lazy, Suspense, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Calculator, FileSpreadsheet } from 'lucide-react'
import { Aviso, Badge, CabecalhoPagina, Card, Carregando, Select, Vazio } from '@/components/ui'
import { CurvaABC } from '@/components/CurvaABC'
import { useLista } from '@/hooks/useDados'
import { useModulos } from '@/hooks/useModulos'
import { ETAPAS_FINAIS } from '@/lib/dominio'
import { estadoPlanilhasEngenharia } from '@/lib/pilotoPlanilhasEngenharia'
import { mensagemErro, supabase } from '@/lib/supabase'
import { useAuth } from '@/providers/AuthProvider'
import { useOrg } from '@/providers/OrgProvider'
import type { Processo, ProcessoItem } from '@/types/db'

const PlanilhasEngenharia = lazy(() => import('@/components/PlanilhasEngenharia'))

/** Planilhas: curva ABC dos itens de um processo e planilhas de engenharia (liberadas pelo master). */
export default function Planilhas() {
  const { org, organizacoes, carregando: carregandoOrg } = useOrg()
  const { user, session, carregando: carregandoSessao, recuperandoSenha } = useAuth()
  const { estados, carregando: carregandoModulos } = useModulos()
  const engenharia = estadoPlanilhasEngenharia({
    org, organizacoes, estados, usuarioId: user?.id, sessaoUsuarioId: session?.user.id,
    carregando: carregandoOrg || carregandoSessao || carregandoModulos || recuperandoSenha,
  })
  return (
    <>
      <CabecalhoPagina titulo="Planilhas" descricao="Curva ABC dos itens dos seus processos e planilhas de orçamento, prontas para baixar." />
      <CurvaDoProcesso />
      {engenharia === 'liberado' && <Suspense fallback={<Carregando />}><PlanilhasEngenharia /></Suspense>}
      {engenharia === 'em_breve' && (
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-semibold"><FileSpreadsheet className="h-4 w-4 text-primary" />Planilhas de engenharia <Badge cor="amarelo">Em breve</Badge></h2>
          <p className="mt-1 text-sm text-muted-foreground">Orçamento de obras e serviços com e sem BDI, curva ABC e cronograma por etapas, com exportação para Excel e PDF.</p>
        </Card>
      )}
    </>
  )
}

function CurvaDoProcesso() {
  const { org } = useOrg()
  const processos = useLista<Processo>('processos', { porEmpresa: false, ordem: ['data_abertura', true] })
  const ativos = (processos.data ?? []).filter((p) => !ETAPAS_FINAIS.includes(p.etapa) && !p.arquivado_em)
  const [params] = useSearchParams()
  const [escolhido, setEscolhido] = useState(params.get('processo') ?? '')
  const id = (ativos.some((x) => x.id === escolhido) ? escolhido : '') || ativos[0]?.id || ''
  const p = ativos.find((x) => x.id === id)
  const itens = useQuery({
    queryKey: ['processo_itens', 'curva-abc', org?.id, id],
    enabled: !!org && !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('processo_itens').select('*').eq('org_id', org!.id).eq('processo_id', id).order('numero_item')
      if (error) throw error
      return (data ?? []) as ProcessoItem[]
    },
  })
  if (processos.isLoading) return <Carregando />
  if (!ativos.length) {
    return <Vazio icone={Calculator} titulo="Nenhum processo em andamento" texto="A curva ABC usa os itens de um processo. Adicione um edital pela tela de Oportunidades ou pelo Radar." />
  }
  return (
    <section className="mb-5">
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="planilhas-processo" className="text-sm font-medium sm:w-40">Processo</label>
        <Select id="planilhas-processo" className="h-10 min-w-0 flex-1" value={id} onChange={(e) => setEscolhido(e.target.value)}>
          {ativos.map((x) => <option key={x.id} value={x.id}>{[x.numero, x.objeto.slice(0, 90)].filter(Boolean).join(' · ')}</option>)}
        </Select>
        {p && <Link to={`/app/agentes/cotador/${p.id}`} className="text-sm font-medium text-primary hover:underline">Abrir no estudo de preços</Link>}
      </div>
      {itens.isLoading ? <Carregando /> : itens.isError ? <Aviso>{mensagemErro(itens.error)}</Aviso> : !itens.data?.length ? (
        <Card className="p-5 text-sm text-muted-foreground">Este processo ainda não tem itens. Importe os itens do edital no <Link to={`/app/agentes/cotador/${id}`} className="font-medium text-primary hover:underline">estudo de preços</Link> ou cadastre na aba Itens do processo.</Card>
      ) : p && (
        <CurvaABC key={id} itens={itens.data} processo={[p.numero, p.objeto.slice(0, 120)].filter(Boolean).join(' · ')} orgao={p.orgao_nome} nomeArquivo={p.numero ?? p.id.slice(0, 8)} />
      )}
    </section>
  )
}
