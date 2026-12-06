import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Sparkles, Users } from 'lucide-react'
import { fetchComSessao, mensagemErro, supabase } from '@/lib/supabase'
import { ETAPAS_FINAIS } from '@/lib/dominio'
import { formatarData } from '@/lib/format'
import { buscarCompra, partesControle } from '@/lib/importarOportunidade'
import { consultarItens } from '@/lib/filtrosOportunidades'
import { MAX_ITENS_BUSCA, UFS, chaveItem, itensDaOportunidade, type BuscaFornecedores, type ItemBusca, type ItemSemCodigo } from '@/lib/fornecedoresIA'
import { itensDoProcessoComEdital } from '@/lib/fornecedoresItens'
import { EscolherCatalogo, Resultado, SeletorItens } from '@/components/FornecedoresResultado'
import { cn } from '@/lib/utils'
import type { Processo, ProcessoItem } from '@/types/db'
import { Aviso, Button, CabecalhoPagina, Card, Carregando, Input, Select, Textarea } from '@/components/ui'

type Origem = 'processo' | 'oportunidade' | 'livre'
interface OrgMaster { id: string; nome: string; dono_email: string | null; plano: string }
interface ProcessoMaster { id: string; numero: string | null; objeto: string; uf: string | null; pncp_controle: string | null; etapa: Processo['etapa'] }

/** Chamada ao servidor no modo master (só administrador da plataforma; não gasta o limite do cliente). */
async function api<T>(params: Record<string, string>, corpo?: unknown): Promise<T> {
  const qs = new URLSearchParams({ agente: 'fornecedores', master: '1', ...params })
  const r = await fetchComSessao(`/api/agentes?${qs}`, corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {})
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(j?.error ?? 'Não foi possível buscar fornecedores agora.')
  return j as T
}

/** Master → Fornecedores com IA: a mesma busca do cliente, feita pelo master, para si ou na conta de um cliente. */
export default function FornecedoresMaster() {
  const qc = useQueryClient()
  const [org, setOrg] = useState('')
  const [filtroOrg, setFiltroOrg] = useState('')
  const [origem, setOrigem] = useState<Origem>('oportunidade')
  const [processoId, setProcessoId] = useState('')
  const [controle, setControle] = useState('')
  const [itens, setItens] = useState<ItemBusca[]>([])
  const [semCodigo, setSemCodigo] = useState<ItemSemCodigo[]>([])
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [titulo, setTitulo] = useState('')
  const [uf, setUf] = useState('')
  const [pedido, setPedido] = useState('')
  const [carregandoItens, setCarregandoItens] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [aberta, setAberta] = useState<BuscaFornecedores | null>(null)

  const orgs = useQuery({ queryKey: ['admin-orgs'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_organizacoes'); if (error) throw error; return (data ?? []) as OrgMaster[]
  } })
  const cliente = (orgs.data ?? []).find((o) => o.id === org)
  const opcoesOrg = useMemo(() => {
    const t = filtroOrg.trim().toLowerCase()
    return (orgs.data ?? []).filter((o) => !t || o.id === org || `${o.nome} ${o.dono_email ?? ''}`.toLowerCase().includes(t)).slice(0, 200)
  }, [orgs.data, filtroOrg, org])
  const processos = useQuery({ queryKey: ['master-forn-processos', org], enabled: !!org, queryFn: () => api<{ processos: ProcessoMaster[] }>({ org, acao: 'processos' }) })
  const ativos = (processos.data?.processos ?? []).filter((p) => !ETAPAS_FINAIS.includes(p.etapa))
  const historico = useQuery({ queryKey: ['master-forn-buscas', org], enabled: !!org, queryFn: () => api<{ buscas: BuscaFornecedores[] }>({ org, acao: 'buscas' }) })

  function definirItens(lista: { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] }) {
    setItens(lista.itens); setSemCodigo(lista.semCodigo)
    setMarcados(new Set(lista.itens.slice(0, MAX_ITENS_BUSCA).map(chaveItem)))
  }
  function limpar() { setItens([]); setSemCodigo([]); setMarcados(new Set()); setTitulo(''); setAberta(null) }

  // Processo do cliente: itens (Cotador e edital) e UF de entrega.
  useEffect(() => {
    if (origem !== 'processo' || !processoId || !org) return
    const p = ativos.find((x) => x.id === processoId)
    if (!p) return
    let ativo = true
    setCarregandoItens(true); setTitulo([p.numero, p.objeto].filter(Boolean).join(' · ')); setUf(p.uf ?? '')
    api<{ itens: ProcessoItem[] }>({ org, acao: 'itens', processo: p.id })
      .then((r) => itensDoProcessoComEdital(r.itens ?? [], p.pncp_controle))
      .then((l) => { if (ativo) definirItens(l) })
      .catch((e) => toast.error(mensagemErro(e))).finally(() => ativo && setCarregandoItens(false))
    return () => { ativo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recarrega só quando muda o processo escolhido
  }, [origem, processoId, org])

  // Oportunidade (edital do PNCP).
  useEffect(() => {
    if (origem !== 'oportunidade' || !controle) return
    const partes = partesControle(controle)
    if (!partes) return
    let ativo = true
    setCarregandoItens(true)
    buscarCompra(partes.cnpj, partes.ano, partes.seq).then(async (c) => {
      const brutos = await consultarItens(c)
      if (!ativo) return
      setTitulo(c.objetoCompra?.slice(0, 280) ?? controle); setUf(c.unidadeOrgao?.ufSigla ?? '')
      definirItens(itensDaOportunidade(brutos))
    }).catch((e) => toast.error(mensagemErro(e))).finally(() => ativo && setCarregandoItens(false))
    return () => { ativo = false }
  }, [origem, controle])

  function trocarOrigem(o: Origem) { setOrigem(o); setProcessoId(''); limpar(); if (o === 'livre') setUf('') }
  function trocarOrg(id: string) { setOrg(id); setProcessoId(''); if (origem === 'processo') { limpar(); if (!id) setOrigem('oportunidade') } }
  const selecionados = useMemo(() => itens.filter((i) => marcados.has(chaveItem(i))), [itens, marcados])
  function alternar(i: ItemBusca) {
    setMarcados((m) => { const n = new Set(m); const k = chaveItem(i); if (n.has(k)) n.delete(k); else if (n.size < MAX_ITENS_BUSCA) n.add(k); else toast.info(`Escolha até ${MAX_ITENS_BUSCA} itens por busca.`); return n })
  }

  async function buscar() {
    if (!selecionados.length) { toast.error('Escolha ao menos um item.'); return }
    setBuscando(true)
    try {
      const r = await api<{ busca: BuscaFornecedores; guardada: boolean }>(org ? { org } : {}, {
        itens: selecionados, uf: uf || null, pedido, titulo,
        processo_id: origem === 'processo' ? processoId || null : null, controle: origem === 'oportunidade' ? controle || null : null,
      })
      setAberta(r.busca)
      if (r.guardada && cliente) toast.success(`Busca guardada na conta de ${cliente.nome}. O cliente vê em Agentes de IA → Fornecedores com IA.`)
      await qc.invalidateQueries({ queryKey: ['master-forn-buscas'] })
      setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setBuscando(false) }
  }

  return (
    <>
      <CabecalhoPagina titulo="Fornecedores com IA" descricao="A mesma busca dos clientes, feita por você: quem já vendeu os itens ao governo, com aderência, contatos e pedido de cotação. Não gasta o limite do plano do cliente." />
      <div className="mb-4 flex flex-wrap gap-4 text-sm font-semibold text-primary">
        <Link to="/master/ias-agentes">Passo a passo e IA dos agentes</Link><Link to="/master/funcionalidades">Liberação</Link><Link to="/master/planos">Buscas por plano</Link><Link to="/master/consumo-ia">Consumo de IA</Link>
      </div>

      <Card className="mb-5 space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="text-sm font-medium">Procurar cliente</span>
            <Input value={filtroOrg} onChange={(e) => setFiltroOrg(e.target.value)} placeholder="Nome da empresa ou e-mail do dono" /></label>
          <label className="block"><span className="text-sm font-medium">Para quem é a busca</span>
            <Select value={org} onChange={(e) => trocarOrg(e.target.value)} disabled={orgs.isLoading}>
              <option value="">Só para mim (não fica guardada)</option>
              {opcoesOrg.map((o) => <option key={o.id} value={o.id}>{o.nome}{o.dono_email ? ` · ${o.dono_email}` : ''}</option>)}
            </Select></label>
        </div>
        <p className="text-xs text-muted-foreground">{cliente
          ? `A busca fica guardada na conta de ${cliente.nome} e aparece para a equipe dele em "Buscas anteriores". O custo da IA vai para o Consumo de IA como "Fornecedores com IA (master)", sem contar no limite do plano.`
          : 'Sem cliente escolhido, o resultado aparece só aqui e não fica guardado. Escolha um cliente para buscar a partir dos processos dele ou deixar a busca na conta dele.'}</p>
        {orgs.isError && <Aviso>{mensagemErro(orgs.error)}</Aviso>}

        <div className="flex flex-wrap gap-2">
          {([['processo', 'De um processo do cliente'], ['oportunidade', 'De uma oportunidade'], ['livre', 'Descrever o que procuro']] as const).map(([id, rotulo]) => (
            <button key={id} type="button" disabled={id === 'processo' && !org} title={id === 'processo' && !org ? 'Escolha um cliente primeiro' : undefined} onClick={() => trocarOrigem(id)}
              className={cn('min-h-10 rounded-full border px-4 text-sm disabled:cursor-not-allowed disabled:opacity-50', origem === id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{rotulo}</button>
          ))}
        </div>
        {origem === 'processo' && (processos.isLoading ? <Carregando texto="Lendo os processos do cliente…" /> : processos.isError ? <Aviso>{mensagemErro(processos.error)}</Aviso> : (
          <label className="block"><span className="text-sm font-medium">Processo de {cliente?.nome}</span>
            <Select value={processoId} onChange={(e) => { setProcessoId(e.target.value); limpar() }}>
              <option value="">{ativos.length ? 'Escolha…' : 'Nenhum processo em andamento'}</option>
              {ativos.map((p) => <option key={p.id} value={p.id}>{p.numero ? `${p.numero} · ` : ''}{p.objeto.slice(0, 90)}</option>)}
            </Select></label>
        ))}
        {origem === 'oportunidade' && (
          <label className="block"><span className="text-sm font-medium">Número de controle do PNCP</span>
            <Input value={controle} onChange={(e) => { setControle(e.target.value.trim()); limpar() }} placeholder="12345678000190-1-000123/2026" /></label>
        )}
        {origem === 'livre' && <EscolherCatalogo aoEscolher={(i) => { if (itens.some((x) => chaveItem(x) === chaveItem(i))) return; setItens((l) => [...l, i]); setMarcados((m) => new Set(m).add(chaveItem(i))) }} />}

        {carregandoItens ? <Carregando texto="Lendo os itens…" /> : itens.length > 0 && <SeletorItens itens={itens} marcados={marcados} selecionados={selecionados.length} alternar={alternar} />}
        {semCodigo.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{semCodigo.length} item(ns) sem código do catálogo ficaram de fora. Use "Descrever o que procuro" para escolher o item no catálogo.</p>}
        {!carregandoItens && !itens.length && origem !== 'livre' && (processoId || controle) && <p className="text-sm text-muted-foreground">Nenhum item com código do catálogo. Use "Descrever o que procuro".</p>}

        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <label className="block"><span className="text-sm font-medium">UF de entrega</span>
            <Select value={uf} onChange={(e) => setUf(e.target.value)}><option value="">Qualquer</option>{UFS.map((x) => <option key={x}>{x}</option>)}</Select></label>
          <label className="block"><span className="text-sm font-medium">O que é importante? (opcional)</span>
            <Textarea rows={2} maxLength={1000} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Ex.: prefiro fabricante ou distribuidor, entrega em até 10 dias" /></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={buscar} carregando={buscando} disabled={!selecionados.length}><Sparkles className="h-4 w-4" />Buscar fornecedores</Button>
          {buscando && <span className="text-sm text-muted-foreground">Consultando as vendas ao governo e os CNPJs… pode levar até 1 minuto.</span>}
        </div>
      </Card>

      <div id="resultado-fornecedores" className="scroll-mt-4">{aberta && <Resultado busca={aberta} linkAnalise={false} />}</div>

      {org && (historico.data?.buscas ?? []).length > 0 && (
        <div className="mt-6">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Users className="h-5 w-5 text-primary" />Buscas na conta de {cliente?.nome}</h2>
          <Card className="divide-y">
            {historico.data!.buscas.map((b) => (
              <button key={b.id} type="button" className={cn('block w-full p-3 text-left hover:bg-muted/40', aberta?.id === b.id && 'bg-muted/40')}
                onClick={() => { setAberta(b); setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth' }), 50) }}>
                <span className="block truncate text-sm font-medium">{b.titulo}</span>
                <span className="text-xs text-muted-foreground">{formatarData(b.created_at)} · {b.resultado.fornecedores.length} fornecedores · {b.itens.length} itens{b.uf ? ` · ${b.uf}` : ''}</span>
              </button>
            ))}
          </Card>
        </div>
      )}
    </>
  )
}
