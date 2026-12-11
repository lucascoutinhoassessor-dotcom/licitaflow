import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CircleDot, FileSignature, Plus, Search } from 'lucide-react'
import MenuFiltros, { ChipFiltro, SecaoFiltro } from '@/components/MenuFiltros'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { Aviso, Badge, Button, CabecalhoPagina, Campo, Card, Carregando, Input, Modal, Select, Textarea, Vazio } from '@/components/ui'
import { SeletorEmpresa, useEmpresaPadrao } from '@/components/Situacoes'
import { STATUS_CONTRATO, TIPOS_CONTRATO } from '@/lib/dominio'
import { diasAte, formatarData, formatarMoeda } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import { useNomeEmpresa, useSalvar } from '@/hooks/useDados'
import { useContratosDoFluxo, useEmpenhosDoFluxo } from '@/hooks/useFluxoContratual'
import { somarValores, hojeBrasilia } from '@/lib/fluxoContratual'
import { BaixarRelatorioContratual } from '@/components/BaixarRelatorioContratual'
import { useOrg } from '@/providers/OrgProvider'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { useRecursos } from '@/hooks/useModulos'
import type { Contrato, Empenho, Processo } from '@/types/db'
import { lerNumeroBR } from '@/lib/numero'

const num = lerNumeroBR

/** Mantém um único prazo de fim de vigência por contrato: cria, atualiza a data ou conclui quando o contrato deixa de estar ativo. */
async function sincronizarPrazoVigencia(c: Contrato, edicao: boolean): Promise<string | null> {
  const titulo = `Fim de vigência · ${TIPOS_CONTRATO[c.tipo]} ${c.numero ?? ''}`.trim()
  const dataHora = c.fim_vigencia ? new Date(`${c.fim_vigencia}T09:00:00-03:00`).toISOString() : null
  const ativo = c.status === 'ativo'
  let existentes: { id: string; concluido: boolean; data_hora: string }[] = []
  if (edicao) {
    const { data, error } = await supabase.from('prazos').select('id, concluido, data_hora').eq('org_id', c.org_id).eq('contrato_id', c.id).eq('tipo', 'vigencia')
    if (error) return 'O contrato foi salvo, mas o prazo de fim de vigência não pôde ser atualizado.'
    existentes = data ?? []
  }
  let erro = null
  if (!existentes.length) {
    if (dataHora && ativo) {
      ({ error: erro } = await supabase.from('prazos').insert({
        org_id: c.org_id, empresa_id: c.empresa_id, contrato_id: c.id, tipo: 'vigencia', titulo, data_hora: dataHora, origem: 'sistema',
      }))
    }
  } else {
    const ids = existentes.map(p => p.id)
    if (!dataHora) ({ error: erro } = await supabase.from('prazos').delete().eq('org_id', c.org_id).in('id', ids))
    else {
      // Contrato encerrado, suspenso ou rescindido não deve mais disparar alerta; nova data reabre o prazo.
      const mudouData = existentes.some(p => Date.parse(p.data_hora) !== Date.parse(dataHora))
      const conclusao = !ativo ? (existentes.every(p => p.concluido) ? {} : { concluido: true, concluido_em: new Date().toISOString() })
        : mudouData ? { concluido: false, concluido_em: null } : {}
      ;({ error: erro } = await supabase.from('prazos').update({ titulo, data_hora: dataHora, empresa_id: c.empresa_id, ...conclusao })
        .eq('org_id', c.org_id).in('id', ids))
    }
  }
  return erro ? 'O contrato foi salvo, mas o prazo de fim de vigência não pôde ser atualizado.' : null
}

export function ContratoForm({ contrato, processo, aoSalvar }: { contrato?: Contrato; processo?: Processo | null; aoSalvar: (c: Contrato) => void }) {
  const padrao = useEmpresaPadrao()
  const [f, setF] = useState({
    empresa_id: contrato?.empresa_id ?? processo?.empresa_id ?? padrao,
    processo_id: contrato?.processo_id ?? processo?.id ?? '',
    tipo: contrato?.tipo ?? (processo?.modalidade === 'dispensa_eletronica' ? 'empenho_direto' : 'contrato'),
    numero: contrato?.numero ?? '',
    orgao_nome: contrato?.orgao_nome ?? processo?.orgao_nome ?? '',
    orgao_cnpj: contrato?.orgao_cnpj ?? processo?.orgao_cnpj ?? '',
    objeto: contrato?.objeto ?? processo?.objeto ?? '',
    valor_total: (() => {
      const v = contrato?.valor_total ?? processo?.valor_adjudicado ?? processo?.valor_proposto ?? processo?.valor_estimado
      return v != null ? String(v).replace('.', ',') : ''
    })(),
    inicio_vigencia: contrato?.inicio_vigencia ?? '',
    fim_vigencia: contrato?.fim_vigencia ?? '',
    status: contrato?.status ?? 'ativo',
    gestor_orgao: contrato?.gestor_orgao ?? '',
    observacoes: contrato?.observacoes ?? '',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const { salvar } = useSalvar('contratos', ['prazos'])
  const qc = useQueryClient()

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (!f.empresa_id) return toast.error('Selecione a empresa.')
    const valor = num(f.valor_total)
    if (valor != null && (Number.isNaN(valor) || valor < 0)) return toast.error('Informe um valor total válido, como 10.000,00.')
    if (f.inicio_vigencia && f.fim_vigencia && f.fim_vigencia < f.inicio_vigencia) return toast.error('O fim da vigência não pode ser anterior ao início.')
    let c: Contrato
    try { c = (await salvar.mutateAsync({ id: contrato?.id, dados: { ...f, valor_total: valor } })) as Contrato } catch { return }
    // Fim de vigência vira prazo automático e acompanha as mudanças do contrato.
    const avisoPrazo = await sincronizarPrazoVigencia(c, !!contrato)
    qc.invalidateQueries({ queryKey: ['prazos'] })
    toast.success(contrato ? 'Contrato atualizado.' : 'Contrato cadastrado.')
    if (avisoPrazo) toast.warning(avisoPrazo)
    aoSalvar(c)
  }

  return (
    <form onSubmit={enviar} className="space-y-4">
      {!contrato && !processo && <SeletorEmpresa valor={f.empresa_id} aoMudar={(v) => setF((x) => ({ ...x, empresa_id: v }))} id="ct-empresa" />}
      {processo && <div className="rounded-md bg-muted/60 px-3 py-2 text-sm">Vinculado ao processo: <strong>{processo.numero ? `${processo.numero} · ` : ''}{processo.objeto}</strong></div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Tipo" htmlFor="ct-tipo">
          <Select id="ct-tipo" value={f.tipo} onChange={set('tipo')}>
            {Object.entries(TIPOS_CONTRATO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Campo>
        <Campo rotulo="Número" htmlFor="ct-num">
          <Input id="ct-num" value={f.numero} onChange={set('numero')} placeholder="ex.: 045/2026" />
        </Campo>
      </div>
      <Campo rotulo="Órgão" htmlFor="ct-orgao">
        <Input id="ct-orgao" value={f.orgao_nome} onChange={set('orgao_nome')} />
      </Campo>
      <Campo rotulo="Objeto" htmlFor="ct-obj">
        <Textarea id="ct-obj" rows={2} value={f.objeto} onChange={set('objeto')} />
      </Campo>
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo rotulo="Valor total (R$)" htmlFor="ct-valor">
          <Input id="ct-valor" inputMode="decimal" value={f.valor_total} onChange={set('valor_total')} placeholder="0,00" />
        </Campo>
        <Campo rotulo="Início da vigência" htmlFor="ct-ini">
          <Input id="ct-ini" type="date" value={f.inicio_vigencia} onChange={set('inicio_vigencia')} />
        </Campo>
        <Campo rotulo="Fim da vigência" htmlFor="ct-fim">
          <Input id="ct-fim" type="date" value={f.fim_vigencia} onChange={set('fim_vigencia')} />
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Status" htmlFor="ct-status">
          <Select id="ct-status" value={f.status} onChange={set('status')}>
            {Object.entries(STATUS_CONTRATO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Campo>
        <Campo rotulo="Gestor/fiscal no órgão" htmlFor="ct-gestor">
          <Input id="ct-gestor" value={f.gestor_orgao} onChange={set('gestor_orgao')} />
        </Campo>
      </div>
      <Campo rotulo="Observações" htmlFor="ct-obs">
        <Textarea id="ct-obs" rows={2} value={f.observacoes} onChange={set('observacoes')} />
      </Campo>
      <Button type="submit" className="w-full" carregando={salvar.isPending}>{contrato ? 'Salvar contrato' : 'Cadastrar contrato'}</Button>
    </form>
  )
}

export function BadgeVigencia({ c }: { c: Contrato }) {
  if (c.status !== 'ativo') return <Badge>{STATUS_CONTRATO[c.status]}</Badge>
  if (!c.fim_vigencia) return <Badge cor="verde">Ativo</Badge>
  const d = diasAte(c.fim_vigencia)
  if (d < 0) return <Badge cor="vermelho">Vigência encerrada</Badge>
  if (d <= 30) return <Badge cor="amarelo">Vence em {d}d</Badge>
  return <Badge cor="verde">Ativo · até {formatarData(c.fim_vigencia)}</Badge>
}

export default function Contratos() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { podeEditar, empresa, empresas } = useOrg()
  const { estado, estados } = useRecursos()
  const podeCriar = podeEditar && estado('recurso-criar-contrato') === 'liberado'
  const nomeEmpresa = useNomeEmpresa()
  const [busca, setBusca] = useState('')
  const [status, setStatus] = useState('')
  const [novo, setNovo] = useState(false)
  const [processo, setProcesso] = useState<Processo | null>(null)
  const q = useContratosDoFluxo()
  const empenhos = useEmpenhosDoFluxo(q.data ?? [])
  const mostrarEmpresa = !empresa && empresas.length > 1
  useEffect(() => {
    if (!podeCriar) { setNovo(false); setProcesso(null) }
  }, [podeCriar])

  // Vindo de um processo ganho: abre o formulário já preenchido
  useEffect(() => {
    const pid = params.get('processo')
    if (!pid || estados === null) return
    const limparProcesso = () => {
      const restantes = new URLSearchParams(params)
      restantes.delete('processo')
      setParams(restantes, { replace: true })
    }
    if (!podeCriar) { limparProcesso(); return }
    let atual = true
    supabase.from('processos').select('*').eq('id', pid).maybeSingle().then(({ data }) => {
      if (!atual) return
      if (data) {
        setProcesso(data as Processo)
        setNovo(true)
      }
      limparProcesso()
    })
    return () => { atual = false }
  }, [params, setParams, podeCriar, estados])

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return (q.data ?? []).filter((c) => (!status || c.status === status) && (!t || `${c.numero} ${c.orgao_nome} ${c.objeto}`.toLowerCase().includes(t)))
  }, [q.data, busca, status])

  const mEmpenhos = useMemo(() => {
    const mapa = new Map<string, Empenho[]>()
    for (const e of empenhos.data ?? []) {
      if (e.status === 'cancelado' || !e.contrato_id) continue
      const lista = mapa.get(e.contrato_id) ?? []
      lista.push(e)
      mapa.set(e.contrato_id, lista)
    }
    return mapa
  }, [empenhos.data])
  const executado = (id: string) => empenhos.isError || empenhos.isLoading ? null : somarValores(mEmpenhos.get(id) ?? [], e => e.valor) ?? 0
  const empresaEscopo = empresa?.nome_fantasia || empresa?.razao_social || 'Todas as empresas visíveis'
  const statusEscopo = status ? STATUS_CONTRATO[status as keyof typeof STATUS_CONTRATO] : 'Todos os status'
  function relatorio() {
    return {
      titulo: 'Contratos e atas',
      escopo: `Empresa: ${empresaEscopo} | Situação: ${statusEscopo} | Busca: ${busca.trim() || 'Sem filtro'} | Emissão: ${formatarData(hojeBrasilia())}`,
      secoes: [{
        titulo: `${lista.length} contrato(s) ou ata(s) no recorte`,
        linhas: lista.map(c => {
          const emp = executado(c.id)
          const saldo = c.valor_total != null && emp != null ? c.valor_total - emp : null
          return `${TIPOS_CONTRATO[c.tipo]} ${c.numero || 'sem número'} · ${STATUS_CONTRATO[c.status]} · ${nomeEmpresa(c.empresa_id) || 'Empresa não informada'}\n${c.orgao_nome || 'Órgão não informado'} · ${c.objeto || 'Objeto não informado'}\nVigência: ${formatarData(c.inicio_vigencia)} a ${formatarData(c.fim_vigencia)} | Valor: ${formatarMoeda(c.valor_total)} | Empenhado: ${formatarMoeda(emp)} | Saldo a empenhar: ${formatarMoeda(saldo)}`
        }),
      }],
    }
  }

  return (
    <>
      <CabecalhoPagina
        titulo="Contratos e atas"
        descricao="Pós-pregão sob controle: vigências, saldos, empenhos, entregas e faturamento."
        acoes={<div className="flex flex-wrap gap-2">
          <RecursoLiberado id="recurso-exportar-contratos-pdf"><BaixarRelatorioContratual rotulo="Baixar relatório PDF" nome={`contratos-${empresaEscopo}-${statusEscopo}`} gerar={relatorio}
            desabilitado={!lista.length || q.isError || empenhos.isError || q.isFetching || empenhos.isFetching} /></RecursoLiberado>
          {podeEditar && <RecursoLiberado id="recurso-criar-contrato"><Button onClick={() => { setProcesso(null); setNovo(true) }}><Plus className="h-4 w-4" /> Novo contrato</Button></RecursoLiberado>}
        </div>}
      />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar por número, órgão ou objeto" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <MenuFiltros ativos={status ? 1 : 0} aoLimpar={() => setStatus('')}>
          <SecaoFiltro icone={CircleDot} cor="verde" titulo="Situação do contrato" descricao={status ? STATUS_CONTRATO[status as keyof typeof STATUS_CONTRATO] : 'Todos os contratos'}>
            <div className="grid grid-cols-2 gap-1.5">
              <ChipFiltro ativo={!status} onClick={() => setStatus('')} className="rounded-md">Todos</ChipFiltro>
              {Object.entries(STATUS_CONTRATO).map(([k, v]) => <ChipFiltro key={k} ativo={status === k} onClick={() => setStatus(k)} className="rounded-md">{v}</ChipFiltro>)}
            </div>
          </SecaoFiltro>
        </MenuFiltros>
      </div>

      {empenhos.isError && !q.isError && <div className="mb-3"><Aviso>Os empenhos não foram carregados. Os saldos e a exportação aguardam a consulta completa.</Aviso>
        <Button tamanho="sm" variante="contorno" className="mt-2" onClick={() => void empenhos.refetch()}>Tentar empenhos novamente</Button>
      </div>}

      {q.isError ? (
        <><Aviso>Não foi possível carregar os contratos.</Aviso><Button variante="contorno" className="mt-2" onClick={() => void q.refetch()}>Tentar novamente</Button></>
      ) : q.isLoading ? (
        <Carregando />
      ) : (q.data?.length ?? 0) === 0 ? (
        <Vazio
          icone={FileSignature}
          titulo="Nenhum contrato ainda"
          texto="Quando ganhar um processo, cadastre o contrato, a ata de registro de preço ou o empenho direto para acompanhar saldo, entregas e pagamentos."
          acao={podeEditar && <RecursoLiberado id="recurso-criar-contrato"><Button onClick={() => { setProcesso(null); setNovo(true) }}><Plus className="h-4 w-4" /> Novo contrato</Button></RecursoLiberado>}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {lista.map((c) => {
            const exec = executado(c.id)
            const pct = c.valor_total && exec != null ? Math.max(0, Math.min(100, (exec / c.valor_total) * 100)) : 0
            return (
              <Link key={c.id} to={`/app/contratos/${c.id}`}>
                <Card className="h-full p-5 transition hover:border-primary/40 hover:shadow">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs text-muted-foreground">{TIPOS_CONTRATO[c.tipo]}{c.numero ? ` · ${c.numero}` : ''}</div>
                    <BadgeVigencia c={c} />
                  </div>
                  <div className="mt-1 line-clamp-2 font-medium">{c.objeto || 'Sem objeto'}</div>
                  <div className="mt-1 truncate text-sm text-muted-foreground">{c.orgao_nome}{mostrarEmpresa ? ` · ${nomeEmpresa(c.empresa_id)}` : ''}</div>
                  <div className="mt-4 flex justify-between text-xs text-muted-foreground">
                    <span>Empenhado {formatarMoeda(exec)}</span>
                    <span>de {formatarMoeda(c.valor_total)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-accent" style={{ width: `${pct}%` }} />
                  </div>
                </Card>
              </Link>
            )
          })}
          {lista.length === 0 && <div className="col-span-full p-8 text-center text-sm text-muted-foreground">Nenhum contrato com esses filtros.</div>}
        </div>
      )}

      <Modal aberto={novo && podeCriar} aoFechar={() => setNovo(false)} titulo="Novo contrato">
        {novo && podeCriar && <ContratoForm processo={processo} aoSalvar={(c) => { setNovo(false); navigate(`/app/contratos/${c.id}`) }} />}
      </Modal>
    </>
  )
}
