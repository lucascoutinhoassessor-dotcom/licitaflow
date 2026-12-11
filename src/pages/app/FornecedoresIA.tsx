import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Building2, Check, Copy, ExternalLink, Mail, MessageCircle, Phone, Plus, Search, Sparkles, Trash2, Users, X } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useLista } from '@/hooks/useDados'
import { useRecursos } from '@/hooks/useModulos'
import { ETAPAS_FINAIS } from '@/lib/dominio'
import { formatarCnpj, formatarData, formatarMoeda } from '@/lib/format'
import { textoLimite, type LimiteIA } from '@/lib/agentesIA'
import { buscarCatalogo, type ItemCatalogo } from '@/lib/precos'
import { consultarItens } from '@/lib/filtrosOportunidades'
import { buscarCompra, partesControle } from '@/lib/importarOportunidade'
import type { CompraPNCP } from '@/lib/pncp'
import { MAX_ITENS_BUSCA, UFS, chaveItem, codigoDoEdital, itensDaOportunidade, itensDoProcesso, type BuscaFornecedores, type ItemBusca, type ItemSemCodigo } from '@/lib/fornecedoresIA'
import { EscolherCatalogo, Resultado, SeletorItens } from '@/components/FornecedoresResultado'
import { itensDoProcessoComEdital } from '@/lib/fornecedoresItens'
import type { Processo, ProcessoItem } from '@/types/db'
import { cn } from '@/lib/utils'
import { Aviso, Badge, Button, Card, Carregando, Input, Select, Textarea, Vazio } from '@/components/ui'

type Origem = 'processo' | 'oportunidade' | 'livre'

/** Itens de um processo: códigos exatos do edital no PNCP (quando há) e os do Cotador. */
async function carregarProcesso(p: Processo, org: string) {
  const { data, error } = await supabase.from('processo_itens').select('*').eq('processo_id', p.id).eq('org_id', org).order('numero_item', { ascending: true })
  if (error) throw error
  return itensDoProcessoComEdital((data ?? []) as ProcessoItem[], p.pncp_controle)
}

/** Liberação própria do agente (Master → Funcionalidades → Agentes de IA). */
export default function FornecedoresIA() {
  const { estado } = useRecursos()
  const e = estado('recurso-fornecedores-ia')
  if (e === 'liberado') return <BuscaDeFornecedores />
  return (
    <div className="mx-auto max-w-lg py-12 text-center">
      <Users className="mx-auto h-9 w-9 text-muted-foreground" />
      <h1 className="mt-3 text-lg font-semibold">Fornecedores com IA {e === 'em_breve' ? 'chega em breve' : 'não está disponível na sua conta'}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{e === 'em_breve' ? 'O agente está sendo preparado e aparece aqui assim que for liberado.' : 'Fale com o suporte para saber como incluir este agente no seu plano.'}</p>
      <Link to="/app/agentes" className="mt-4 inline-block text-sm font-semibold text-primary">Voltar aos agentes</Link>
    </div>
  )
}

function BuscaDeFornecedores() {
  const { org, podeEditar } = useOrg()
  const cotador = useRecursos().estado('recurso-agente-cotador')
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [origem, setOrigem] = useState<Origem>(params.get('controle') ? 'oportunidade' : params.get('processo') ? 'processo' : 'processo')
  const [processoId, setProcessoId] = useState(params.get('processo') ?? '')
  const [controle, setControle] = useState(params.get('controle') ?? '')
  const [itens, setItens] = useState<ItemBusca[]>([])
  const [semCodigo, setSemCodigo] = useState<ItemSemCodigo[]>([])
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [titulo, setTitulo] = useState('')
  const [uf, setUf] = useState('')
  const [pedido, setPedido] = useState('')
  const [carregandoItens, setCarregandoItens] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [aberta, setAberta] = useState<BuscaFornecedores | null>(null)

  const processos = useLista<Processo>('processos', { porEmpresa: false, ordem: ['data_abertura', true] })
  const ativos = (processos.data ?? []).filter((p) => !ETAPAS_FINAIS.includes(p.etapa) && !p.arquivado_em)
  const uso = useQuery({ queryKey: ['ia-uso-resumo', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.rpc('ia_uso_resumo', { p_org: org!.id }); if (error) throw error; return data as Record<string, LimiteIA>
  } })
  const historico = useQuery({ queryKey: ['ia-fornecedores-buscas', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.from('ia_fornecedores_buscas').select('id,titulo,pedido,uf,processo_id,controle,itens,resultado,created_at').eq('org_id', org!.id).order('created_at', { ascending: false }).limit(20)
    if (error) return [] as BuscaFornecedores[]
    return (data ?? []) as BuscaFornecedores[]
  } })
  const u = uso.data?.['fornecedores-ia']
  const esgotado = !!u && u.limite != null && (u.usadas ?? 0) >= u.limite
  const foraDoPlano = !!uso.data && (!u || u.limite === 0)

  function definirItens(lista: { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] }) {
    setItens(lista.itens); setSemCodigo(lista.semCodigo)
    setMarcados(new Set(lista.itens.slice(0, MAX_ITENS_BUSCA).map(chaveItem)))
  }

  // Processo escolhido: itens e UF de entrega.
  useEffect(() => {
    if (origem !== 'processo' || !processoId || !org) return
    const p = (processos.data ?? []).find((x) => x.id === processoId)
    if (!p) return
    let ativo = true
    setCarregandoItens(true); setTitulo([p.numero, p.objeto].filter(Boolean).join(' · ')); setUf(p.uf ?? '')
    carregarProcesso(p, org.id).then((l) => { if (ativo) definirItens(l) }).catch((e) => toast.error(mensagemErro(e))).finally(() => ativo && setCarregandoItens(false))
    return () => { ativo = false }
  }, [origem, processoId, org, processos.data])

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

  function trocarOrigem(o: Origem) {
    setOrigem(o); setItens([]); setSemCodigo([]); setMarcados(new Set()); setTitulo(''); setAberta(null)
    if (o === 'livre') { setUf(''); setParams({}) }
  }
  const selecionados = useMemo(() => itens.filter((i) => marcados.has(chaveItem(i))), [itens, marcados])
  function alternar(i: ItemBusca) {
    setMarcados((m) => { const n = new Set(m); const k = chaveItem(i); if (n.has(k)) n.delete(k); else if (n.size < MAX_ITENS_BUSCA) n.add(k); else toast.info(`Escolha até ${MAX_ITENS_BUSCA} itens por busca.`); return n })
  }

  async function buscar() {
    if (!selecionados.length) { toast.error('Escolha ao menos um item.'); return }
    setBuscando(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=fornecedores&org=${org!.id}`, {
        method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ itens: selecionados, uf: uf || null, pedido, titulo, processo_id: origem === 'processo' ? processoId || null : null, controle: origem === 'oportunidade' ? controle || null : null }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível buscar fornecedores agora.')
      setAberta(corpo.busca as BuscaFornecedores)
      await Promise.all([qc.invalidateQueries({ queryKey: ['ia-uso-resumo'] }), qc.invalidateQueries({ queryKey: ['ia-fornecedores-buscas'] })])
      setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setBuscando(false) }
  }
  async function apagar(id: string) {
    const { error } = await supabase.from('ia_fornecedores_buscas').delete().eq('id', id).eq('org_id', org!.id)
    if (error) toast.error(mensagemErro(error)); else { if (aberta?.id === id) setAberta(null); qc.invalidateQueries({ queryKey: ['ia-fornecedores-buscas'] }) }
  }

  return (
    <>
      <Link to="/app/agentes" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Central de assistentes</Link>
      <Card className="mb-5 p-5 sm:p-6">
        <h1 className="flex items-center gap-2 text-xl font-semibold"><Users className="h-6 w-6 text-primary" />Fornecedores com IA</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Encontra empresas que já venderam os itens da sua oportunidade ao governo, mede a aderência de cada uma (itens que atende, frequência, região de entrega e preço praticado), traz os contatos públicos do CNPJ e escreve o pedido de cotação.</p>
        {u && <p className="mt-3 text-xs text-muted-foreground">{u.limite === 0 ? 'Não incluído no seu plano.' : `Buscas neste mês: ${u.usadas ?? 0}${u.limite == null ? '' : ` de ${textoLimite(u.limite).replace(' por mês', '')}`}. Cada busca conta uma; as anteriores ficam salvas abaixo. Renova no dia 1º.`}</p>}
      </Card>

      {foraDoPlano ? <Aviso tipo="info">A busca de fornecedores com IA não está incluída no seu plano. Fale com o atendimento para incluir.</Aviso> : podeEditar && (
        <Card className="mb-5 space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap gap-2">
            {([['processo', 'De um processo'], ['oportunidade', 'De uma oportunidade'], ['livre', 'Descrever o que procuro']] as const).map(([id, rotulo]) => (
              <button key={id} type="button" onClick={() => trocarOrigem(id)} className={cn('min-h-10 rounded-full border px-4 text-sm', origem === id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{rotulo}</button>
            ))}
          </div>
          {origem === 'processo' && (
            <label className="block"><span className="text-sm font-medium">Processo</span>
              <Select value={processoId} onChange={(e) => { setProcessoId(e.target.value); setParams(e.target.value ? { processo: e.target.value } : {}) }}>
                <option value="">Escolha…</option>
                {ativos.map((p) => <option key={p.id} value={p.id}>{p.numero ? `${p.numero} · ` : ''}{p.objeto.slice(0, 90)}</option>)}
              </Select></label>
          )}
          {origem === 'oportunidade' && (
            <label className="block"><span className="text-sm font-medium">Número de controle do PNCP</span>
              <Input value={controle} onChange={(e) => setControle(e.target.value.trim())} placeholder="12345678000190-1-000123/2026" /></label>
          )}
          {origem === 'livre' && <EscolherCatalogo aoEscolher={(i) => { if (itens.some((x) => chaveItem(x) === chaveItem(i))) return; setItens((l) => [...l, i]); setMarcados((m) => new Set(m).add(chaveItem(i))) }} />}

          {carregandoItens ? <Carregando texto="Lendo os itens…" /> : itens.length > 0 && (
            <SeletorItens itens={itens} marcados={marcados} selecionados={selecionados.length} alternar={alternar} />
          )}
          {semCodigo.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{semCodigo.length} item(ns) sem código do catálogo ficaram de fora{origem === 'processo' ? ': gere o estudo de preços no Cotador ou escolha o catálogo do item para incluí-los' : ''}.</p>}
          {!carregandoItens && !itens.length && origem !== 'livre' && (processoId || controle) && <p className="text-sm text-muted-foreground">Nenhum item com código do catálogo. Use "Descrever o que procuro".</p>}

          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <label className="block"><span className="text-sm font-medium">UF de entrega</span>
              <Select value={uf} onChange={(e) => setUf(e.target.value)}><option value="">Qualquer</option>{UFS.map((x) => <option key={x}>{x}</option>)}</Select></label>
            <label className="block"><span className="text-sm font-medium">O que é importante para você? (opcional)</span>
              <Textarea rows={2} maxLength={1000} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Ex.: prefiro fabricante ou distribuidor, entrega em até 10 dias, que já tenha vendido para prefeituras" /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={buscar} carregando={buscando} disabled={!selecionados.length || esgotado}><Sparkles className="h-4 w-4" />Buscar fornecedores</Button>
            {esgotado && <span className="text-sm text-amber-700 dark:text-amber-300">Limite do mês alcançado. Renova no dia 1º.</span>}
            {buscando && <span className="text-sm text-muted-foreground">Consultando as vendas ao governo e os CNPJs… pode levar até 1 minuto.</span>}
          </div>
        </Card>
      )}

      <div id="resultado-fornecedores" className="scroll-mt-4">{aberta && <Resultado busca={aberta} />}</div>

      {(historico.data ?? []).length > 0 && (
        <div className="mt-6">
          <h2 className="mb-3 text-lg font-semibold">Buscas anteriores</h2>
          <Card className="divide-y">
            {historico.data!.map((b) => (
              <div key={b.id} className={cn('flex items-center gap-2 p-3', aberta?.id === b.id && 'bg-muted/40')}>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setAberta(b); setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth' }), 50) }}>
                  <span className="block truncate text-sm font-medium">{b.titulo}</span>
                  <span className="text-xs text-muted-foreground">{formatarData(b.created_at)} · {b.resultado.fornecedores.length} fornecedores · {b.itens.length} itens{b.uf ? ` · ${b.uf}` : ''}</span>
                </button>
                {b.processo_id && cotador === 'liberado' && <Link to={`/app/agentes/cotador/${b.processo_id}`} title="Abrir no Cotador" className="rounded-md p-2 hover:bg-muted"><ExternalLink className="h-4 w-4" /></Link>}
                {b.processo_id && cotador === 'em_breve' && <span className="text-xs text-muted-foreground">Cotador · Em breve</span>}
                {podeEditar && <button type="button" title="Apagar busca" className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-red-600" onClick={() => b.id && apagar(b.id)}><Trash2 className="h-4 w-4" /></button>}
              </div>
            ))}
          </Card>
        </div>
      )}
    </>
  )
}
