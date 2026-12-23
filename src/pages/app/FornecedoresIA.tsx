import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, ExternalLink, Globe, Mail, Phone, Sparkles, Star, Trash2, Users, Wallet } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useLista } from '@/hooks/useDados'
import { useRecursos } from '@/hooks/useModulos'
import { ETAPAS_FINAIS } from '@/lib/dominio'
import { formatarData } from '@/lib/format'
import { textoLimite, type LimiteIA } from '@/lib/agentesIA'
import { consultarItens } from '@/lib/filtrosOportunidades'
import { buscarCompra, partesControle } from '@/lib/importarOportunidade'
import type { CompraPNCP } from '@/lib/pncp'
import { MAX_ITENS_BUSCA, MODOS_BUSCA, NOME_TIPO, UFS, chaveItem, itensDaOportunidade, type BuscaFornecedores, type ItemBusca, type ItemSemCodigo, type ModoBusca } from '@/lib/fornecedoresIA'
import { useCarteira } from '@/components/FornecedoresExternos'
import { EscolherCatalogo, Resultado, SeletorItens } from '@/components/FornecedoresResultado'
import { itensDoProcessoComEdital } from '@/lib/fornecedoresItens'
import type { Processo, ProcessoItem } from '@/types/db'
import { cn } from '@/lib/utils'
import { Abas, Aviso, Badge, Button, Card, Carregando, Input, Select, Textarea, Vazio } from '@/components/ui'
import { EtiquetaDaTela } from '@/components/EtiquetaDaTela'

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
  // As liberações ficam guardadas por 1 min no app: ao abrir a tela, relê do banco para que uma liberação
  // recém-feita no master (ex.: pesquisa na internet) não continue aparecendo como "não liberada".
  useEffect(() => { void qc.invalidateQueries({ queryKey: ['modulos-org'] }) }, [qc])
  const [params, setParams] = useSearchParams()
  const [origem, setOrigem] = useState<Origem>(params.get('controle') ? 'oportunidade' : params.get('processo') ? 'processo' : params.get('consulta') ? 'livre' : 'processo')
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
  const { estado: estadoRec } = useRecursos()
  const podeWeb = estadoRec('recurso-fornecedores-web') === 'liberado'
  const podeInter = estadoRec('recurso-fornecedores-internacional') === 'liberado'
  const podeImportar = estadoRec('recurso-fornecedores-importacao') === 'liberado'
  const podeExportar = estadoRec('recurso-fornecedores-exportar') === 'liberado'
  const modoInicial = MODOS_BUSCA.some((m) => m.id === params.get('modo')) ? params.get('modo') as ModoBusca : null
  const [modo, setModo] = useState<ModoBusca>(modoInicial ?? (params.get('processo') || params.get('controle') ? 'oportunidade' : 'inteligente'))
  const [consulta, setConsulta] = useState(params.get('consulta')?.slice(0, 1000) ?? '')
  const [aba, setAba] = useState<'pesquisar' | 'carteira'>('pesquisar')
  const [valorItem, setValorItem] = useState<number | null>(null)
  const controlador = useRef<AbortController | null>(null)
  const modosVisiveis = MODOS_BUSCA.filter((m) => !m.internacional || podeInter)

  const processos = useLista<Processo>('processos', { porEmpresa: false, ordem: ['data_abertura', true] })
  const ativos = (processos.data ?? []).filter((p) => !ETAPAS_FINAIS.includes(p.etapa) && !p.arquivado_em)
  const uso = useQuery({ queryKey: ['ia-uso-resumo', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.rpc('ia_uso_resumo', { p_org: org!.id }); if (error) throw error; return data as Record<string, LimiteIA>
  } })
  const historico = useQuery({ queryKey: ['ia-fornecedores-buscas', org?.id], enabled: !!org, queryFn: async () => {
    const { data } = await supabase.auth.getSession()
    if (!data.session) return [] as BuscaFornecedores[]
    const r = await fetch(`/api/agentes?agente=fornecedores&org=${org!.id}&acao=historico`, {
      headers: { Authorization: `Bearer ${data.session.access_token}` },
    })
    if (!r.ok) return [] as BuscaFornecedores[]
    const { buscas } = await r.json()
    return (Array.isArray(buscas) ? buscas : []) as BuscaFornecedores[]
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
      const unit = brutos.find((b) => Number(b.valorUnitarioEstimado) > 0)?.valorUnitarioEstimado
      setValorItem(unit ? Number(unit) : null)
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

  const modoAtual = MODOS_BUSCA.find((m) => m.id === modo)!
  const textoOk = consulta.trim().length >= 3
  const podeBuscar = modoAtual.precisaItens ? selecionados.length > 0 : selecionados.length > 0 || textoOk
  async function buscar(forcar = false) {
    if (!podeBuscar) { toast.error(modoAtual.precisaItens ? 'Escolha ao menos um item com código do catálogo.' : 'Descreva o que procura ou escolha itens.'); return }
    controlador.current?.abort()
    const ctrl = new AbortController(); controlador.current = ctrl
    setBuscando(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=fornecedores&org=${org!.id}`, {
        method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ modo, consulta: consulta.trim(), forcar, itens: selecionados, uf: uf || null, pedido, titulo, processo_id: origem === 'processo' ? processoId || null : null, controle: origem === 'oportunidade' ? controle || null : null }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível buscar fornecedores agora.')
      if (corpo.cache) toast.info('Mesma pesquisa feita nas últimas 24 horas: abrimos o resultado guardado (não contou no limite).', { action: { label: 'Pesquisar de novo', onClick: () => void buscar(true) } })
      setAberta(corpo.busca as BuscaFornecedores)
      await Promise.all([qc.invalidateQueries({ queryKey: ['ia-uso-resumo'] }), qc.invalidateQueries({ queryKey: ['ia-fornecedores-buscas'] }), qc.invalidateQueries({ queryKey: ['modulos-org'] })])
      setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    } catch (e) { if ((e as Error)?.name !== 'AbortError') toast.error(mensagemErro(e)) } finally { if (controlador.current === ctrl) { controlador.current = null; setBuscando(false) } }
  }
  function cancelar() { controlador.current?.abort(); controlador.current = null; setBuscando(false); toast.info('Pesquisa cancelada. Se o servidor já tinha terminado, ela aparece nas buscas anteriores.') }
  async function apagar(id: string) {
    const { error } = await supabase.from('ia_fornecedores_buscas').delete().eq('id', id).eq('org_id', org!.id)
    if (error) toast.error(mensagemErro(error)); else { if (aberta?.id === id) setAberta(null); qc.invalidateQueries({ queryKey: ['ia-fornecedores-buscas'] }) }
  }

  return (
    <>
      <Link to="/app/agentes" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Central de assistentes</Link>
      <Card className="mb-5 p-5 sm:p-6">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold"><Users className="h-6 w-6 text-primary" />Fornecedores com IA<EtiquetaDaTela /></h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Encontra fabricantes, distribuidores, atacadistas, importadores e revendas, no Brasil e no exterior, tenham ou não vendido ao governo. Mostra de onde veio cada informação, o que foi verificado e por que cada fornecedor foi recomendado.</p>
        {u && <p className="mt-3 text-xs text-muted-foreground">{u.limite === 0 ? 'Não incluído no seu plano.' : `Buscas neste mês: ${u.usadas ?? 0}${u.limite == null ? '' : ` de ${textoLimite(u.limite).replace(' por mês', '')}`}. Cada busca conta uma; repetir a mesma pesquisa em 24 h não conta. Renova no dia 1º.`}</p>}
      </Card>

      <Abas abas={[{ id: 'pesquisar', rotulo: 'Pesquisar' }, { id: 'carteira', rotulo: 'Carteira e favoritos' }]} atual={aba} aoTrocar={(id) => setAba(id === 'carteira' ? 'carteira' : 'pesquisar')} />

      {aba === 'carteira' ? <Carteira /> : <>
      {foraDoPlano ? <Aviso tipo="info">A busca de fornecedores com IA não está incluída no seu plano. Fale com o atendimento para incluir.</Aviso> : podeEditar && (
        <Card className="mb-5 space-y-4 p-4 sm:p-5">
          <div>
            <p className="mb-1.5 text-sm font-medium">Modo de pesquisa</p>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] sm:flex-wrap sm:overflow-visible">
              {modosVisiveis.map((m) => (
                <button key={m.id} type="button" title={m.ajuda} onClick={() => setModo(m.id)} className={cn('min-h-9 shrink-0 rounded-full border px-3 text-xs sm:text-sm', modo === m.id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{m.rotulo}</button>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{modoAtual.ajuda}{!podeWeb && modo !== 'com_historico' ? ' A pesquisa na internet não está liberada para a sua conta: entram o histórico do governo e os atalhos para as plataformas.' : ''}</p>
          </div>
          <label className="block"><span className="text-sm font-medium">{modo === 'cnpj' ? 'CNPJ ou razão social' : 'O que você procura?'}</span>
            <Textarea rows={2} maxLength={1000} value={consulta} onChange={(e) => setConsulta(e.target.value)} placeholder={modo === 'cnpj' ? 'Ex.: 12.345.678/0001-90 ou Indústria de Móveis Exemplo' : 'Ex.: Preciso de 500 ventiladores industriais de 60 cm, 220 V. Ou: fabricantes de cadeiras escolares que vendam direto para empresas.'} /></label>
          <div className="flex flex-wrap gap-2">
            {([['processo', 'Itens de um processo'], ['oportunidade', 'Itens de uma oportunidade'], ['livre', 'Itens do catálogo']] as const).map(([id, rotulo]) => (
              <button key={id} type="button" onClick={() => trocarOrigem(id)} className={cn('min-h-10 rounded-full border px-4 text-sm', origem === id ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}>{rotulo}</button>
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
          {semCodigo.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{semCodigo.length} item(ns) sem código do catálogo ficam fora do histórico do governo{origem === 'processo' ? ' (gere o estudo de preços no Cotador ou escolha o catálogo do item)' : ''}; descreva-os no campo acima para a pesquisa na internet.</p>}
          {!carregandoItens && !itens.length && origem !== 'livre' && (processoId || controle) && <p className="text-sm text-muted-foreground">Nenhum item com código do catálogo. Descreva o que procura no campo acima.</p>}

          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <label className="block"><span className="text-sm font-medium">UF de entrega</span>
              <Select value={uf} onChange={(e) => setUf(e.target.value)}><option value="">Qualquer</option>{UFS.map((x) => <option key={x}>{x}</option>)}</Select></label>
            <label className="block"><span className="text-sm font-medium">O que é importante para você? (opcional)</span>
              <Textarea rows={2} maxLength={1000} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Ex.: prefiro fabricante ou distribuidor, entrega em até 10 dias, alternativa mais econômica mantendo a especificação" /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => buscar()} carregando={buscando} disabled={!podeBuscar || esgotado}><Sparkles className="h-4 w-4" />Buscar fornecedores</Button>
            {buscando && <Button variante="contorno" onClick={cancelar}>Cancelar</Button>}
            {esgotado && <span className="text-sm text-amber-700 dark:text-amber-300">Limite do mês alcançado. Renova no dia 1º.</span>}
            {buscando && <span className="text-sm text-muted-foreground" role="status">Consultando as fontes (governo, internet, Receita) e conferindo os links… pode levar até 2 minutos.</span>}
          </div>
        </Card>
      )}

      <div id="resultado-fornecedores" className="scroll-mt-4">{aberta && <Resultado busca={aberta} podeImportar={podeImportar} podeExportar={podeExportar} precoVenda={valorItem} />}</div>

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
      </>}
    </>
  )
}

function Carteira() {
  const { podeEditar } = useOrg()
  const c = useCarteira()
  const [filtro, setFiltro] = useState<'todos' | 'favoritos' | 'carteira'>('todos')
  if (c.isLoading) return <Carregando />
  if (c.isError) return <Aviso>{mensagemErro(c.error)}</Aviso>
  const lista = (c.data ?? []).filter((x) => filtro === 'todos' ? x.favorito || x.na_carteira : filtro === 'favoritos' ? x.favorito : x.na_carteira)
  async function alternar(id: string, chave: string, campo: 'favorito' | 'na_carteira', v: boolean) {
    const item = c.porChave.get(chave)!
    try { await c.salvar({ chave, nome: item.nome, pais: item.pais, tipo: item.tipo, dados: item.dados }, { [campo]: v }) } catch (e) { toast.error(mensagemErro(e)) }
    void id
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {([['todos', 'Todos'], ['favoritos', 'Favoritos'], ['carteira', 'Carteira']] as const).map(([id, r]) => (
          <button key={id} type="button" onClick={() => setFiltro(id)} className={cn('min-h-9 rounded-full border px-3 text-sm', filtro === id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{r}</button>
        ))}
      </div>
      {!lista.length ? <Vazio icone={Wallet} titulo="Nenhum fornecedor salvo" texto="Use Favoritar, Carteira ou Vincular a processo nos resultados da pesquisa." /> : (
        <Card className="divide-y">
          {lista.map((x) => {
            const d = x.dados as { site?: string; email?: string; telefone?: string; cidade?: string; uf?: string; cnpj?: string }
            return (
              <div key={x.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{x.nome}</p>
                  <p className="text-xs text-muted-foreground">{[NOME_TIPO[x.tipo ?? ''] ?? x.tipo, [d.cidade, d.uf, x.pais].filter(Boolean).join(' / '), d.cnpj ? `CNPJ ${d.cnpj}` : null].filter(Boolean).join(' · ')}</p>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs">
                    {d.site && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={d.site} target="_blank" rel="noopener noreferrer"><Globe className="h-3 w-3" />Site</a>}
                    {d.email && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={`mailto:${d.email}`}><Mail className="h-3 w-3" />{d.email}</a>}
                    {d.telefone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{d.telefone}</span>}
                  </div>
                </div>
                {podeEditar && (
                  <div className="flex shrink-0 gap-1.5">
                    <Button tamanho="sm" variante="contorno" onClick={() => alternar(x.id, x.chave, 'favorito', !x.favorito)} aria-label={x.favorito ? 'Tirar dos favoritos' : 'Favoritar'}><Star className={cn('h-4 w-4', x.favorito && 'fill-amber-400 text-amber-500')} /></Button>
                    <Button tamanho="sm" variante="contorno" onClick={() => alternar(x.id, x.chave, 'na_carteira', !x.na_carteira)}>{x.na_carteira ? 'Tirar da carteira' : 'Pôr na carteira'}</Button>
                    <Button tamanho="sm" variante="fantasma" className="text-destructive" aria-label="Remover" onClick={async () => { if (!window.confirm(`Remover ${x.nome} da carteira? Os vínculos com processos também saem.`)) return; try { await c.remover(x.id); toast.success('Removido.') } catch (e) { toast.error(mensagemErro(e)) } }}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}
    </div>
  )
}
