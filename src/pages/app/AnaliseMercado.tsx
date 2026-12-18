import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowRight, ArrowUp, BarChart3, BookOpen, Building2, CalendarRange, Check, Gavel, ExternalLink, FileSearch, Landmark, MapPin, Package, Search, Table2, Tag, Wrench, X } from 'lucide-react'
import CartaoCompraPreco from '@/components/CartaoCompraPreco'
import MenuFiltros, { ChipFiltro, SecaoFiltro } from '@/components/MenuFiltros'
import { Button, CabecalhoPagina, Card, Carregando, Input, Modal, Select, Vazio } from '@/components/ui'
import { linkPesquisaMarca, type ItemCatalogo } from '@/lib/precos'
import { buscarCatalogoMercado, chaveCatalogoMercado, navegarCatalogoMercado, paginaCatalogoMercado, PAGINAS_CATALOGO_MERCADO, SUGESTOES_MERCADO, tipoCatalogoMercado } from '@/lib/catalogoMercado'
import { analisarMercado, buscarPanoramaDinamico, ESFERA_NOME, MODALIDADE_NOME, PODER_NOME, UF_NOME, type AnaliseMercado } from '@/lib/mercado'
import { ESTADOS_MAPA, MAPA_ALTURA, MAPA_LARGURA } from '@/lib/mapaBrasil'
import { resumirPanoramaAmostra, type PanoramaAmostra, type MesMapaAmostra } from '@/lib/mercadoPanorama'
import { resumirIndicadoresPanorama, type IndicadoresPanorama } from '@/lib/mercadoPanoramaIndicadores'
import { buscarHistoricoMercado, legendaMarcas, type FontePanoramaMercado, type MarcasHistorico } from '@/lib/mercadoPanoramaHistorico'
import { formatarCnpj, formatarMoeda } from '@/lib/format'
import { normalizar } from '@/lib/portais'
import { cn } from '@/lib/utils'
import { useOrgOpcional } from '@/providers/OrgProvider'
import { useModulos } from '@/hooks/useModulos'
import { RECURSO_CONTRATACOES_FUTURAS } from '@/lib/contratacoesFuturas'

const ContratacoesFuturas = lazy(() => import('@/components/ContratacoesFuturas'))

const UFS = Object.keys(UF_NOME).sort()
const iso = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const mesesAtras = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return iso(d) }
const mesLegenda = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const compacto = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 })
const moedaCurta = (v: number) => (v >= 100_000 ? compacto.format(v) : formatarMoeda(v))
const numero = (n: number) => n.toLocaleString('pt-BR')
const PADRAO_CODIGOS = 4, MAX_CODIGOS = 6
const CORES = ['#10b981', '#0ea5e9', '#f59e0b', '#8b5cf6', '#f43f5e', '#64748b']
const PERIODOS: [number, string][] = [[6, '6 meses'], [12, '1 ano'], [24, '2 anos'], [36, '3 anos']]

type Angulo = 'itens' | 'catalogo' | 'estados' | 'orgaos' | 'empresas' | 'marcas'
type AnguloPanorama = Exclude<Angulo,'catalogo'>

export default function AnaliseMercado() {
  const [sp, setSp] = useSearchParams()
  const { estados } = useModulos()
  const liberada = estados?.[RECURSO_CONTRATACOES_FUTURAS] === 'liberado' && (estados['analise-mercado'] === undefined || estados['analise-mercado'] === 'liberado')
  const pca = liberada && sp.get('aba') === 'pca'
  function escolher(aba: 'historico' | 'pca') {
    const n = new URLSearchParams(sp)
    if (aba === 'pca') n.set('aba', 'pca')
    else n.delete('aba')
    setSp(n)
  }
  return <>
    {liberada && <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Seção da análise de mercado">
      <button type="button" aria-pressed={!pca} className={cn('min-h-10 rounded-full border px-4 text-sm font-medium', !pca && 'bg-primary text-primary-foreground')} onClick={() => escolher('historico')}>Compras homologadas</button>
      <button type="button" aria-pressed={pca} className={cn('min-h-10 rounded-full border px-4 text-sm font-medium', pca && 'bg-primary text-primary-foreground')} onClick={() => escolher('pca')}>Contratações futuras</button>
    </div>}
    {pca ? <Suspense fallback={<Carregando />}><ContratacoesFuturas /></Suspense> : <ComprasHomologadas />}
  </>
}

function ComprasHomologadas() {
  const [sp, setSp] = useSearchParams()
  const q = (sp.get('q') ?? '').trim().slice(0, 120), tipo = tipoCatalogoMercado(sp.get('tipo'))
  const pagina = paginaCatalogoMercado(sp.get('pgCatalogo'))
  const mostrarCatalogo = !q && (sp.get('catalogo') === '1' || pagina > 1 || /^[MS]\d{1,9}$/.test(sp.get('cod') ?? ''))
  const hoje = iso(new Date())
  const de = sp.get('de') ?? mesesAtras(12), ate = sp.get('ate') ?? hoje
  const uf = sp.get('uf') ?? '', esfera = sp.get('esfera') ?? '', poder = sp.get('poder') ?? '', modalidade = sp.get('mod') ?? ''
  const [termo, setTermo] = useState(q), [tipoRascunho, setTipoRascunho] = useState(tipo)
  useEffect(() => { setTermo(q); setTipoRascunho(tipo) }, [q, tipo])
  const [angulo, setAngulo] = useState<Angulo | null>(null)
  const [anguloAposBusca, setAnguloAposBusca] = useState<AnguloPanorama | null>(null)
  const retomarBusca = (alvo: AnguloPanorama) => {
    setAnguloAposBusca(alvo)
    requestAnimationFrame(() => document.getElementById('produto-analise-mercado')?.focus())
  }

  function mudar(m: Record<string, string | null>) {
    const n = new URLSearchParams(sp)
    for (const [k, v] of Object.entries(m)) if (v) n.set(k, v); else n.delete(k)
    setSp(n)
  }
  function pesquisar(e: FormEvent) {
    e.preventDefault()
    const busca = termo.trim()
    if (!busca) {
      if (q || tipo !== tipoRascunho || sp.has('cod') || sp.has('catalogo') || sp.has('pgCatalogo')) {
        setTodasOpcoes(false)
        mudar({ q: null, tipo: tipoRascunho, cod: null, pgCatalogo: null, catalogo: null })
      }
      return
    }
    if (q === busca && tipo === tipoRascunho && !sp.has('cod')) {
      void catalogo.refetch()
      return
    }
    setTodasOpcoes(false)
    mudar({ q: busca, tipo: tipoRascunho, cod: null, pgCatalogo: null, catalogo: null })
  }

  const catalogo = useQuery({ queryKey: ['analise-mercado-catalogo-termo', q, tipo], enabled: !!q, staleTime: 300_000, retry: 1, queryFn: ({ signal }) => buscarCatalogoMercado(q, tipo, signal) })
  const navegacao = useQuery({ queryKey: ['analise-mercado-catalogo-pagina', tipo, pagina], enabled: mostrarCatalogo, staleTime: 300_000, retry: 1, queryFn: ({ signal }) => navegarCatalogoMercado(tipo, pagina, signal) })
  // O catálogo devolve parecidos (ex.: "pneu" traz "LONA PNEU" antes de "PNEU BICICLETA"):
  // sobem os itens cujo nome é o termo ou começa por ele, e só esses entram na análise por padrão.
  const termoN = normalizar(q.trim()).replace(/\s+/g, ' '), primeira = termoN.split(' ')[0]
  const nivel = (c: ItemCatalogo) => { if (c.sinonimo) return 4; const n = normalizar(c.nome).replace(/\s+/g, ' '); return n === termoN ? 3 : n.startsWith(termoN) ? 2 : primeira && n.startsWith(primeira) ? 1 : 0 }
  const opcoes = useMemo(() => (catalogo.data?.data ?? []).map((c, i) => ({ c, i, n: nivel(c) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.c), [catalogo.data, termoN]) // eslint-disable-line react-hooks/exhaustive-deps
  const melhorNivel = opcoes.length ? nivel(opcoes[0]) : 0
  const padrao = melhorNivel > 0 ? opcoes.filter((c) => nivel(c) === melhorNivel).slice(0, PADRAO_CODIGOS) : []
  const [todasOpcoes, setTodasOpcoes] = useState(false)
  const chave = chaveCatalogoMercado
  const nomes = useMemo(() => Object.fromEntries([...(navegacao.data?.data ?? []), ...opcoes].map((c) => [chave(c), c])), [navegacao.data, opcoes])
  const codigosUrl = [...new Set((sp.get('cod') ?? '').split(',').filter(c => /^[MS]\d{1,9}$/.test(c) && (!tipo || c[0] === tipo)))].slice(0, q ? MAX_CODIGOS : 1)
  const selecionados = codigosUrl.length ? codigosUrl : padrao.map(chave)
  // Na lista ficam os escolhidos e, recolhida, as 6 primeiras opções.
  const visiveis = todasOpcoes ? opcoes : opcoes.filter((c, i) => i < 6 || selecionados.includes(chave(c)))
  function alternar(c: string) {
    const novo = selecionados.includes(c) ? selecionados.filter((x) => x !== c) : [...selecionados, c]
    if (novo.length && novo.length <= MAX_CODIGOS) mudar({ cod: novo.join(',') })
  }

  const filtros = { codigos: selecionados, de, ate, uf, esfera, poder, modalidade }
  const mercado = useQuery({ queryKey: ['mercado', filtros], enabled: selecionados.length > 0, staleTime: 300_000, retry: 1, queryFn: ({ signal }) => analisarMercado(filtros, signal) })
  const a = mercado.data
  const consultaCatalogo = q ? catalogo : navegacao
  const mostrandoHistorico = !!selecionados.length && (!q || !!opcoes.length)
  useEffect(() => {
    if (mostrandoHistorico && a?.itens && anguloAposBusca && !mercado.isFetching) {
      setAngulo(anguloAposBusca)
      setAnguloAposBusca(null)
    }
  }, [a, anguloAposBusca, mercado.isFetching, mostrandoHistorico])
  const filtrosAtivos = [uf && `Estado: ${UF_NOME[uf]}`, esfera && `Esfera: ${ESFERA_NOME[esfera]}`, poder && `Poder: ${PODER_NOME[poder]}`, modalidade && `Modalidade: ${MODALIDADE_NOME[Number(modalidade)] ?? modalidade}`].filter(Boolean) as string[]

  return <>
    <CabecalhoPagina titulo="Análise de mercado" descricao="Quanto o governo compra de um produto ou serviço, onde, de quem e de quais marcas, a partir das compras homologadas." />

    <Card className="mb-4 p-4">
      <form onSubmit={pesquisar} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input id="produto-analise-mercado" className="scroll-mt-24 pl-9" aria-label="Produto ou serviço" placeholder="O que você vende? Ex.: papel A4, notebook, limpeza predial" value={termo} onChange={(e) => setTermo(e.target.value)} maxLength={120} /></div>
        <div className="flex gap-2">
          <Select aria-label="Tipo" className="min-w-0 flex-1 sm:w-44 sm:flex-none" value={tipoRascunho} onChange={(e) => {
            const novo = tipoCatalogoMercado(e.target.value)
            setTipoRascunho(novo)
            if (!termo.trim()) mudar({ q: null, tipo: novo, cod: null, pgCatalogo: null, catalogo: mostrarCatalogo ? '1' : null })
          }}><option value="">Materiais e serviços</option><option value="M">Materiais</option><option value="S">Serviços</option></Select>
          <Button type="submit" carregando={consultaCatalogo.isFetching}>Buscar</Button>
        </div>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Período">
          {PERIODOS.map(([meses, rotulo]) => {
            const ativo = de === mesesAtras(meses) && ate === hoje
            return <button key={rotulo} type="button" aria-pressed={ativo} onClick={() => mudar({ de: mesesAtras(meses), ate: hoje })}
              className={cn('h-8 rounded-full border px-3 text-xs font-semibold sm:text-sm', ativo ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground hover:text-foreground')}>{rotulo}</button>
          })}
        </div>
        {!q && <button type="button" aria-expanded={mostrarCatalogo} aria-controls="catalogo-mercado"
          className="min-h-8 rounded-full border px-3 py-1 text-sm font-medium text-muted-foreground hover:text-foreground"
          onClick={() => mudar({ catalogo: mostrarCatalogo ? null : '1', pgCatalogo: null, cod: null })}>
          {mostrarCatalogo ? 'Fechar catálogo' : 'Explorar catálogo'}
        </button>}
        <MenuFiltros className="ml-auto" colunas={2} ativos={filtrosAtivos.length} aoLimpar={() => mudar({ uf: null, esfera: null, poder: null, mod: null })}>
          <SecaoFiltro icone={CalendarRange} cor="verde" titulo="Período personalizado" descricao="Até 3 anos; a análise atualiza ao mudar">
            <div className="grid grid-cols-2 gap-2 px-1">
              <label className="text-xs"><span className="mb-1 block font-medium">De</span><Input type="date" value={de} max={ate} onChange={(e) => e.target.value && mudar({ de: e.target.value })} /></label>
              <label className="text-xs"><span className="mb-1 block font-medium">Até</span><Input type="date" value={ate} min={de} max={hoje} onChange={(e) => e.target.value && mudar({ ate: e.target.value })} /></label>
            </div>
          </SecaoFiltro>
          <SecaoFiltro icone={MapPin} cor="azul" titulo="Estado do órgão" descricao={uf ? UF_NOME[uf] : 'Todos os estados'}>
            <div className="grid grid-cols-6 gap-1.5"><ChipFiltro ativo={!uf} onClick={() => mudar({ uf: null })} className="col-span-2 rounded-md">Todos</ChipFiltro>
              {UFS.map((u) => <ChipFiltro key={u} title={UF_NOME[u]} ativo={uf === u} onClick={() => mudar({ uf: uf === u ? null : u })} className="rounded-md px-1">{u}</ChipFiltro>)}</div>
          </SecaoFiltro>
          <SecaoFiltro icone={Landmark} cor="violeta" titulo="Esfera e poder" descricao="Quem fez a compra">
            <div className="grid grid-cols-3 gap-1.5">{Object.entries(ESFERA_NOME).map(([k, v]) => <ChipFiltro key={k} ativo={esfera === k} onClick={() => mudar({ esfera: esfera === k ? null : k })} className="rounded-md">{v}</ChipFiltro>)}</div>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">{Object.entries(PODER_NOME).map(([k, v]) => <ChipFiltro key={k} ativo={poder === k} onClick={() => mudar({ poder: poder === k ? null : k })} className="rounded-md">{v}</ChipFiltro>)}</div>
          </SecaoFiltro>
          <SecaoFiltro icone={Gavel} cor="ambar" titulo="Modalidade" descricao={modalidade ? MODALIDADE_NOME[Number(modalidade)] : 'Todas'}>
            <div className="grid grid-cols-2 gap-1.5">{[5, 6, 7, 20, 3].map((k) => <ChipFiltro key={k} ativo={modalidade === String(k)} onClick={() => mudar({ mod: modalidade === String(k) ? null : String(k) })} className="rounded-md">{MODALIDADE_NOME[k]}</ChipFiltro>)}</div>
          </SecaoFiltro>
        </MenuFiltros>
      </div>

      {filtrosAtivos.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold uppercase tracking-wide text-muted-foreground">Filtros aplicados</span>
        {filtrosAtivos.map((f) => <span key={f} className="rounded-full bg-muted px-2.5 py-1 font-medium">{f}</span>)}
        <button type="button" className="font-semibold text-rose-500 hover:underline" onClick={() => mudar({ uf: null, esfera: null, poder: null, mod: null })}>Limpar filtros</button>
      </div>}
    </Card>

    {!q && !mostrarCatalogo && selecionados.length === 0 &&
      <VisaoGeralHomologadas de={de} ate={ate} uf={uf} filtroSemCobertura={!!(tipo || esfera || poder || modalidade)}
        aoFiltrar={(u) => mudar({ uf:u || null })} aoAbrirCatalogo={() => mudar({ catalogo: '1', pgCatalogo: null, cod: null })}
        aoPesquisarAngulo={retomarBusca} /> }

    {mostrarCatalogo && <div id="catalogo-mercado"><Card className="mb-4 p-4 sm:p-5">
      <h2 className="text-lg font-semibold">Catálogo de materiais e serviços</h2>
      <p className="mt-1 text-sm text-muted-foreground">Escolha um item para analisar suas compras homologadas. Os filtros de órgão e período valem para a análise, não para esta lista.</p>
      <div className="my-3 flex flex-wrap gap-2" aria-label="Sugestões de busca">
        {SUGESTOES_MERCADO.filter(x => !tipo || x.tipo === tipo).map(x => <button key={x.texto} type="button" onClick={() => {
          setTermo(x.texto); setTodasOpcoes(false); mudar({ q: x.texto, tipo: x.tipo, cod: null, pgCatalogo: null, catalogo: null })
        }} className="rounded-full border bg-card px-3 py-1.5 text-sm hover:border-primary/60">{x.texto}</button>)}
      </div>
      {navegacao.isLoading ? <Carregando texto="Carregando o catálogo…" /> : navegacao.isError
        ? <p className="text-sm" role="alert">{navegacao.error.message} <button type="button" className="font-semibold text-primary underline" onClick={() => navegacao.refetch()}>Tentar novamente</button></p>
        : <>
          {!navegacao.data?.data.length && <p className="text-sm text-muted-foreground">Nenhum item nesta página do catálogo.</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {navegacao.data?.data.map(c => {
              const ativo = selecionados.includes(chave(c))
              return <button key={chave(c)} type="button" aria-pressed={ativo}
                onClick={() => mudar({ cod: ativo ? null : chave(c) })}
                className={cn('flex min-w-0 items-center gap-2 rounded-xl border p-2.5 text-left text-sm', ativo ? 'border-primary bg-primary/10' : 'hover:border-primary/60')}>
                {ativo ? <Check className="h-4 w-4 shrink-0 text-primary" /> : c.tipo === 'M' ? <Package className="h-4 w-4 shrink-0" /> : <Wrench className="h-4 w-4 shrink-0" />}
                <span className="min-w-0 break-words"><span className="block font-semibold">{c.nome}</span><span className="text-xs text-muted-foreground">{c.tipo === 'M' ? 'Material' : 'Serviço'} · cód. {c.codigo}</span></span>
              </button>
            })}
          </div>
          {(pagina > 1 || navegacao.data?.mais) && <div className="mt-3 flex flex-wrap items-center justify-between gap-2" aria-label="Paginação do catálogo">
            <Button variante="contorno" tamanho="sm" disabled={pagina === 1} onClick={() => mudar({ pgCatalogo: String(pagina - 1), cod: null })}>Anterior</Button>
            <span className="text-sm">Página {pagina}</span>
            <Button variante="contorno" tamanho="sm" disabled={!navegacao.data?.mais || pagina >= PAGINAS_CATALOGO_MERCADO}
              onClick={() => mudar({ pgCatalogo: String(pagina + 1), cod: null })}>Próxima</Button>
          </div>}
          {pagina >= PAGINAS_CATALOGO_MERCADO && navegacao.data?.mais && <p className="mt-2 text-xs text-muted-foreground">Use uma palavra-chave para encontrar outros itens do catálogo.</p>}
        </>}
    </Card></div>}
    {q && (catalogo.isLoading ? <Carregando texto="Pesquisando no catálogo do governo…" />
      : catalogo.isError ? <Card className="p-4 text-sm" role="alert">{(catalogo.error as Error).message} <button type="button" className="font-semibold text-primary underline" onClick={() => catalogo.refetch()}>Tentar novamente</button></Card>
      : opcoes.length === 0 ? <Vazio titulo="Nada encontrado no catálogo" texto={(catalogo.data?.catalogo.itens ?? 0) < 1000 ? 'O catálogo pode estar sendo atualizado. Tente novamente mais tarde.' : 'Tente outra palavra ou confira o tipo selecionado.'} />
      : <>
        <div className="mb-4">
          <p className="mb-2 text-sm font-medium">Itens do catálogo na análise <span className="font-normal text-muted-foreground">({selecionados.length} de até {MAX_CODIGOS}; toque para incluir ou tirar)</span></p>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
            {visiveis.map((c) => {
              const ativo = selecionados.includes(chave(c))
              return <button key={chave(c)} type="button" aria-pressed={ativo} onClick={() => alternar(chave(c))}
                className={cn('flex max-w-[16rem] shrink-0 items-center gap-2 rounded-2xl border px-3 py-2 text-left text-sm transition sm:max-w-xs', ativo ? 'border-primary bg-primary/10' : 'bg-card text-muted-foreground hover:border-primary/60')}>
                {ativo ? <Check className="h-4 w-4 shrink-0 text-primary" /> : c.tipo === 'M' ? <Package className="h-4 w-4 shrink-0" /> : <Wrench className="h-4 w-4 shrink-0" />}
                <span className="min-w-0"><span className="block truncate font-semibold">{c.nome}</span><span className="block truncate text-xs text-muted-foreground">{c.tipo === 'M' ? 'Material' : 'Serviço'} · cód. {c.codigo}</span></span>
              </button>
            })}
            {opcoes.length > visiveis.length && <button type="button" onClick={() => setTodasOpcoes(true)} className="shrink-0 rounded-2xl border border-dashed px-3 py-2 text-sm font-semibold text-primary">Ver mais {opcoes.length - visiveis.length}</button>}
            {todasOpcoes && opcoes.length > 6 && <button type="button" onClick={() => setTodasOpcoes(false)} className="shrink-0 rounded-2xl px-3 py-2 text-sm font-semibold text-muted-foreground">Ver menos</button>}
          </div>
          {padrao.some(c => c.sinonimo) && <p className="mt-2 text-xs text-muted-foreground">A busca usa o nome oficial do item no catálogo. Confira o código antes de comparar preços.</p>}
          {melhorNivel === 0 && !codigosUrl.length && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">Nenhum item tem esse nome no catálogo. Escolha um resultado relacionado, se fizer sentido, ou tente uma palavra mais simples (ex.: "papel" em vez de "folha A4").</p>}
        </div>

      </>)}
    {mostrandoHistorico && <>
      {!q && <p className="mb-3 text-sm font-medium">Analisando {nomes[selecionados[0]]?.nome ?? selecionados[0]}</p>}
        {mercado.isLoading ? <Esqueleto /> : mercado.isError ? <Card className="p-4 text-sm">{(mercado.error as Error).message} <button className="font-semibold text-primary underline" onClick={() => mercado.refetch()}>Tentar novamente</button></Card>
          : a && (a.itens === 0 ? <Vazio titulo="Nenhuma compra homologada no período" texto="Amplie o período, tire filtros ou inclua outros itens do catálogo." />
            : <Resultado a={a} nomes={nomes} uf={uf} atualizando={mercado.isFetching} aoFiltrarUf={(u) => mudar({ uf: u })} aoAbrir={setAngulo} />)}

        {a && angulo && <PainelAngulo angulo={angulo} a={a} nomes={nomes} aoFechar={() => setAngulo(null)}
          aoFiltrarUf={(u) => { setAngulo(null); mudar({ uf: u }) }} aoSoCodigo={(c) => { setAngulo(null); mudar({ cod: c }) }} />}
      </>}
  </>
}

function Esqueleto() {
  return <div aria-busy="true" aria-label="Consultando as compras">
    <p className="mb-3 text-sm text-muted-foreground">Consultando as compras… pode levar alguns segundos.</p>
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="h-72 animate-pulse rounded-2xl bg-muted lg:col-span-3" /><div className="h-72 animate-pulse rounded-2xl bg-muted lg:col-span-2" />
    </div>
    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-32 animate-pulse rounded-2xl bg-muted" />)}</div>
  </div>
}

function Resultado({ a, nomes, uf, atualizando, aoFiltrarUf, aoAbrir }: { a: AnaliseMercado; nomes: Record<string, ItemCatalogo>; uf: string; atualizando: boolean; aoFiltrarUf: (u: string) => void; aoAbrir: (x: Angulo) => void }) {
  const angulos: { id: Angulo; titulo: string; valor?: number; legenda: string; icone: typeof Tag; cor: string }[] = [
    { id: 'itens', titulo: 'Correspondências', valor: a.itens, legenda: 'itens homologados', icone: FileSearch, cor: 'text-sky-500' },
    { id: 'catalogo', titulo: 'Catálogo', valor: a.catalogo.length, legenda: 'itens do catálogo', icone: BookOpen, cor: 'text-sky-500' },
    { id: 'estados', titulo: 'Estados', valor: a.porUf.length, legenda: 'estados com compras', icone: MapPin, cor: 'text-emerald-500' },
    { id: 'orgaos', titulo: 'Órgãos', valor: a.totalOrgaos, legenda: 'órgãos compradores', icone: Landmark, cor: 'text-emerald-500' },
    { id: 'empresas', titulo: 'Empresas', valor: a.totalEmpresas, legenda: 'empresas vencedoras', icone: Building2, cor: 'text-amber-500' },
    { id: 'marcas', titulo: 'Marcas', valor: a.totalMarcas || undefined, legenda: a.totalMarcas ? 'marcas identificadas' : 'Nenhuma marca identificada na fonte', icone: Tag, cor: 'text-amber-500' },
  ]
  return <div className={cn('transition-opacity', atualizando && 'opacity-60')}>
    <div className="grid gap-4 lg:grid-cols-5">
      <Card className="p-4 sm:p-5 lg:col-span-3">
        <h2 className="mb-1 flex items-center gap-2 font-semibold"><MapPin className="h-4 w-4 text-emerald-500" />Valor contratado por estado</h2>
        <p className="mb-3 text-xs text-muted-foreground">Toque em um estado para ver os detalhes.</p>
        <MapaEstados porUf={a.porUf} ufFiltrada={uf} aoFiltrar={aoFiltrarUf} />
      </Card>
      <div className="flex flex-col gap-4 lg:col-span-2">
        <Card className="border-emerald-500/40 bg-emerald-500/5 p-5 text-center">
          <p className="break-words text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-4xl">{formatarMoeda(a.valorTotal)}</p>
          <p className="mt-1 font-semibold">Valor total contratado</p>
          <p className="mt-1 text-xs text-muted-foreground">{numero(a.itens)} itens homologados em {numero(a.compras)} compras</p>
        </Card>
        <Card className="flex-1 p-4 sm:p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><BarChart3 className="h-4 w-4 text-violet-500" />Valor por mês</h2>
          <BarrasMes porMes={a.porMes} ate={a.ate} />
        </Card>
      </div>
    </div>

    <div className="my-6 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground"><span className="h-px flex-1 bg-border" />Ângulos de análise<span className="h-px flex-1 bg-border" /></div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {angulos.map((g) => <button key={g.id} type="button" onClick={() => aoAbrir(g.id)} className="lf-cartao group rounded-2xl border bg-card p-4 text-center transition hover:border-primary/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        <g.icone className={cn('mx-auto h-5 w-5', g.cor)} />
        <p className="mt-2 text-sm font-semibold">{g.titulo}</p>
        {g.valor !== undefined && <p className="mt-1 text-2xl font-bold tabular-nums">{numero(g.valor)}</p>}
        <p className="text-xs text-muted-foreground">{g.legenda}</p>
        <p className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary group-hover:underline">Analisar <ArrowRight className="h-3.5 w-3.5" /></p>
      </button>)}
    </div>

    <div className="mt-6 grid gap-4 md:grid-cols-2">
      <Card className="p-4 sm:p-5">
        <h2 className="mb-3 font-semibold">Preço praticado</h2>
        <ul className="space-y-3">{a.unidades.slice(0, 3).map((u) => <li key={u.unidade}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Por {u.unidade} · {numero(u.n)} {u.n === 1 ? 'compra' : 'compras'}</p>
          <p className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{formatarMoeda(u.mediana)} <span className="text-xs font-normal text-muted-foreground">mediana</span></p>
          <p className="text-xs text-muted-foreground">mín. {formatarMoeda(u.minimo)} · máx. {formatarMoeda(u.maximo)}</p>
        </li>)}</ul>
        <p className="mt-3 text-xs text-muted-foreground">Itens diferentes juntos podem variar muito; escolha um só item do catálogo para comparar preços.</p>
      </Card>
      <Rosca titulo="Valores por esfera" partes={a.esferas.map((x) => ({ rotulo: ESFERA_NOME[x.id] ?? x.id, valor: x.valor }))} />
      <Rosca titulo="Valores por poder" partes={a.poderes.map((x) => ({ rotulo: PODER_NOME[x.id] ?? x.id, valor: x.valor }))} />
      <Rosca titulo="Valores por modalidade" partes={a.modalidades.map((x) => ({ rotulo: MODALIDADE_NOME[x.id] ?? `Modalidade ${x.id}`, valor: x.valor }))} />
    </div>

    <p className="mt-5 text-xs text-muted-foreground">
      Compras homologadas, com o vencedor de cada item.
      {a.incompleto ? ` Há muitas compras no período: a análise considera até ${numero(a.limitePorItem ?? 1000)} compras por item do catálogo, então os totais reais são maiores. Reduza o período ou escolha menos itens para ver mais.` : ''}
      {a.descartadas ? ` ${numero(a.descartadas)} ${a.descartadas === 1 ? 'compra com preço fora do padrão foi descartada' : 'compras com preço fora do padrão foram descartadas'} (mais de 50 vezes acima ou abaixo da mediana, quase sempre erro de digitação).` : ''}
      {' '}Itens do catálogo: {a.catalogo.map((c) => nomes[c.codigo]?.nome ?? c.codigo).join(', ')}.
    </p>
  </div>
}

function VisaoGeralHomologadas({ de, ate, uf, filtroSemCobertura, aoFiltrar, aoAbrirCatalogo, aoPesquisarAngulo }: {
  de: string; ate: string; uf: string; filtroSemCobertura: boolean; aoFiltrar: (u: string) => void; aoAbrirCatalogo: () => void; aoPesquisarAngulo: (x: AnguloPanorama) => void
}) {
  const org = useOrgOpcional()?.org
  const carga = useQuery({
    queryKey: ['panorama-dados-mercado', org?.id],
    enabled: !!org?.id && import.meta.env.VITE_MERCADO_CARGA_DINAMICA === '1',
    queryFn: ({ signal }) => buscarPanoramaDinamico(org!.id, signal),
    staleTime: 120_000, retry: false,
  })
  const [fonte, setFonte] = useState<FontePanoramaMercado>('historico')
  // Histórico verificado: resumido no servidor (três anos não cabem no navegador). Coleta atual: amostra pequena, local.
  const historico = useQuery({
    queryKey: ['mercado-historico', de, ate, uf],
    enabled: fonte === 'historico',
    queryFn: ({ signal }) => buscarHistoricoMercado({ de, ate, uf }, signal),
    staleTime: 10 * 60_000, retry: 1,
  })
  const coleta = fonte === 'coleta' ? carga.data ?? undefined : undefined
  const geralColeta = useMemo(() => resumirPanoramaAmostra({ de, ate }, coleta?.panorama), [de, ate, coleta])
  const aColeta = useMemo(() => uf ? resumirPanoramaAmostra({ de, ate, uf }, coleta?.panorama) : geralColeta, [de, ate, uf, geralColeta, coleta])
  const h = fonte === 'historico' ? historico.data : undefined
  const vazio: PanoramaAmostra = { porUf: [], porMes: [], valor: 0, itens: 0, de: null, ate: null }
  const geral = fonte === 'historico' ? h?.geral ?? vazio : geralColeta
  const a = fonte === 'historico' ? h?.recorte ?? vazio : aColeta
  const disponivel = !filtroSemCobertura && a.de !== null
  const porUf = filtroSemCobertura ? [] : geral.porUf
  const indicadoresColeta = useMemo(() => disponivel && coleta ? resumirIndicadoresPanorama({ de, ate, uf }, coleta.indicadores) : null, [de, ate, uf, disponivel, coleta])
  const indicadores = disponivel ? (fonte === 'historico' ? h?.indicadores ?? null : indicadoresColeta) : null
  const dataCurta = (v: string) => v.split('-').reverse().join('/')
  const ultimoDia = fonte === 'historico' ? h?.ultimoDia ?? null : (coleta?.panorama.dias.reduce((m, d) => (d.day > m ? d.day : m), '') || null)
  const [modal, setModal] = useState<AnguloPanorama | null>(null)
  const fechar = () => setModal(null)
  const marcas = fonte === 'historico' ? h?.marcas : undefined

  return <section className="space-y-4" aria-label="Visão geral de compras homologadas">
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Recorte das compras homologadas">
      <Button type="button" tamanho="sm" variante={fonte === 'historico' ? 'primario' : 'contorno'} aria-pressed={fonte === 'historico'} onClick={() => setFonte('historico')}>Histórico verificado</Button>
      <Button type="button" tamanho="sm" variante={fonte === 'coleta' ? 'primario' : 'contorno'} aria-pressed={fonte === 'coleta'} onClick={() => setFonte('coleta')}>Coleta atual</Button>
    </div>
    {fonte === 'historico' && historico.isFetching && <p role="status" className="text-xs text-muted-foreground">Consultando o histórico.</p>}
    {h?.descartadas?.compras ? <p className="text-xs text-muted-foreground">{h.descartadas.compras === 1 ? '1 compra com valor homologado acima de R$ 1 bilhão ficou' : `${h.descartadas.compras.toLocaleString('pt-BR')} compras com valor homologado acima de R$ 1 bilhão ficaram`} fora das somas de valor (provável erro de digitação no portal; juntas, {moedaCurta(h.descartadas.valor)}).</p> : null}
    {fonte === 'historico' && historico.isError && <p role="alert" className="text-xs text-muted-foreground">{historico.error.message} <button type="button" className="underline" onClick={() => void historico.refetch()}>Tentar novamente</button></p>}
    {fonte === 'coleta' && carga.isFetching && <p role="status" className="text-xs text-muted-foreground">Consultando a atualização da base.</p>}
    {fonte === 'coleta' && !carga.isFetching && !carga.data && <p className="text-xs text-muted-foreground">Sem carga mais recente confirmada. Exibindo o recorte publicado.</p>}
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-5">
      <Card className="min-w-0 p-4 sm:p-5 lg:col-span-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><MapPin className="h-4 w-4 text-emerald-500" />Valor homologado por estado</h2>
          <span className="rounded-full border border-amber-500/40 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">Cobertura parcial</span>
        </div>
        <MapaEstados porUf={porUf} ufFiltrada={uf} aoFiltrar={aoFiltrar} amostra />
      </Card>
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
        <Card className="min-w-0 border-emerald-500/40 bg-emerald-500/5 p-4 sm:p-5">
          <h2 className="font-semibold">{uf ? `Subtotal em ${UF_NOME[uf] ?? uf}` : 'Subtotal verificado'}</h2>
          {disponivel ? <>
            <p className="mt-1.5 break-words text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-4xl">{formatarMoeda(a.valor)}</p>
            <p className="mt-1 text-xs text-muted-foreground">{numero(a.itens)} resultados de itens{indicadores && ` em ${numero(indicadores.compras)} compras`}</p>
            {fonte === 'historico' && ultimoDia && <p className="mt-1 text-xs text-muted-foreground">Dados até {dataCurta(ultimoDia)} · atualizados todo dia com os resultados publicados no Compras.gov.</p>}
          </> : <p className="mt-2 text-sm text-muted-foreground">{filtroSemCobertura
            ? 'Não há dados de visão geral para essa combinação. Pesquise um produto ou serviço para aplicar esses filtros.'
            : 'Sem valores verificados neste recorte. Isso não significa que não houve compras.'}</p>}
          {uf && <button type="button" onClick={() => aoFiltrar('')} className="mt-2 text-xs font-semibold text-primary underline">Ver todos os estados</button>}
        </Card>
        <GraficoMensalPanorama porMes={disponivel ? a.porMes : []} de={disponivel ? a.de : null} ate={disponivel ? a.ate : null} />
      </div>
    </div>
    {disponivel && <section className="space-y-3" aria-label="Indicadores do recorte">
      <h2 className="font-semibold">Indicadores do recorte</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <CartaoPanorama titulo="Correspondências" icone={FileSearch} valor={a.itens} legenda="resultados de itens" acao="Ver correspondências" onClick={() => setModal('itens')} />
        <CartaoPanorama titulo="Catálogo" icone={BookOpen} valor={indicadores?.catalogo ?? undefined} legenda={indicadores?.catalogo != null ? "Códigos de material e serviço verificados" : "Contagem não verificada neste recorte"} acao="Explorar catálogo" onClick={aoAbrirCatalogo} />
        <CartaoPanorama titulo="Estados" icone={MapPin} valor={indicadores?.ufs ?? a.porUf.length} legenda="UFs com dados" acao="Ver estados" onClick={() => setModal('estados')} />
        <CartaoPanorama titulo="Órgãos" icone={Landmark} valor={indicadores?.orgaos} legenda={indicadores ? 'órgãos identificados' : 'Contagem indisponível'} acao="Ver órgãos" onClick={() => setModal('orgaos')} />
        <CartaoPanorama titulo="Empresas" icone={Building2} valor={indicadores?.empresas ?? undefined} legenda={indicadores?.empresas != null ? "CNPJs vencedores identificados" : "Contagem não verificada neste recorte"} acao="Buscar para ver empresas" onClick={() => aoPesquisarAngulo('empresas')} />
        <CartaoPanorama titulo="Marcas" icone={Tag} valor={indicadores?.marcas ?? undefined} legenda={legendaMarcas(indicadores?.marcas ?? null, marcas)} acao="Ver marcas" onClick={() => setModal('marcas')} />
      </div>
      {indicadores && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Rosca titulo="Valores por esfera" partes={indicadores.partes.esfera} />
        <Rosca titulo="Valores por poder" partes={indicadores.partes.poder} />
        <Rosca titulo="Valores por modalidade" partes={indicadores.partes.modalidade} />
      </div>}
      {a.de && a.ate && <p className="text-xs text-muted-foreground">Homologações observadas de {dataCurta(a.de)} a {dataCurta(a.ate)}. Os valores não representam o total nacional nem o período inteiro selecionado.</p>}
    </section>}
    {disponivel && modal && <Modal aberto largo titulo={TITULOS_PANORAMA[modal]} aoFechar={fechar}>
      <DetalhesPanorama angulo={modal} panorama={a} indicadores={indicadores} marcas={marcas}
        aoFiltrar={(u) => { fechar(); aoFiltrar(u) }}
        aoPesquisar={(x) => { fechar(); aoPesquisarAngulo(x) }} />
    </Modal>}
  </section>
}

const TITULOS_PANORAMA: Record<AnguloPanorama,string> = {
  itens: 'Correspondências homologadas', estados: 'Estados com dados', orgaos: 'Órgãos no recorte',
  empresas: 'Empresas vencedoras', marcas: 'Marcas identificadas',
}

export function DetalhesPanorama({ angulo, panorama, indicadores, marcas, aoFiltrar, aoPesquisar }: {
  angulo: AnguloPanorama; panorama: PanoramaAmostra; indicadores: IndicadoresPanorama | null; marcas?: MarcasHistorico
  aoFiltrar: (uf:string) => void; aoPesquisar: (x:AnguloPanorama) => void
}) {
  const busca = (rotulo:string) => <Button type="button" variante="contorno" className="mt-3" onClick={() => aoPesquisar(angulo)}>{rotulo}</Button>
  const estado = (uf:string) => <button type="button" onClick={() => aoFiltrar(uf)} className="text-left font-semibold text-primary hover:underline">{UF_NOME[uf] ?? uf}</button>
  if (angulo === 'itens') return <>
    <p className="mb-3 text-sm text-muted-foreground">Resultados homologados por mês no recorte observado. Pesquise um produto ou serviço para abrir as compras individuais.</p>
    <ul className="divide-y" aria-label="Correspondências por mês">{panorama.porMes.map(x => <li key={x.mes} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
      <span className="font-medium">{mesLegenda.format(new Date(`${x.mes}-15T12:00:00Z`)).replace('.', '')}</span>
      <span className="tabular-nums">{numero(x.itens)} resultados · {formatarMoeda(x.valor)}</span>
    </li>)}</ul>
    {busca('Buscar correspondências por produto ou serviço')}
  </>
  if (angulo === 'estados') return <>
    <p className="mb-3 text-sm text-muted-foreground">Selecione um estado para filtrar o panorama. Os subtotais consideram somente os dias observados.</p>
    <ul className="divide-y" aria-label="Resultados por estado">{panorama.porUf.map(x => <li key={x.uf} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
      {estado(x.uf)}<span className="tabular-nums">{numero(x.itens)} resultados · {formatarMoeda(x.valor)}</span>
    </li>)}</ul>
  </>
  if (angulo === 'orgaos') return <>
    <p className="mb-3 text-sm text-muted-foreground">{indicadores ? `${numero(indicadores.orgaos)} órgãos identificados no recorte. Um órgão pode aparecer em mais de uma UF; não some as linhas como se fossem órgãos diferentes.` : 'Não há contagem de órgãos verificada neste recorte.'}</p>
    {indicadores && <ul className="divide-y" aria-label="Órgãos por estado">{indicadores.orgaosPorUf.filter(x => x.orgaos > 0).map(x => <li key={x.uf} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
      {estado(x.uf)}<span className="tabular-nums">{numero(x.orgaos)} {x.orgaos === 1 ? 'órgão' : 'órgãos'}</span>
    </li>)}</ul>}
    {busca('Buscar órgãos por produto ou serviço')}
  </>
  if (angulo === 'marcas' && marcas?.lista.length) return <>
    <p className="mb-3 text-sm text-muted-foreground">
      {numero(marcas.total ?? marcas.lista.length)} marcas em {numero(marcas.itens)} resultados com marca informada. Só entram compras feitas pelo Compras.gov.br em que o fornecedor informou a marca (fonte: Painel de Preços); compras de outros portais e serviços ficam de fora.
      {marcas.mesesSemMarcas > 0 && ` ${marcas.mesesSemMarcas === 1 ? 'Um mês do recorte ainda não tem' : `${marcas.mesesSemMarcas} meses do recorte ainda não têm`} marcas levantadas.`}
      {marcas.lista.length < (marcas.total ?? 0) && ` Abaixo, as ${numero(marcas.lista.length)} de maior valor.`}
    </p>
    <ul className="divide-y" aria-label="Marcas por valor">{marcas.lista.map(x => <li key={x.marca} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
      <span className="min-w-0 break-words font-medium">{x.marca}</span>
      <span className="tabular-nums">{numero(x.itens)} {x.itens === 1 ? 'resultado' : 'resultados'} · {formatarMoeda(x.valor)}</span>
    </li>)}</ul>
    {busca('Ver marcas de um produto')}
  </>
  return <>
    <p className="text-sm text-muted-foreground">{angulo === 'marcas'
      ? `${marcas?.carga && !marcas.carga.completa && marcas.carga.pdms > 0 ? `O levantamento das marcas de todas as compras está em andamento (${Math.floor(marcas.carga.consultados / marcas.carga.pdms * 100)}% dos produtos consultados) e aparece aqui quando terminar. ` : ''}Busque um produto para ver as marcas registradas nas respectivas homologações. Quando a fonte não informar a marca, a análise sinaliza a falta desse dado.`
      : 'Busque um produto ou serviço para identificar as empresas vencedoras das compras correspondentes.'}</p>
    {busca(angulo === 'marcas' ? 'Buscar marcas por produto' : 'Buscar empresas por produto ou serviço')}
  </>
}

function CartaoPanorama({ titulo, icone: Icone, valor, legenda, acao, onClick }: {
  titulo: string; icone: typeof Tag; valor?: number; legenda: string; acao?: string; onClick?: () => void
}) {
  return <Card className="h-full min-w-0 p-3 text-center sm:p-4">
    <Icone aria-hidden="true" className="mx-auto h-5 w-5 text-primary" />
    <h3 className="mt-2 break-words text-sm font-semibold">{titulo}</h3>
    {valor !== undefined && <p className="mt-1 text-2xl font-bold tabular-nums">{numero(valor)}</p>}
    <p className="mt-1 text-xs text-muted-foreground">{legenda}</p>
    {acao && onClick && <button type="button" onClick={onClick} className="mt-2 inline-flex min-h-8 items-center justify-center gap-1 text-xs font-semibold text-primary hover:underline">{acao} <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /></button>}
  </Card>
}

export function GraficoMensalPanorama({ porMes, de, ate }: { porMes: MesMapaAmostra[]; de: string | null; ate: string | null }) {
  const max = Math.max(1, ...porMes.map(m => m.valor))
  return <Card className="min-w-0 flex-1 p-4 sm:p-5">
    <h2 className="mb-2 flex items-center gap-2 font-semibold"><BarChart3 className="h-4 w-4 text-violet-500" />Valor homologado por mês</h2>
    {!porMes.length ? <p className="text-sm text-muted-foreground">Sem dados mensais verificados para este recorte.</p> : <>
      <ul aria-label="Subtotais mensais verificados" className="flex items-stretch gap-2 overflow-x-auto pb-1">
        {porMes.map(m => {
          const rotulo = mesLegenda.format(new Date(`${m.mes}-15T12:00:00Z`)).replace('.', '').replace(' de ', '/')
          return <li key={m.mes} className="relative flex min-w-[6.5rem] max-w-[9rem] flex-1 flex-col gap-1 py-1 text-center">
            <span className="truncate text-xs font-medium tabular-nums" title={formatarMoeda(m.valor)}><span aria-hidden="true">{moedaCurta(m.valor)}</span><span className="sr-only">{formatarMoeda(m.valor)}</span></span>
            <span aria-hidden="true" className="flex h-24 items-end rounded bg-muted/50 p-1">
              <span className="w-full rounded-t-sm bg-emerald-500" style={{ height: `${m.valor > 0 ? Math.max(3, m.valor / max * 100) : 0}%` }} />
            </span>
            <span className="text-xs capitalize text-muted-foreground">{rotulo}</span>
            <span className="text-[11px] text-muted-foreground">{m.dias} {m.dias === 1 ? 'dia observado' : 'dias observados'}</span>
          </li>
        })}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{de && ate && de.slice(0, 7) === ate.slice(0, 7) ? 'O gráfico mostra apenas o mês com dados verificados. ' : ''}Meses sem cobertura não aparecem como zero.</p>
    </>}
  </Card>
}

function MapaEstados({ porUf, ufFiltrada, aoFiltrar, amostra = false }: { porUf: AnaliseMercado['porUf']; ufFiltrada: string; aoFiltrar: (u: string) => void; amostra?: boolean }) {
  const [destaque, setDestaque] = useState<string | null>(null)
  const dados = Object.fromEntries(porUf.map((u) => [u.uf, u]))
  const max = Math.max(1, ...porUf.map((u) => u.valor))
  const total = porUf.reduce((s, u) => s + u.valor, 0) || 1
  const atual = destaque ? dados[destaque] : null
  return <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem] lg:grid-cols-[minmax(0,1fr)_13rem]">
    <svg viewBox={`0 0 ${MAPA_LARGURA} ${MAPA_ALTURA}`} className="mx-auto w-full max-w-md" role="img" aria-label={amostra ? "Mapa do Brasil com valores homologados verificados por estado" : "Mapa do Brasil com o valor contratado por estado"}>
      {ESTADOS_MAPA.map((e) => {
        const d = dados[e.uf]
        const intensidade = d ? 0.18 + 0.82 * Math.sqrt(d.valor / max) : 0
        return <path key={e.uf} d={e.d} onClick={() => setDestaque(e.uf)} onMouseEnter={() => setDestaque(e.uf)}
          className={cn('cursor-pointer stroke-card transition-[fill-opacity]', d ? 'fill-emerald-500' : 'fill-muted', (destaque === e.uf || ufFiltrada === e.uf) && 'stroke-foreground')}
          style={{ fillOpacity: d ? intensidade : 1, strokeWidth: destaque === e.uf || ufFiltrada === e.uf ? 2.5 : 1 }}>
          <title>{`${UF_NOME[e.uf]}: ${d ? `${formatarMoeda(d.valor)} em ${numero(d.itens)} itens` : amostra ? 'sem valores verificados na amostra' : 'sem compras'}`}</title>
        </path>
      })}
    </svg>
    <div className="min-w-0">
      {atual || destaque ? <div className="rounded-xl bg-muted/60 p-3 text-sm">
        <p className="font-semibold">{UF_NOME[destaque!]}</p>
        {atual ? <>
          <p className="mt-1 text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{formatarMoeda(atual.valor)}</p>
          <p className="text-xs text-muted-foreground">{numero(atual.itens)} itens · {((atual.valor / total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do {amostra ? 'subtotal' : 'total'}</p>
          {ufFiltrada !== destaque && <button type="button" onClick={() => aoFiltrar(destaque!)} className="mt-2 text-xs font-semibold text-primary hover:underline">Analisar só este estado</button>}
        </> : <p className="mt-1 text-xs text-muted-foreground">{amostra ? 'Sem valores verificados na amostra.' : 'Sem compras no período.'}</p>}
      </div> : null}
      <p className="mb-1.5 mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{amostra ? 'Estados com maiores subtotais' : 'Maiores compradores'}</p>
      <ol className="space-y-1.5 text-sm">
        {porUf.slice(0, 5).map((u) => <li key={u.uf}><button type="button" onClick={() => setDestaque(u.uf)} className="w-full text-left">
          <span className="flex justify-between gap-2"><span className="font-medium">{u.uf}</span><span className="tabular-nums text-muted-foreground">{moedaCurta(u.valor)}</span></span>
          <span className="mt-1 block h-1.5 rounded-full bg-muted"><span className="block h-1.5 rounded-full bg-emerald-500" style={{ width: `${(u.valor / max) * 100}%` }} /></span>
        </button></li>)}
      </ol>
    </div>
  </div>
}

function BarrasMes({ porMes, ate }: { porMes: AnaliseMercado['porMes']; ate: string }) {
  if (!porMes.length) return <p className="text-sm text-muted-foreground">Sem datas de resultado no período.</p>
  // Preenche os meses sem compras para o eixo não pular meses.
  const meses: { mes: string; valor: number; itens: number }[] = []
  const dados = Object.fromEntries(porMes.map((m) => [m.mes, m]))
  const [ai, mi] = porMes[0].mes.split('-').map(Number), [af, mf] = porMes[porMes.length - 1].mes.split('-').map(Number)
  for (let y = ai, m = mi; y < af || (y === af && m <= mf); m === 12 ? (y++, m = 1) : m++) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    meses.push(dados[k] ?? { mes: k, valor: 0, itens: 0 })
  }
  const max = Math.max(1, ...meses.map((m) => m.valor))
  const fim = new Date(`${ate}T12:00:00`), limite = new Date(fim.getFullYear(), fim.getMonth() - 1, 1)
  const consolidando = (mes: string) => new Date(`${mes}-01T12:00:00`) >= limite
  const rotulo = (mes: string) => new Date(`${mes}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')
  const passo = meses.length > 18 ? 3 : meses.length > 12 ? 2 : 1
  return <>
    <div className="flex h-44 items-end gap-[3px]" role="img" aria-label="Valor contratado por mês">
      {meses.map((m, i) => <div key={m.mes} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${new Date(`${m.mes}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}: ${formatarMoeda(m.valor)} · ${m.itens} itens`}>
        <div className={cn('w-full rounded-t-sm', consolidando(m.mes) ? 'bg-emerald-500/40' : 'bg-emerald-500')} style={{ height: `${m.valor ? Math.max(3, (m.valor / max) * 100) : 0}%` }} />
        <span className={cn('mt-1 h-3 truncate text-center text-[10px] leading-3 text-muted-foreground', i % passo && 'invisible')}>{rotulo(m.mes)}</span>
      </div>)}
    </div>
    <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground"><span className="mt-0.5 h-3 w-3 shrink-0 rounded-sm bg-emerald-500/40" />Meses em consolidação: os valores tendem a crescer à medida que as compras são homologadas.</p>
  </>
}

function Rosca({ titulo, partes }: { titulo: string; partes: { rotulo: string; valor: number }[] }) {
  const total = partes.reduce((s, p) => s + p.valor, 0)
  const R = 15.915 // circunferência 100
  let acumulado = 0
  return <Card className="p-4 sm:p-5">
    <h2 className="mb-3 font-semibold">{titulo}</h2>
    {!total ? <p className="text-sm text-muted-foreground">Sem dados.</p> : <div className="flex items-center gap-4">
      <svg viewBox="0 0 42 42" className="h-28 w-28 shrink-0 -rotate-90" role="img" aria-label={titulo}>
        <circle cx="21" cy="21" r={R} fill="none" className="stroke-muted" strokeWidth="7" />
        {partes.map((p, i) => {
          const pct = (p.valor / total) * 100
          const el = <circle key={p.rotulo} cx="21" cy="21" r={R} fill="none" stroke={CORES[i % CORES.length]} strokeWidth="7" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={-acumulado} />
          acumulado += pct
          return el
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-1.5 text-sm">{partes.slice(0, 6).map((p, i) => <li key={p.rotulo} className="flex items-start gap-2">
        <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: CORES[i % CORES.length] }} />
        <span className="min-w-0"><span className="block truncate font-medium">{p.rotulo} <span className="text-muted-foreground">{Math.round((p.valor / total) * 100)}%</span></span><span className="block whitespace-nowrap text-xs tabular-nums text-muted-foreground">{moedaCurta(p.valor)}</span></span>
      </li>)}</ul>
    </div>}
  </Card>
}

interface Soma { itens: number; valor: number }
interface Coluna<T> { id: string; rotulo: string; valor: (x: T) => number | string; render?: (x: T) => ReactNode; numerica?: boolean }

function Tabela<T extends Soma>({ linhas, colunas, rotuloGrafico, chave }: { linhas: T[]; colunas: Coluna<T>[]; rotuloGrafico: (x: T) => string; chave: (x: T) => string }) {
  const [ordem, setOrdem] = useState<{ id: string; desc: boolean }>({ id: 'valor', desc: true })
  const [pagina, setPagina] = useState(0), [modo, setModo] = useState<'tabela' | 'grafico'>('tabela')
  const col = colunas.find((c) => c.id === ordem.id) ?? colunas[0]
  const ordenadas = [...linhas].sort((a, b) => { const x = col.valor(a), y = col.valor(b); const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR'); return ordem.desc ? -r : r })
  const POR = 10, paginas = Math.max(1, Math.ceil(ordenadas.length / POR))
  const visiveis = ordenadas.slice(pagina * POR, pagina * POR + POR)
  const valorCol = colunas.find((c) => c.id === 'valor')!
  const max = Math.max(1, ...ordenadas.slice(0, 10).map((x) => Number(valorCol.valor(x))))
  return <>
    <div className="mb-3 inline-flex rounded-full border p-0.5 text-sm" role="group" aria-label="Exibição">
      {([['tabela', 'Tabela', Table2], ['grafico', 'Gráfico', BarChart3]] as const).map(([id, r, Icone]) => <button key={id} type="button" aria-pressed={modo === id} onClick={() => setModo(id)}
        className={cn('inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-medium', modo === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}><Icone className="h-4 w-4" />{r}</button>)}
    </div>
    {modo === 'grafico' ? <ol className="space-y-3">
      {[...linhas].sort((a, b) => Number(valorCol.valor(b)) - Number(valorCol.valor(a))).slice(0, 10).map((x) => <li key={chave(x)} className="text-sm">
        <div className="flex justify-between gap-3"><span className="min-w-0 truncate font-medium">{rotuloGrafico(x)}</span><span className="shrink-0 tabular-nums text-muted-foreground">{moedaCurta(Number(valorCol.valor(x)))}</span></div>
        <div className="mt-1 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-emerald-500" style={{ width: `${(Number(valorCol.valor(x)) / max) * 100}%` }} /></div>
      </li>)}
      <li className="text-xs text-muted-foreground">Os 10 maiores por valor contratado.</li>
    </ol> : <>
      <div className="-mx-4 overflow-x-auto sm:mx-0">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
            {colunas.map((c) => <th key={c.id} className={cn('whitespace-nowrap px-2 py-2 font-semibold first:pl-4 last:pr-4 sm:px-3', c.numerica && 'text-right')} aria-sort={ordem.id === c.id ? (ordem.desc ? 'descending' : 'ascending') : 'none'}>
              <button type="button" onClick={() => { setPagina(0); setOrdem((o) => ({ id: c.id, desc: o.id === c.id ? !o.desc : !!c.numerica })) }} className={cn('inline-flex items-center gap-1 uppercase', ordem.id === c.id && 'text-foreground')}>
                {c.rotulo}{ordem.id === c.id && (ordem.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
              </button>
            </th>)}
          </tr></thead>
          <tbody>{visiveis.map((x) => <tr key={chave(x)} className="border-b last:border-0">
            {colunas.map((c) => <td key={c.id} className={cn('px-2 py-2.5 align-top first:pl-4 last:pr-4 sm:px-3', c.numerica && 'whitespace-nowrap text-right tabular-nums')}>{c.render ? c.render(x) : c.numerica && c.id === 'valor' ? formatarMoeda(Number(c.valor(x))) : c.numerica ? numero(Number(c.valor(x))) : c.valor(x)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      {paginas > 1 && <div className="mt-3 flex items-center justify-between gap-2 text-sm">
        <span className="text-xs text-muted-foreground">{pagina * POR + 1}–{Math.min(ordenadas.length, pagina * POR + POR)} de {numero(ordenadas.length)}</span>
        <div className="flex gap-1">
          <Button variante="contorno" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>Anterior</Button>
          <Button variante="contorno" disabled={pagina >= paginas - 1} onClick={() => setPagina((p) => p + 1)}>Próxima</Button>
        </div>
      </div>}
    </>}
  </>
}

function PainelAngulo({ angulo, a, nomes, aoFechar, aoFiltrarUf, aoSoCodigo }: { angulo: Angulo; a: AnaliseMercado; nomes: Record<string, ItemCatalogo>; aoFechar: () => void; aoFiltrarUf: (u: string) => void; aoSoCodigo: (c: string) => void }) {
  const itens: Coluna<Soma> = { id: 'itens', rotulo: 'Vitórias', valor: (x) => x.itens, numerica: true }
  const valor: Coluna<Soma> = { id: 'valor', rotulo: 'Valor', valor: (x) => x.valor, numerica: true }
  const limite = (n: number, total: number) => total > n ? <p className="mt-3 text-xs text-muted-foreground">Mostrando os {numero(n)} maiores de {numero(total)}.</p> : null
  const titulos: Record<Angulo, string> = { itens: 'Itens homologados', catalogo: 'Itens do catálogo', estados: 'Compras por estado', orgaos: 'Principais órgãos compradores', empresas: 'Empresas que mais vencem', marcas: 'Principais marcas' }
  return <Modal aberto largo titulo={titulos[angulo]} aoFechar={aoFechar}>
    {angulo === 'itens' ? <ListaItens a={a} />
      : angulo === 'catalogo' ? <Tabela<AnaliseMercado['catalogo'][number]> linhas={a.catalogo} chave={(x) => x.codigo} rotuloGrafico={(x) => nomes[x.codigo]?.nome ?? x.codigo} colunas={[
        { id: 'nome', rotulo: 'Item do catálogo', valor: (x) => nomes[x.codigo]?.nome ?? x.codigo, render: (x) => <button type="button" onClick={() => aoSoCodigo(x.codigo)} className="text-left font-medium text-sky-700 hover:underline dark:text-sky-300" title="Analisar só este item">{nomes[x.codigo]?.nome ?? x.codigo}<span className="block text-xs font-normal text-muted-foreground">{x.codigo[0] === 'M' ? 'Material' : 'Serviço'} · cód. {x.codigo.slice(1)}</span></button> },
        { ...itens, rotulo: 'Itens' }, valor,
      ]} />
      : angulo === 'estados' ? <Tabela<AnaliseMercado['porUf'][number]> linhas={a.porUf} chave={(x) => x.uf} rotuloGrafico={(x) => UF_NOME[x.uf]} colunas={[
        { id: 'uf', rotulo: 'Estado', valor: (x) => x.uf, render: (x) => <button type="button" onClick={() => aoFiltrarUf(x.uf)} className="text-left font-medium text-sky-700 hover:underline dark:text-sky-300" title="Analisar só este estado">{x.uf} <span className="text-xs font-normal text-muted-foreground">{UF_NOME[x.uf]}</span></button> },
        { ...itens, rotulo: 'Itens' }, valor,
      ]} />
      : angulo === 'orgaos' ? <><Tabela<AnaliseMercado['orgaos'][number]> linhas={a.orgaos} chave={(x) => `${x.uasg}|${x.nome}`} rotuloGrafico={(x) => x.nome} colunas={[
        { id: 'nome', rotulo: 'Órgão', valor: (x) => x.nome, render: (x) => <span className="block min-w-[8rem] break-words"><span className="font-medium">{x.nome}</span>{(x.unidade || x.uf) && <span className="block text-xs text-muted-foreground">{[x.unidade !== x.nome && x.unidade, x.uasg && `UASG ${x.uasg}`, x.uf].filter(Boolean).join(' · ')}</span>}</span> },
        { ...itens, rotulo: 'Itens' }, valor,
      ]} />{limite(a.orgaos.length, a.totalOrgaos)}</>
      : angulo === 'empresas' ? <><Tabela<AnaliseMercado['empresas'][number]> linhas={a.empresas} chave={(x) => x.cnpj} rotuloGrafico={(x) => x.nome ?? formatarCnpj(x.cnpj)} colunas={[
        { id: 'nome', rotulo: 'Razão social', valor: (x) => x.nome ?? x.cnpj, render: (x) => <Link to={`/app/analise-empresas/${x.cnpj}`} className="block min-w-[8rem] break-words text-sky-700 hover:underline dark:text-sky-300"><span className="font-medium">{x.nome ?? 'Empresa'}</span><span className="block text-xs text-muted-foreground">{x.cnpj.length === 14 ? formatarCnpj(x.cnpj) : x.cnpj}</span></Link> },
        itens, valor,
      ]} />{limite(a.empresas.length, a.totalEmpresas)}<p className="mt-2 text-xs text-muted-foreground">Toque na empresa para abrir a análise completa dela.</p></>
      : !a.marcas.length ? <Vazio titulo="Marcas não identificadas" texto="A fonte não informou marcas utilizáveis nesta consulta. Isso não significa que os itens não tenham marca." /> : <><p className="mb-3 text-xs text-muted-foreground">Só entram marcas informadas nas compras consultadas. {a.itensComMarca !== undefined && `${numero(a.itensComMarca)} de ${numero(a.itens)} resultados com marca identificada.`}</p><Tabela<AnaliseMercado['marcas'][number]> linhas={a.marcas} chave={(x) => x.marca} rotuloGrafico={(x) => x.marca} colunas={[
        { id: 'marca', rotulo: 'Marca', valor: (x) => x.marca, render: (x) => <a href={linkPesquisaMarca(x.marca)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300">{x.marca}<ExternalLink className="h-3 w-3" /></a> },
        itens, valor,
      ]} />{limite(a.marcas.length, a.totalMarcas)}</>}
  </Modal>
}

function ListaItens({ a }: { a: AnaliseMercado }) {
  const [filtro, setFiltro] = useState(''), [qtd, setQtd] = useState(20)
  const f = normalizar(filtro.trim())
  const lista = a.recentes.filter((c) => !f || normalizar(`${c.descricao} ${c.marca ?? ''} ${c.fornecedor ?? ''} ${c.orgao ?? ''}`).includes(f))
  return <>
    <div className="relative mb-3"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
      <Input className="pl-9" placeholder="Filtrar por descrição, marca, fornecedor ou órgão" value={filtro} onChange={(e) => { setFiltro(e.target.value); setQtd(20) }} />
      {filtro && <button type="button" aria-label="Limpar" onClick={() => setFiltro('')} className="absolute right-2 top-2 rounded p-1 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>}</div>
    <p className="mb-3 text-xs text-muted-foreground">{numero(lista.length)} {lista.length === 1 ? 'item' : 'itens'}{a.recentes.length < a.itens ? ` entre os ${numero(a.recentes.length)} mais recentes de ${numero(a.itens)}` : ''}.</p>
    <div className="space-y-3">{lista.slice(0, qtd).map((c, i) => <CartaoCompraPreco key={`${c.idCompra}-${c.numeroItem}-${i}`} compra={c} />)}</div>
    {qtd < lista.length && <Button className="mt-3 w-full" variante="contorno" onClick={() => setQtd((n) => n + 20)}>Mostrar mais</Button>}
  </>
}
