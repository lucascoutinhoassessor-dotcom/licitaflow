import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, ExternalLink, FileText, Tag } from 'lucide-react'
import { Badge, Button, Card, Carregando, Vazio } from '@/components/ui'
import { abrirCompra, linkCompraComprasGov, type CompraFederal, type ItemCompraFederal } from '@/lib/compraFederal'
import { rotaPorControle } from '@/lib/analiseEmpresa'
import EmpresasDisputa from '@/components/EmpresasDisputa'
import type { ColocacaoItem } from '@/lib/resultadosEdital'
import { linkPesquisaMarca } from '@/lib/precos'
import { formatarData, formatarMoeda } from '@/lib/format'
import { atasDaCompra, atasEnviadas, juntarAtas, type AtasCompra } from '@/lib/atas'
import { concorrentesDoItem } from '@/lib/concorrentesItem'
import { ConcorrentesGrupo, LinhaConcorrente, PainelConcorrentes, PropostasDaCompra } from '@/components/ConcorrentesItem'
import { cn } from '@/lib/utils'
import EnviarAta from '@/components/EnviarAta'

function Item({ item, todos, atas, atasCarregando, selecionado, tentarNovamente }: { item: ItemCompraFederal; todos: ItemCompraFederal[]; atas?: AtasCompra; atasCarregando: boolean; selecionado: boolean; tentarNovamente?: () => void }) {
  const [escolha, setEscolha] = useState<boolean | null>(null)
  const cartao = useRef<HTMLElement>(null)
  useEffect(() => {
    if (selecionado) cartao.current?.scrollIntoView({ block: 'start' })
  }, [selecionado])
  const vencedor = item.resultados.find(r => Number(r.ordem) === 1) ?? (item.resultados.length === 1 ? item.resultados[0] : null)
  const { lista, semItem } = concorrentesDoItem(item, todos, atas, 'item')
  const aberto = escolha ?? (selecionado || lista.length > 0 || todos.length === 1)
  // Sem marca nos dados abertos, vale a marca da proposta vencedora trazida do Compras.gov.br.
  const marcaVencedora = item.marca ?? lista.find((c) => c.situacao === 'vencedora' && c.marca)?.marca ?? null
  return (
    <article ref={cartao} className={cn('lf-cartao scroll-mt-28 overflow-hidden rounded-2xl border bg-card', aberto && 'border-primary/40')}>
      <button type="button" onClick={() => setEscolha(!aberto)} aria-expanded={aberto} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-muted/40">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-sm font-semibold">{item.numero}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{item.resumo || item.descricao || 'Item sem descrição'}</span>
          <span className="block text-xs text-muted-foreground">
            {vencedor ? <>Vencedor: {vencedor.fornecedor} · {vencedor.valorUnitario ? formatarMoeda(vencedor.valorUnitario) : '—'}</> : lista.length > 0 ? `${lista.length} ${lista.length === 1 ? 'concorrente encontrado' : 'concorrentes encontrados'}` : item.situacao ?? 'Sem resultado divulgado'}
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
            <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Estimado (unit.)</dt><dd className="mt-1 font-semibold">{item.sigiloso ? 'Sigiloso' : item.valorEstimado ? formatarMoeda(item.valorEstimado) : '—'}</dd></div>
            <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Marca vencedora</dt><dd className="mt-1 font-semibold">{marcaVencedora ?? 'Não informada'}</dd>
              {marcaVencedora && <a href={linkPesquisaMarca(marcaVencedora, item.resumo ?? item.descricao)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold hover:bg-muted">Pesquisar no Google</a>}</div>
          </dl>
          <p className="mt-3 whitespace-pre-wrap break-words text-muted-foreground">{item.descricao}</p>
          <div className="mt-2 flex flex-wrap gap-2">{[item.criterio, item.beneficio, item.situacao].filter(Boolean).map((t) => <Badge key={t}>{t}</Badge>)}</div>
          <PainelConcorrentes tipo="item" numero={item.numero} numeroPortal={item.numeroPortal ?? item.numero} lista={lista} atas={atas} carregando={atasCarregando} tentarNovamente={tentarNovamente} />
          {semItem.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold">Outras {semItem.length} empresas citadas na ata desta compra (a ata não diz o item)</summary>
              <ol className="mt-2 space-y-2">{semItem.map((c) => <LinhaConcorrente key={c.chave} c={c} />)}</ol>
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
  const [params] = useSearchParams()
  const itemSelecionado = Number(params.get('item')) || null
  const itemSelecionadoPortal = Number(params.get('itemPortal')) || null
  const valido = /^\d{15,20}$/.test(idCompra)
  const q = useQuery({ queryKey: ['compra-federal', idCompra], enabled: valido, retry: 1, staleTime: 600_000, queryFn: ({ signal }) => abrirCompra(idCompra, signal) })
  // Mesma consulta do quadro "Empresas que disputaram" (cache compartilhado): desclassificadas e inabilitadas por item.
  const controleAta = q.data?.controle && /^\d{14}-1-\d+\/\d{4}$/.test(q.data.controle) ? q.data.controle : null
  const atas = useQuery({ queryKey: ['atas-compra', controleAta], enabled: !!controleAta, staleTime: 3_600_000, retry: 1, queryFn: ({ signal }) => atasDaCompra(controleAta!, signal) })
  const enviadas = useQuery({ queryKey: ['atas-enviadas', idCompra], enabled: valido, staleTime: 300_000, retry: 1, queryFn: ({ signal }) => atasEnviadas(idCompra, signal) })
  const atasJuntas = juntarAtas(atas.data, enviadas.data)
  if (!valido) return <Vazio titulo="Compra não encontrada" texto="O código desta compra está incompleto." />
  const c: CompraFederal | undefined = q.data
  const rota = c?.controle ? rotaPorControle(c.controle) : null
  const carregandoPropostas = (atas.isLoading && atas.fetchStatus !== 'idle') || enviadas.isLoading
  const tentarNovamente = atas.isError || enviadas.isError ? () => {
    if (atas.isError) void atas.refetch()
    if (enviadas.isError) void enviadas.refetch()
  } : undefined
  const itemAlvo = itemSelecionadoPortal != null
    ? (c?.itens.find(i => i.numeroPortal === itemSelecionadoPortal)
      ?? c?.itens.find(i => i.numeroPortal == null && i.numero === itemSelecionadoPortal))?.numero
    : itemSelecionado
  const grupos = new Map<number, ItemCompraFederal[]>()
  for (const item of c?.itens ?? []) {
    if (item.grupo && item.grupo > 0) grupos.set(item.grupo, [...(grupos.get(item.grupo) ?? []), item])
  }
  return (
    <>
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/app/historico-precos'))} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Voltar
      </button>
      {q.isLoading ? <Carregando texto="Consultando a compra…" /> : q.isError ? (
        <Card className="p-5 text-sm">{(q.error as Error).message} <button className="font-semibold text-primary underline" onClick={() => q.refetch()}>Tentar novamente</button></Card>
      ) : c && <>
        <Card className="mb-5 p-5 sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-500">{c.modalidade}{c.numero ? ` Nº ${c.numero}` : ''}{c.ano ? `/${c.ano}` : ''}</p>
          <h1 className="mt-1 text-lg font-bold sm:text-2xl">{c.orgao}</h1>
          <p className="text-sm text-muted-foreground">{c.unidade}{c.uf ? ` · ${c.uf}` : ''}</p>
          <p className="mt-3 whitespace-pre-wrap break-words">{c.objeto}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {c.valorEstimado && <Badge cor="azul">Estimado {formatarMoeda(c.valorEstimado)}</Badge>}
            {c.valorHomologado && <Badge cor="verde">Homologado {formatarMoeda(c.valorHomologado)}</Badge>}
            {c.srp && <Badge cor="amarelo">Registro de preço</Badge>}
            {c.situacao && <Badge>{c.situacao}</Badge>}
            {c.abertura && <Badge>Abertura {formatarData(c.abertura)}</Badge>}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {rota && <Link to={rota}><Button tamanho="sm"><FileText className="h-4 w-4" />Acessar a oportunidade</Button></Link>}
            <a href={linkCompraComprasGov(idCompra)} target="_blank" rel="noopener noreferrer"><Button variante="contorno" tamanho="sm"><ExternalLink className="h-4 w-4" />Ver disputa no portal</Button></a>
          </div>
        </Card>
        <EmpresasDisputa controle={c.controle} colocacoes={colocacoesDa(c)} portal={(enviadas.data ?? []).flatMap((a) => a.resultado.itens ?? []).filter((i) => i.fonte === 'portal')} />
        <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Tag className="h-5 w-5 text-sky-400" />Itens e concorrentes</h2>
        <p className="mb-3 text-sm text-muted-foreground">Resultados oficiais e propostas já identificadas aparecem nesta página, sem abrir o portal nem instalar extensão.</p>
        <EnviarAta idCompra={idCompra} controle={c.controle} enviadas={enviadas.data ?? []} />
        <PropostasDaCompra key={idCompra} idCompra={idCompra} itens={c.itens.map((i) => i.numeroPortal ?? i.numero)}
          temPropostas={Boolean(atasJuntas?.itens?.some((sec) => sec.fonte === 'portal' && sec.empresas.length > 0))}>
          {[...grupos].sort(([a], [b]) => a - b).map(([numero, membros]) => <ConcorrentesGrupo key={numero} tipo="grupo" numero={numero} membros={membros} atas={atasJuntas} carregando={carregandoPropostas} tentarNovamente={tentarNovamente} />)}
          <div className="space-y-2">{c.itens.map((i) => <Item key={i.numero} item={i} todos={c.itens} atas={atasJuntas} atasCarregando={carregandoPropostas} selecionado={i.numero === itemAlvo} tentarNovamente={tentarNovamente} />)}</div>
        </PropostasDaCompra>
      </>}
    </>
  )
}

/** Resultados homologados por item: ordem 1 vence; 2, 3... são o cadastro de reserva do registro de preço. */
function colocacoesDa(c: CompraFederal): ColocacaoItem[] {
  return c.itens.flatMap((item) => item.resultados.filter((r) => r.cnpj).map((r) => ({ item: item.numero, cnpj: r.cnpj!, nome: r.fornecedor, ordem: r.ordem, valorUnitario: r.valorUnitario, valorTotal: r.valorTotal })))
}
