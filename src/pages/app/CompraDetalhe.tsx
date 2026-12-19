import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, ExternalLink, FileText, Tag } from 'lucide-react'
import { Badge, Button, Card, Carregando, Vazio } from '@/components/ui'
import { fetchComSessao } from '@/lib/supabase'
import { abrirCompra, linkCompraComprasGov, type CompraFederal, type ItemCompraFederal } from '@/lib/compraFederal'
import { rotaEditalHistorico } from '@/lib/apresentacaoHistoricoPreco'
import AcoesIAEdital from '@/components/AcoesIAEdital'
import { contratacaoSemDisputa, linkPncpPorControle } from '@/lib/pncp'
import ArquivosEdital, { BotaoArquivos } from '@/components/ArquivosEdital'
import { useModulos, useRecursos } from '@/hooks/useModulos'
import { useAcessoFichaEmpresa } from '@/hooks/useAcessoFichaEmpresa'
import { partesControle } from '@/lib/importarOportunidade'
import ResultadosContratacaoDireta from './ResultadosContratacaoDireta'
import EmpresasDisputa from '@/components/EmpresasDisputa'
import type { ColocacaoItem } from '@/lib/resultadosEdital'
import { linkPesquisaMarca } from '@/lib/precos'
import { formatarData, formatarMoeda } from '@/lib/format'
import { atasDaCompra, atasEnviadas, juntarAtas, type AtasCompra } from '@/lib/atas'
import { concorrentesDoItem } from '@/lib/concorrentesItem'
import { ConcorrentesGrupo, LinhaConcorrente, PainelConcorrentes } from '@/components/ConcorrentesItem'
import { cn } from '@/lib/utils'
import { PedidoConcorrentesApp } from '@/components/PedidoConcorrentesApp'
import { classificarContratacao } from '@/lib/cicloContratacao'

type ConsultaCompra = CompraFederal & { consulta?: { contratacao: boolean; itens: boolean; resultados: boolean } }
type MarcasCompra = { marcas: Record<number, { marca: string | null }>; parcial: boolean }

async function consultarMarcas(id: string, signal: AbortSignal): Promise<MarcasCompra> {
  const r = await fetchComSessao(`/api/compra?so=marcas&idCompra=${encodeURIComponent(id)}`, { signal })
  if (!r.ok) throw new Error('As marcas não puderam ser consultadas.')
  const corpo = await r.json()
  if (!corpo?.marcas || typeof corpo.marcas !== 'object') throw new Error('As marcas não puderam ser consultadas.')
  return corpo
}

function Item({ item, todos, atas, atasCarregando, selecionado, tentarNovamente, mostrarConcorrentes, coberturaResultados, marcasPendentes, podeAbrirFicha }: { item: ItemCompraFederal; todos: ItemCompraFederal[]; atas?: AtasCompra; atasCarregando: boolean; selecionado: boolean; tentarNovamente?: () => void; mostrarConcorrentes: boolean; coberturaResultados: boolean; marcasPendentes: boolean; podeAbrirFicha: boolean }) {
  const [escolha, setEscolha] = useState<boolean | null>(null)
  const cartao = useRef<HTMLElement>(null)
  useEffect(() => {
    if (selecionado) cartao.current?.scrollIntoView({ block: 'start' })
  }, [selecionado])
  const vencedor = mostrarConcorrentes ? item.resultados.find(r => Number(r.ordem) === 1) ?? (item.resultados.length === 1 && item.resultados[0].ordem == null ? item.resultados[0] : null) : null
  const { lista, semItem } = mostrarConcorrentes ? concorrentesDoItem(item, todos, atas, 'item') : { lista: [], semItem: [] }
  // Itens começam recolhidos (só o resumo); abre sozinho apenas o item pedido no link ou o único item da compra.
  const aberto = escolha ?? (selecionado || todos.length === 1)
  // Sem marca nos dados abertos, vale a marca da proposta vencedora trazida do Compras.gov.br.
  const marcaVencedora = item.marca ?? lista.find((c) => c.situacao === 'vencedora' && c.marca)?.marca ?? null
  return (
    <article ref={cartao} className={cn('lf-cartao scroll-mt-28 overflow-hidden rounded-2xl border bg-card', aberto && 'border-primary/40')}>
      <button type="button" onClick={() => setEscolha(!aberto)} aria-expanded={aberto} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-muted/40">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-sm font-semibold">{item.numero}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{item.resumo || item.descricao || 'Item sem descrição'}</span>
          <span className="block text-xs text-muted-foreground">
            {vencedor ? <>Vencedor: {vencedor.fornecedor} · {vencedor.valorUnitario != null ? formatarMoeda(vencedor.valorUnitario) : '—'}</> : lista.length > 0 ? `${lista.length} ${lista.length === 1 ? 'concorrente encontrado' : 'concorrentes encontrados'}` : item.situacao ?? (mostrarConcorrentes ? (coberturaResultados ? 'Sem resultado divulgado' : 'Resultado indisponível nesta consulta') : 'Ver descrição do item')}
            {marcaVencedora && <> · Marca: {marcaVencedora}</>}
          </span>
        </span>
        <ChevronDown className={cn('h-5 w-5 shrink-0 text-muted-foreground transition-transform', aberto && 'rotate-180')} />
      </button>
      {aberto && (
        <div className="border-t px-4 pb-4 pt-3 text-sm">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Tipo</dt><dd className="mt-1 font-semibold">{item.tipo ?? '—'}</dd></div>
            <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Quantidade</dt><dd className="mt-1 font-semibold">{item.quantidade?.toLocaleString('pt-BR') ?? '—'} {item.unidade ?? ''}</dd></div>
            <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Estimado (unit.)</dt><dd className="mt-1 font-semibold">{item.sigiloso ? 'Sigiloso' : item.valorEstimado != null ? formatarMoeda(item.valorEstimado) : '—'}</dd></div>
            {vencedor && (vencedor.valorUnitario != null || vencedor.valorTotal != null) && <>
              <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Homologado (unit.)</dt><dd className="mt-1 font-semibold text-emerald-700 dark:text-emerald-300">{vencedor.valorUnitario == null ? '—' : formatarMoeda(vencedor.valorUnitario)}</dd></div>
              <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Total homologado</dt><dd className="mt-1 font-semibold text-emerald-700 dark:text-emerald-300">{vencedor.valorTotal == null ? '—' : formatarMoeda(vencedor.valorTotal)}</dd></div>
            </>}
            {mostrarConcorrentes && <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Marca vencedora</dt><dd className="mt-1 font-semibold">{marcaVencedora ?? (marcasPendentes ? 'Consulta incompleta' : 'Não informada')}</dd>
              {marcaVencedora && <a href={linkPesquisaMarca(marcaVencedora, item.resumo ?? item.descricao)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold hover:bg-muted">Pesquisar no Google</a>}</div>}
          </dl>
          <p className="mt-3 whitespace-pre-wrap break-words text-muted-foreground">{item.descricao}</p>
          <div className="mt-2 flex flex-wrap gap-2">{[item.criterio, item.beneficio, item.situacao].filter(Boolean).map((t) => <Badge key={t}>{t}</Badge>)}</div>
          {mostrarConcorrentes && item.grupo != null && item.grupo > 0 && <p className="mt-3 rounded-lg border p-2.5 text-xs text-muted-foreground">
            Este item faz parte do <a className="font-semibold text-primary underline" href={`#grupo-licitantes-${item.grupo}`}>Grupo {item.grupo}</a>. Consulte as propostas do grupo separadamente: elas não viram posições individuais para este item.
          </p>}
          {mostrarConcorrentes && <PainelConcorrentes tipo="item" numero={item.numero} lista={lista} carregando={atasCarregando} tentarNovamente={tentarNovamente} />}
          {semItem.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold">Outras {semItem.length} empresas citadas na ata desta compra (a ata não diz o item)</summary>
              <ol className="mt-2 space-y-2">{semItem.map((c) => <LinhaConcorrente key={c.chave} c={c} podeAbrirFicha={podeAbrirFicha} />)}</ol>
            </details>
          )}
        </div>
      )}
    </article>
  )
}

export default function CompraDetalhe() {
  const { idCompra = '' } = useParams()
  const navigate = useNavigate()
  const { estado: estadoRecurso } = useRecursos()
  const podeAbrirFicha = useAcessoFichaEmpresa()
  const { estado: estadoModulo } = useModulos()
  const agentes = estadoModulo('/app/agentes') === 'liberado'
  const [params] = useSearchParams()
  const itemSelecionado = Number(params.get('item')) || null
  const itemSelecionadoPortal = Number(params.get('itemPortal')) || null
  const valido = /^\d{15,20}$/.test(idCompra)
  const q = useQuery({ queryKey: ['compra-federal', idCompra], enabled: valido, retry: 1, staleTime: 600_000, queryFn: ({ signal }) => abrirCompra(idCompra, signal) })
  const c: ConsultaCompra | undefined = q.data
  const direta = contratacaoSemDisputa(c?.modalidadeIdPncp, c?.modalidade, c?.modoDisputaIdPncp)
  const concorrentes = !direta && estadoRecurso('recurso-concorrentes-edital') === 'liberado'
  const marcas = useQuery({
    queryKey: ['compra-marcas', idCompra], enabled: concorrentes && valido && !!c?.itens.length && c?.consulta?.itens !== false,
    staleTime: 600_000, retry: false, queryFn: ({ signal }) => consultarMarcas(idCompra, signal),
  })
  const marcasPendentes = marcas.isFetching || marcas.isError || !!marcas.data?.parcial || c?.consulta?.itens === false
  const itensDaCompra = (c?.itens ?? []).map(i => {
    const marca = marcas.data?.marcas[i.numeroPortal ?? i.numero]?.marca
    return marca && !i.marca ? { ...i, marca } : i
  })
  const incompletas = c?.consulta ? (['contratacao', 'itens', 'resultados'] as const).filter(parte => c.consulta?.[parte] === false) : []
  const coberturaResultados = !incompletas.includes('resultados')
  // Mesma consulta do quadro "Empresas que disputaram" (cache compartilhado): desclassificadas e inabilitadas por item.
  const controleAta = q.data?.controle && /^\d{14}-1-\d+\/\d{4}$/.test(q.data.controle) ? q.data.controle : null
  const atas = useQuery({ queryKey: ['atas-compra', controleAta], enabled: concorrentes && !!controleAta, staleTime: 15 * 60_000, refetchOnWindowFocus: false, retry: 1, queryFn: ({ signal }) => atasDaCompra(controleAta!, signal) })
  const enviadas = useQuery({ queryKey: ['atas-enviadas', idCompra], enabled: valido && !!c && concorrentes, staleTime: 300_000, refetchOnWindowFocus: false, retry: 1, queryFn: ({ signal }) => atasEnviadas(idCompra, signal) })
  const atasJuntas = juntarAtas(atas.data, enviadas.data)
  // Mesma regra da página da oportunidade: o pedido de propostas ao app/extensão só existe depois do prazo de propostas.
  const ciclo = classificarContratacao({
    situacaoNome: c?.situacao, abertura: c?.abertura, encerramento: c?.encerramento,
    itens: c?.itens.map((i) => ({ situacao: i.situacao, temResultado: i.resultados.length > 0 })),
  })
  if (!valido) return <Vazio titulo="Compra não encontrada" texto="O código desta compra está incompleto." />
  const rota = rotaEditalHistorico(c?.controle)
  const fontePncp = linkPncpPorControle(c?.controle)
  const fonteContratacao = direta ? fontePncp : null
  const partesPncp = rota ? partesControle(c?.controle) : null
  const mostrarDocumentos = !!partesPncp && estadoRecurso('recurso-arquivos-edital') === 'liberado'
  const carregandoPropostas = (atas.isLoading && atas.fetchStatus !== 'idle') || enviadas.isLoading
  const tentarNovamente = atas.isError || enviadas.isError || !coberturaResultados ? () => {
    if (!coberturaResultados) void q.refetch()
    if (atas.isError) void atas.refetch()
    if (enviadas.isError) void enviadas.refetch()
  } : undefined
  const itemAlvo = itemSelecionadoPortal != null
    ? (c?.itens.find(i => i.numeroPortal === itemSelecionadoPortal)
      ?? c?.itens.find(i => i.numeroPortal == null && i.numero === itemSelecionadoPortal))?.numero
    : itemSelecionado
  const grupos = new Map<number, ItemCompraFederal[]>()
  for (const item of itensDaCompra) {
    if (item.grupo && item.grupo > 0) grupos.set(item.grupo, [...(grupos.get(item.grupo) ?? []), item])
  }
  return (
    <>
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/app/historico-precos'))} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Voltar
      </button>
      {q.isLoading ? <Carregando texto="Consultando a compra…" /> : q.isError && !c ? (
        <Card className="p-5 text-sm">{(q.error as Error).message} <button className="font-semibold text-primary underline" onClick={() => q.refetch()}>Tentar novamente</button></Card>
      ) : c && <>
        <Card className="mb-5 p-5 sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-500">{c.modalidade?.trim() || (c.modalidadeIdPncp === 9 ? 'Inexigibilidade' : c.modalidadeIdPncp === 8 ? 'Dispensa' : 'Modalidade não informada')}{c.numero ? ` Nº ${c.numero}` : ''}{c.ano ? `/${c.ano}` : ''}</p>
          <h1 className="mt-1 text-lg font-bold sm:text-2xl">{c.orgao ?? `Compra ${idCompra}`}</h1>
          <p className="text-sm text-muted-foreground">{c.unidade}{c.uf ? ` · ${c.uf}` : ''}</p>
          <p className="mt-3 whitespace-pre-wrap break-words">{c.objeto}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {c.valorEstimado && <Badge cor="azul">Estimado {formatarMoeda(c.valorEstimado)}</Badge>}
            {c.valorHomologado && <Badge cor="verde">Homologado {formatarMoeda(c.valorHomologado)}</Badge>}
            {c.srp && <Badge cor="amarelo">Registro de preço</Badge>}
            {c.situacao && <Badge>{c.situacao}</Badge>}
            {direta && <Badge>Contratação direta</Badge>}
            {!direta && c.abertura && <Badge>Abertura {formatarData(c.abertura)}</Badge>}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {direta ? <>
              <a href="#contratacao" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline"><FileText className="h-4 w-4" /> {mostrarDocumentos ? 'Ver documentos e resultado' : 'Ver resultado publicado'}</a>
              {fonteContratacao && estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a href={fonteContratacao} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline"><ExternalLink className="h-4 w-4" /> Ver contratação no PNCP</a>}
            </> : <>
              {concorrentes && <a href="#empresas-identificadas" className="inline-flex items-center px-2 text-sm font-semibold text-primary underline">Ver empresas identificadas</a>}
              {rota && <Link to={rota}><Button tamanho="sm"><FileText className="h-4 w-4" />Acessar a oportunidade</Button></Link>}
              {mostrarDocumentos && <BotaoArquivos />}
              {rota && c.controle && agentes && <AcoesIAEdital controle={c.controle} leitor={estadoRecurso('recurso-agente-leitor') === 'liberado'} fornecedores={estadoRecurso('recurso-fornecedores-ia') === 'liberado'} />}
              {fontePncp && estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a href={fontePncp} target="_blank" rel="noopener noreferrer" className="self-center text-sm font-semibold text-primary underline">Ver documentos no PNCP</a>}
              {estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a href={linkCompraComprasGov(idCompra)} target="_blank" rel="noopener noreferrer"><Button variante="contorno" tamanho="sm"><ExternalLink className="h-4 w-4" />{c.modalidade || c.modalidadeIdPncp ? 'Ver disputa no portal' : 'Ver registro no Compras.gov.br'}</Button></a>}
            </>}
          </div>
        </Card>
        {(incompletas.length > 0 || q.isError) && <Card className="mb-5 p-4 text-sm" role="status">
          Mostrando os dados disponíveis. {incompletas.length > 0
            ? `A fonte oficial não retornou por completo: ${incompletas.map(p => ({ contratacao: 'dados da compra', itens: 'itens', resultados: 'resultados' })[p]).join(', ')}.`
            : 'Não foi possível atualizar esta consulta.'} <button type="button" className="font-semibold text-primary underline" onClick={() => void q.refetch()}>Tentar novamente</button>
        </Card>}
        {direta ? <section id="contratacao" className="min-w-0 scroll-mt-20">
          {mostrarDocumentos && partesPncp && fonteContratacao && <ArquivosEdital cnpj={partesPncp.cnpj} ano={Number(partesPncp.ano)} seq={Number(partesPncp.seq)} linkFonte={fonteContratacao} />}
          <ResultadosContratacaoDireta tentarNovamente={!coberturaResultados ? () => void q.refetch() : undefined} resultados={c.itens.flatMap(i => i.resultados.map(r => ({
            item: i.numero, nome: r.fornecedor, cnpj: r.cnpj, valorTotal: r.valorTotal,
          })))} />
        </section> : <>
          {mostrarDocumentos && partesPncp && fontePncp && <div id="arquivos" className="mb-5 scroll-mt-20"><ArquivosEdital cnpj={partesPncp.cnpj} ano={Number(partesPncp.ano)} seq={Number(partesPncp.seq)} linkFonte={fontePncp} /></div>}
          {concorrentes && <EmpresasDisputa colocacoes={colocacoesDa(c)} atas={atasJuntas} carregandoAtas={carregandoPropostas} tentarNovamente={tentarNovamente} />}
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Tag className="h-5 w-5 text-sky-400" />{concorrentes ? 'Itens e concorrentes' : 'Itens da compra'}</h2>
          {concorrentes && <PedidoConcorrentesApp ciclo={ciclo} idCompra={idCompra} itens={itensDaCompra.map((i) => i.numeroPortal ?? i.numero)} temPropostas={Boolean(atasJuntas?.itens?.some((sec) => sec.fonte === 'portal' && sec.empresas.length > 0))} />}
          {concorrentes && <p className="mb-3 text-sm text-muted-foreground">Veja os dados do item, o preço homologado e os licitantes identificados. A posição na disputa só aparece quando publicada.</p>}
          {concorrentes && [...grupos].sort(([a], [b]) => a - b).map(([numero, membros]) => <div key={numero} id={`grupo-licitantes-${numero}`} className="scroll-mt-28"><ConcorrentesGrupo tipo="grupo" numero={numero} membros={membros} atas={atasJuntas} carregando={carregandoPropostas} tentarNovamente={tentarNovamente} /></div>)}
          <div className="space-y-2">{itensDaCompra.map((i) => <Item key={i.numero} item={i} todos={itensDaCompra} atas={atasJuntas} atasCarregando={carregandoPropostas} selecionado={i.numero === itemAlvo} tentarNovamente={tentarNovamente} mostrarConcorrentes={concorrentes} coberturaResultados={coberturaResultados} marcasPendentes={marcasPendentes} podeAbrirFicha={podeAbrirFicha} />)}</div>
        </>}
      </>}
    </>
  )
}

/** Resultados homologados por item: ordem 1 vence; 2, 3... são o cadastro de reserva do registro de preço. */
function colocacoesDa(c: CompraFederal): ColocacaoItem[] {
  return c.itens.flatMap((item) => item.resultados.filter((r) => r.cnpj).map((r) => ({ item: item.numero, cnpj: r.cnpj!, nome: r.fornecedor, ordem: r.ordem, valorUnitario: r.valorUnitario, valorTotal: r.valorTotal })))
}
