import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarRange, ChevronDown, ExternalLink, Search } from 'lucide-react'
import { Badge, Button, Card, Carregando, Input, Select, Vazio } from '@/components/ui'
import { formatarCnpj, formatarMoeda } from '@/lib/format'
import { ESFERAS_PCA, UFS_PCA, pesquisarPca, pesquisarPcaProduto, codigoPcaProdutoExato, sugerirCategoriasPca, CATEGORIAS_PCA_PILOTO, type FiltrosPca, type FiltrosPcaProduto, type ItemPca, type SugestaoOrgaoPca, sugerirOrgaosPca } from '@/lib/contratacoesFuturas'
import { useOrg } from '@/providers/OrgProvider'
import ResumoPcaOrgao from './ResumoPcaOrgao'
import PaginacaoOrgaosPca from './PaginacaoOrgaosPca'
import { ESTADOS_MAPA, MAPA_ALTURA, MAPA_LARGURA } from '@/lib/mapaBrasil'

const num = (x: number) => x.toLocaleString('pt-BR')
const data = (iso: string) => iso.split('-').reverse().join('/')
const mes = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', month: 'short', year: 'numeric' }).format(new Date(`${iso}-01T00:00:00Z`))
const rotulos = { consultado: 'Páginas consultadas', parcial: 'Consulta parcial', indisponivel: 'Fonte indisponível', sem_plano_retornado: 'Nenhum plano retornado' } as const
const nomeEsfera = (id: string | null) => ESFERAS_PCA[id as keyof typeof ESFERAS_PCA] ?? ESFERAS_PCA.NI
const PILOTO_PRODUTO = import.meta.env.VITE_PCA_BUSCA_PRODUTO_PILOTO !== '0'
const PILOTO_CATEGORIAS=import.meta.env.VITE_PCA_BUSCA_CATEGORIAS_PILOTO !== '0'
const AJUDA_PNCP = 'https://pncp.gov.br/app/pca'

function Barras({ titulo, valores, ausencia }: { titulo: string; valores: { id: string; nome: string; itens: number }[]; ausencia: string }) {
  const maior = Math.max(1, ...valores.map(v => v.itens))
  return <Card className="min-w-0 p-4">
    <h3 className="font-semibold">{titulo}</h3>
    {valores.length ? <dl className="mt-3 space-y-3">{valores.map(v => <div key={v.id}>
      <div className="flex items-start justify-between gap-2 text-sm"><dt className="min-w-0 break-words">{v.nome}</dt><dd className="shrink-0 font-semibold tabular-nums">{num(v.itens)}</dd></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-sky-500" style={{ width: `${(v.itens / maior) * 100}%` }} /></div>
    </div>)}</dl> : <p className="mt-2 text-sm text-muted-foreground">{ausencia}</p>}
  </Card>
}

function ListaItensPca({ itens, compacto = false }: { itens: ItemPca[]; compacto?: boolean }) {
  return <ul className="mt-2 divide-y">{itens.map(i => <li key={i.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0 space-y-1">
                <p className="break-words font-medium">{i.descricao}</p>
                {i.descricaoDoGrupo && <p className="text-xs text-muted-foreground">Nome do grupo ou classificação oficial. O plano não informa a descrição individual.</p>}
                <p className="break-words text-sm text-muted-foreground">{compacto ? [i.unidade,i.categoria,i.uf].filter(Boolean).join(' · ') : [i.orgao,i.unidade,i.categoria,i.uf].filter(Boolean).join(' · ')}</p>
                {!compacto && <a className="inline-flex items-center gap-1 text-sm text-primary underline underline-offset-2" href={i.url} target="_blank" rel="noreferrer">PCA {i.ano} · item {i.numero} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
              </div>
              <div className="space-y-1 text-sm sm:text-right">
                <p>{i.dataDesejada ? `Data desejada: ${data(i.dataDesejada)}` : 'Data desejada não informada'}</p>
                <p className="text-muted-foreground">{i.valorEstimado != null ? `Estimado no plano: ${formatarMoeda(i.valorEstimado)}` : 'Valor não informado'}</p>
              </div>
            </li>)}</ul>
}

function ItensOrgaoPca({ itens, limitado }: { itens: ItemPca[]; limitado: boolean }) {
  const [visiveis, setVisiveis] = useState(12)
  return <>
    <ListaItensPca itens={itens.slice(0, visiveis)} compacto />
    {itens.length > visiveis && <Button type="button" variante="contorno" tamanho="sm" onClick={() => setVisiveis(n => n + 12)}>Ver mais itens</Button>}
    {limitado && <p className="text-xs text-muted-foreground">Lista limitada a {itens.length} itens. Os gráficos incluem todo o recorte verificado.</p>}
  </>
}

export default function ContratacoesFuturas() {
  const { org } = useOrg()
  const hoje = new Date()
  const bsb = hoje.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
  const [ano, mesHoje] = bsb.split('-').map(Number)
  const [form, setForm] = useState<FiltrosPca>({ cnpjs: '', ano: String(mesHoje >= 11 ? ano + 1 : ano), termo: '', esfera: '' })
  const [modo, setModo] = useState<'produto' | 'orgao'>(PILOTO_PRODUTO ? 'produto' : 'orgao')
  const [filtroOrgao, setFiltroOrgao] = useState<FiltrosPca | null>(null)
  const [filtroProduto, setFiltroProduto] = useState<FiltrosPcaProduto | null>(() => PILOTO_PRODUTO ? { ano:form.ano, termo:'', uf:'', esfera:'', nomeOrgao:'', pagina:'1', categoria:'' } : null)
  const [nomeOrgao, setNomeOrgao] = useState('')
  const [nomeDebounce, setNomeDebounce] = useState('')
  const [selecionado, setSelecionado] = useState<SugestaoOrgaoPca | null>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => setNomeDebounce(nomeOrgao.trim()), 550)
    return () => window.clearTimeout(timer)
  }, [nomeOrgao])
  const nomeAtual = nomeOrgao.trim()
  const buscarNome = modo === 'produto' && !selecionado && nomeDebounce === nomeAtual &&
    nomeAtual.length >= 3 && /\p{L}/u.test(nomeAtual) &&
    !/^(?:prefeitura(?: municipal)?|munic[ií]pio|secretaria|governo|estado)(?: (?:de|do|da))?$/i.test(nomeAtual)
  const qSugestoes = useQuery({
    queryKey:['contratacoes-futuras-orgaos', org?.id, nomeDebounce, form.esfera],
    enabled:!!org && buscarNome, staleTime:5 * 60_000, retry:false,
    queryFn:({signal}) => sugerirOrgaosPca(org!.id, nomeDebounce, form.esfera, signal),
  })

  const [categoria, setCategoria] = useState('')
  const [textoCategoria, setTextoCategoria] = useState('')
  const sugestoes = sugerirCategoriasPca(textoCategoria)
  const categoriaSelecionada = CATEGORIAS_PCA_PILOTO.find(c => c.id === categoria)
  const [formErro, setFormErro] = useState('')
  const qProduto = useQuery({
    queryKey: ['contratacoes-futuras-produto', org?.id, filtroProduto], enabled: !!org && !!filtroProduto && modo === 'produto', staleTime: 10 * 60_000, retry:false,
    queryFn: ({signal}) => pesquisarPcaProduto(org!.id, filtroProduto!, signal),
  })
  const q = useQuery({
    queryKey: ['contratacoes-futuras-pca', org?.id, filtroOrgao], enabled: !!org && !!filtroOrgao && modo === 'orgao', staleTime: 10 * 60_000, retry: false,
    queryFn: ({ signal }) => pesquisarPca(org!.id, filtroOrgao!, signal),
  })
  const r = modo === 'orgao' ? q.data : undefined
  const produto = modo === 'produto' ? qProduto.data : undefined
  const ativa = modo === 'produto' ? qProduto : q
  const atualizar = (k: keyof FiltrosPca, v: string) => { setFormErro(''); setForm(current => ({ ...current, [k]: v })) }
  function pesquisar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!org) return
    if (modo === 'orgao') {
      const novo = { ...form, cnpjs:form.cnpjs.trim(), uf:'', termo:form.termo.trim() }
      if (JSON.stringify(novo) === JSON.stringify(filtroOrgao)) void q.refetch()
      else setFiltroOrgao(novo)
      return
    }
    const exato = !categoria && PILOTO_CATEGORIAS ? codigoPcaProdutoExato(form.termo) : ''
    const novo = { ano:form.ano, uf:form.uf ?? '', esfera:form.esfera, termo:exato ? '' : form.termo.trim(), nomeOrgao:selecionado ? '' : nomeOrgao.trim(), pagina:'1', categoria:selecionado ? '' : categoria || exato, ...(selecionado ? { orgaoSelecionado:selecionado.cnpj, termo:form.termo.trim() } : {}) }
    setFormErro('')
    if (JSON.stringify(novo) === JSON.stringify(filtroProduto)) void qProduto.refetch()
    else setFiltroProduto(novo)
  }
  function filtrarExploracao(campo: 'uf' | 'esfera', valor: string) {
    const f = filtroProduto
    if (!f) return
    const proximo = f[campo] === valor ? '' : valor
    setForm(current => ({ ...current, ano:f.ano, uf:f.uf, esfera:f.esfera, [campo]:proximo, termo:'' }))
    setNomeOrgao(''); setSelecionado(null); setCategoria(''); setTextoCategoria(''); setFormErro('')
    setFiltroProduto({ ...f, [campo]:proximo, pagina:'1' })
  }
  const facetas = produto?.facetas
  const itensPorUf = new Map(produto?.panorama?.porUf.map(x=>[x.id,x.itens]))
  const maiorUf = Math.max(1,...itensPorUf.values())
  function abrirPagina(n: number) { setFiltroProduto(f => f && { ...f, pagina:String(n) }) }
  return <div className="space-y-4">
    <Card className="space-y-2 p-4">
      <h2 className="flex items-center gap-2 font-semibold"><CalendarRange className="h-5 w-5 text-sky-500" aria-hidden="true" /> Contratações futuras (PCA)</h2>
      <p className="text-sm text-muted-foreground">Encontre o que os órgãos públicos planejam contratar. Planos não são editais abertos.</p>
      {modo === 'produto' && <p className="text-sm text-muted-foreground">Busque um órgão pelo nome e selecione uma opção. A lista de órgãos não depende da publicação do plano.</p>}
      {modo === 'orgao' && <p className="text-sm text-muted-foreground">A consulta abrange os órgãos escolhidos, não todos os planos do Brasil. <a className="text-primary underline underline-offset-2" href={AJUDA_PNCP} target="_blank" rel="noreferrer">Localizar um órgão no PNCP <ExternalLink className="inline h-3.5 w-3.5" aria-hidden="true" /></a></p>}
    </Card>
    <Card className="p-4">
      {PILOTO_PRODUTO && <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Modo da consulta">
        <Button type="button" variante={modo === 'produto' ? 'primario' : 'contorno'} aria-pressed={modo === 'produto'} onClick={() => { setModo('produto'); setFormErro('') }}>Buscar planos</Button>
        <Button type="button" variante={modo === 'orgao' ? 'primario' : 'contorno'} aria-pressed={modo === 'orgao'} onClick={() => { setModo('orgao'); setFormErro('') }}>Consulta direta por CNPJ</Button>
      </div>}
      <form onSubmit={pesquisar} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {modo === 'orgao' && <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">CNPJ do órgão</span>
            <Input required value={form.cnpjs} maxLength={70} onChange={e => atualizar('cnpjs', e.target.value)} placeholder="Ex.: 42.498.733/0001-48" aria-describedby="pca-orgaos-ajuda" />
            <span id="pca-orgaos-ajuda" className="block text-xs text-muted-foreground">Até três CNPJs de órgãos, separados por ponto e vírgula.</span>
          </label>}
          <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">Produto ou serviço (opcional)</span>
            <Input value={form.termo} maxLength={120} onChange={e => atualizar('termo', e.target.value)} placeholder="Ex.: limpeza, papel A4, manutenção" />
          </label>
          {modo === 'produto' && <div className="min-w-0 space-y-1 text-sm">
            <label className="font-medium" htmlFor="pca-nome-orgao">Nome do órgão (opcional)</label>
            <Input id="pca-nome-orgao" value={nomeOrgao} maxLength={120} autoComplete="off" aria-describedby="pca-nome-ajuda"
              onChange={e => {setNomeOrgao(e.target.value); setSelecionado(null); setFormErro('')}} placeholder="Ex.: São Gonçalo ou Fiocruz" />
            <p id="pca-nome-ajuda" className="text-xs text-muted-foreground">{selecionado ? `Selecionado · ${nomeEsfera(selecionado.esfera)}` : 'Pesquise pelo nome. O filtro de estado se aplica ao plano da unidade compradora.'}</p>
            {buscarNome && qSugestoes.isFetching && <p role="status" className="text-xs">Procurando órgãos…</p>}
            {buscarNome && (qSugestoes.isError || qSugestoes.data?.estado === 'indisponivel') && <p role="status" className="text-xs text-muted-foreground">Não foi possível carregar as sugestões agora.</p>}
            {buscarNome && qSugestoes.data?.estado === 'consultado' && <>
              {qSugestoes.data.orgaos.length > 0 ? <ul aria-label="Órgãos sugeridos" className="max-h-60 space-y-1 overflow-auto">
                {qSugestoes.data.orgaos.map(o => <li key={o.cnpj}><button type="button" className="w-full rounded-md border px-3 py-2 text-left hover:bg-muted"
                  onClick={() => {setNomeOrgao(o.nome);setSelecionado(o);setCategoria('');setTextoCategoria('');setFormErro('')}}>
                  <span className="block break-words font-medium">{o.nome}</span>
                  <span className="block text-xs text-muted-foreground">{nomeEsfera(o.esfera)} · {o.matriz ? 'Matriz · ' : ''}{formatarCnpj(o.cnpj)}</span>
                </button></li>)}
              </ul> : <p role="status" className="text-xs text-muted-foreground">Nenhum órgão localizado neste recorte. Tente outro nome ou esfera.</p>}
              {qSugestoes.data.parcial && <p className="text-xs text-muted-foreground">Lista parcial. Use um nome mais específico para refinar.</p>}
            </>}
          </div>}
          {modo === 'produto' && !selecionado && PILOTO_CATEGORIAS && <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor="pca-categoria">Buscar categoria do Compras.gov.br (opcional)</label>
            <Input id="pca-categoria" value={textoCategoria} maxLength={100} placeholder="Ex.: artigos para escritório, saúde humana"
              onChange={e => {setTextoCategoria(e.target.value);setCategoria('');setFormErro('')}} />
            {!categoria && !!sugestoes.length && <ul aria-label="Categorias reconhecidas" className="space-y-1">
              {sugestoes.map(c => <li key={c.id}><button type="button" className="w-full rounded-md border px-2 py-1 text-left hover:bg-muted"
                onClick={() => {setCategoria(c.id);setTextoCategoria(c.nome)}}>{c.nome} · {c.tipo} {c.codigo}</button></li>)}
            </ul>}
            {categoriaSelecionada && <p className="text-xs text-muted-foreground">Categoria selecionada: {categoriaSelecionada.codigo}. Busca limitada ao Compras.gov.br.</p>}
          </div>}
          <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">Ano do plano</span>
            <Select value={form.ano} onChange={e => atualizar('ano', e.target.value)}>
              {Array.from({length:Math.max(1,ano + 3 - 2020)}, (_, i) => ano + 2 - i).map(n => <option key={n} value={n}>{n}{n < ano ? ' · histórico' : ''}</option>)}
            </Select>
          </label>
          {modo === 'produto' && <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">Estado da unidade compradora</span>
            <Select value={form.uf ?? ''} onChange={e => atualizar('uf', e.target.value)}>
              <option value="">Todos os estados</option>
              {Object.entries(UFS_PCA).map(([uf, nome]) => <option key={uf} value={uf}>{nome} ({uf})</option>)}
            </Select>
          </label>}
          <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">Esfera publicada</span>
            <Select value={form.esfera} onChange={e => { if (selecionado && e.target.value && selecionado.esfera !== e.target.value) setSelecionado(null); atualizar('esfera', e.target.value) }}>
              <option value="">Todas</option>
              {Object.entries(ESFERAS_PCA).filter(([k]) => k !== 'NI').map(([k, nome]) => <option key={k} value={k}>{nome}</option>)}
            </Select>
          </label>
        </div>
        {formErro && <p role="alert" className="text-sm text-destructive">{formErro}</p>}
        <Button type="submit" className="w-full sm:w-auto" carregando={ativa.isFetching} disabled={!org}><Search className="h-4 w-4" aria-hidden="true" /> Consultar planos</Button>
      </form>
    </Card>
    {ativa.isFetching && <Carregando />}
    {ativa.isError && <Card className="border-destructive/40 p-4 text-sm" role="alert">{ativa.error.message}</Card>}
    {produto?.panorama && produto.panorama.itens > 0 && <Card className="space-y-4 p-4" aria-label="Panorama do PCA">
      <div>
        <h3 className="font-semibold">Panorama do PCA {produto.ano}</h3>
        <p className="text-sm text-muted-foreground">{num(produto.panorama.orgaos)} órgãos · {num(produto.panorama.itens)} itens no recorte · cobertura parcial</p>
        {produto.ano <= ano && <p className="text-sm text-muted-foreground">Inclui datas desejadas que já passaram. Planos não comprovam contratação.</p>}
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]">
        <div className="min-w-0 space-y-2">
          <h4 className="text-sm font-semibold">Itens por estado da unidade</h4>
          <svg viewBox={`0 0 ${MAPA_LARGURA} ${MAPA_ALTURA}`} className="mx-auto w-full max-w-sm" role="img" aria-label="Mapa de itens planejados no recorte por estado">
            {ESTADOS_MAPA.map(({uf,d}) => {
              const total=itensPorUf.get(uf)
              return <path key={uf} d={d} fill={total ? `hsl(155 62% ${68 - 38*Math.sqrt(total/maiorUf)}%)` : 'hsl(var(--muted))'} stroke="hsl(var(--background))" strokeWidth="1">
                <title>{uf}: {total ? num(total)+' itens' : 'sem registro no recorte'}</title>
              </path>
            })}
          </svg>
          {produto.panorama.semUf>0 && <p className="text-xs text-muted-foreground">{num(produto.panorama.semUf)} itens sem UF informada não entram no mapa.</p>}
          <p className="text-xs text-muted-foreground">Estados sem registro no recorte não foram contados como zero.</p>
        </div>
        <ResumoPcaOrgao nome={`PCA ${produto.ano}`} resumo={produto.panorama} encontrados={produto.panorama.itens} />
      </div>
    </Card>}
    {facetas && <Card className="space-y-3 p-4" aria-label="Explorar planos disponíveis">
      <div>
        <h3 className="font-semibold">Explorar planos disponíveis</h3>
        <p className="text-sm text-muted-foreground">Use os filtros mesmo sem digitar. As opções abaixo mostram onde já há planos verificados para {produto?.ano}; não representam todos os órgãos do Brasil.</p>
      </div>
      {([['esfera', 'Esferas com planos verificados', facetas.esferas], ['uf','Estados com planos verificados',facetas.ufs]] as const).map(([campo, titulo, valores]) => valores.length > 0 &&
        <div key={campo} className="space-y-1">
          <h4 className="text-sm font-medium">{titulo}</h4>
          <div className="flex flex-wrap gap-2" role="group" aria-label={titulo}>
            {valores.map(v => {
              const rotulo = campo === 'esfera' ? nomeEsfera(v.id) : UFS_PCA[v.id as keyof typeof UFS_PCA] ?? v.id
              return <Button key={v.id} type="button" tamanho="sm" variante="contorno" aria-pressed={filtroProduto?.[campo] === v.id}
                onClick={() => filtrarExploracao(campo, v.id)}>{rotulo} · {v.orgaos}</Button>
            })}
          </div>
        </div>
      )}
      {(filtroProduto?.uf || filtroProduto?.esfera) && <Button type="button" tamanho="sm" variante="contorno" onClick={() => {
        setForm(current => ({...current, ano:filtroProduto.ano, uf:'', esfera:'',termo:''}))
        setNomeOrgao('');setSelecionado(null);setCategoria('');setTextoCategoria('');setFormErro('')
        setFiltroProduto({...filtroProduto,uf:'',esfera:'',pagina:'1'})
      }}>Limpar recorte</Button>}
    </Card>}
    {produto?.estado === 'indisponivel' && <Vazio titulo="Sem cobertura verificada" texto={produto.fonteEscopo ? 'Ainda não há dados verificados para esta categoria e este filtro. Não significa que não existam planos.' : 'Não conseguimos confirmar planos para este filtro. Tente outro estado, esfera, ano ou nome de órgão.'} />}
    {produto?.estado === 'parcial' && <section className="space-y-3" aria-label="Órgãos encontrados">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h3 className="font-semibold">Órgãos · PCA {produto.ano}</h3>
          <p className="text-sm text-muted-foreground">{produto.codigoItemExato ? `Papel A4 · CATMAT ${produto.codigoItemExato}. Somente itens confirmados nos planos.` : produto.fonteEscopo ? 'Itens do Compras.gov.br confirmados nos planos publicados. Não cobre todos os portais.' : 'Intenções de compra, não editais abertos.'}</p>
        </div>
        <Badge cor="amarelo">Cobertura parcial</Badge>
      </div>
      {!produto.orgaos.length ? <Vazio titulo="Nenhum órgão localizado no recorte" texto="A coleta não cobre todos os planos. Tente outro termo ou estado." /> :
        produto.orgaos.map(grupo => <Card key={grupo.cnpj} className="overflow-hidden bg-card">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
              <div className="min-w-0 space-y-1">
                <h4 className="break-words font-semibold">{grupo.nome}</h4>
                <p className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  {!!grupo.ufs.length && <span>{grupo.ufs.join(' · ')}</span>}
                  {!!grupo.esferas.length && <span>{grupo.esferas.map(nomeEsfera).join(' · ')}</span>}
                  {grupo.encontrados > 0 && <span>{num(grupo.encontrados)} {grupo.encontrados === 1 ? 'item no recorte' : 'itens no recorte'}</span>}
                </p>
              </div>
              <ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t px-4 pb-4 pt-3">
              <p className="text-xs text-muted-foreground">CNPJ {formatarCnpj(grupo.cnpj)}{produto.dataColeta && ` · Última atualização do recorte em ${data(produto.dataColeta)}`}</p>
              {grupo.resumo && grupo.encontrados > 0 && <ResumoPcaOrgao nome={grupo.nome} resumo={grupo.resumo} encontrados={grupo.encontrados} />}
              {grupo.itens.length ? <ItensOrgaoPca key={JSON.stringify(filtroProduto)} itens={grupo.itens} limitado={grupo.itensLimitados} /> :
                <p className="text-sm text-muted-foreground">{grupo.estadoOrgao === 'sem_plano_retornado' ? 'Órgão encontrado. Nenhum plano retornado para o ano selecionado.' :
                  grupo.estadoOrgao === 'indisponivel' ? 'Órgão encontrado. Não foi possível confirmar itens para o ano e os filtros selecionados.' :
                  'Não há itens futuros verificados para os filtros selecionados.'}</p>}
              {grupo.estadoOrgao === 'parcial' && <p className="text-xs text-muted-foreground">Consulta parcial: nem todos os itens ou planos foram verificados.</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {grupo.referencias.map((url, i) => <a key={url} className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-primary" href={url} target="_blank" rel="noreferrer">Ver plano oficial{grupo.referencias.length > 1 ? ` ${i+1}` : ''} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>)}
              </div>
            </div>
          </details>
        </Card>)}
      {produto.totalPaginas != null && <PaginacaoOrgaosPca pagina={produto.pagina} totalPaginas={produto.totalPaginas} aoMudar={abrirPagina} carregando={qProduto.isFetching} />}
    </section>}
    {r && <div className="space-y-4" aria-label="Resultados de contratações planejadas">
      <Card className="space-y-2 p-4">
        <h3 className="font-semibold">Cobertura da consulta no PNCP · PCA {r.ano}</h3>
        <p className="text-sm text-muted-foreground">Até 3 planos de unidade por órgão e 200 itens por plano. Nos exercícios futuros, itens com data anterior a {data(r.desde)} ficam fora dos resultados. A amostra não representa todo o órgão quando a consulta é parcial.</p>
        <ul className="divide-y">{r.cobertura.map(c => <li className="space-y-1 py-2" key={c.cnpj}>
          <p className="flex flex-wrap gap-1.5">
            <a className="min-w-0 break-words font-medium text-primary underline underline-offset-2" href={c.url} target="_blank" rel="noreferrer">{c.nome ?? formatarCnpj(c.cnpj)} <ExternalLink className="inline h-3.5 w-3.5" aria-hidden="true" /></a>
            <Badge cor={c.estado === 'consultado' ? 'verde' : 'amarelo'}>{rotulos[c.estado]}</Badge>
          </p>
          <p className="text-xs text-muted-foreground">{c.esfera && <>{nomeEsfera(c.esfera)} · </>}{c.itensLidos != null && c.planosConsultados != null
            ? `${num(c.itensLidos)} itens lidos em ${num(c.planosConsultados)} plano(s) de unidade`
            : c.estado === 'indisponivel' ? 'Não foi possível verificar a cobertura desse órgão agora.' : 'O PNCP não devolveu um plano para este CNPJ e ano nesta consulta.'}</p>
        </li>)}</ul>
      </Card>
      {r.totalNoRecorte == null ? <Vazio titulo="Não foi possível verificar itens planejados" texto="Nenhum órgão devolveu itens verificáveis. Consulte a cobertura por órgão acima." /> : r.totalNoRecorte === 0
        ? <Vazio titulo="Nenhum item encontrado no recorte consultado" texto="Isso não significa que o órgão não tenha previsto compras. Confira os planos no PNCP ou ajuste a busca." /> : <>
          <p role="status" className="text-sm"><strong>{num(r.totalNoRecorte)} itens no recorte consultado.</strong>{!!r.itensSemData && ` ${num(r.itensSemData)} sem data desejada; estão na lista, mas não entram no gráfico por mês.`}</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <Barras titulo="Itens por mês desejado" valores={r.porMes.map(x => ({ ...x, nome: mes(x.id) }))} ausencia="Os itens encontrados não têm data publicada." />
            <Barras titulo="Itens por esfera publicada" valores={r.porEsfera.map(x => ({ ...x, nome: nomeEsfera(x.id) }))} ausencia="Nenhuma esfera publicada no recorte." />
            <Barras titulo="Itens por órgão consultado" valores={r.porOrgao} ausencia="Nenhum item atribuído a órgão." />
          </div>
          <Card className="p-4">
            <h3 className="font-semibold">Itens do plano</h3>
            {r.itensLimitados && <p className="mt-1 text-sm text-muted-foreground">A lista mostra os {r.itens.length} primeiros itens do recorte.</p>}
            <ListaItensPca itens={r.itens} />
          </Card>
        </>}
    </div>}
  </div>
}
