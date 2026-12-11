import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { X } from 'lucide-react'
import { Badge } from '@/components/ui'
import { PainelConcorrentes, DecisoesDoItem } from '@/components/ConcorrentesItem'
import { useRecursos } from '@/hooks/useModulos'
import { abrirCompra, linkCompraComprasGov, type ItemCompraFederal } from '@/lib/compraFederal'
import { atasDaCompra, atasEnviadas, juntarAtas } from '@/lib/atas'
import { compararConcorrentesDoItem, concorrentesDoItem, decisoesDoEscopo, type Concorrente } from '@/lib/concorrentesItem'
import { apenasDigitos, formatarData, formatarMoeda } from '@/lib/format'
import { nomeCurtoPreco, rotaCompraCompleta } from '@/lib/apresentacaoHistoricoPreco'
import { identificacaoCompra, type CompraPreco } from '@/lib/precos'
import { contratacaoSemDisputa } from '@/lib/pncp'

/** Número do resultado de preços é o do portal, não o sequencial do PNCP. */
export function itemExatoDaFicha(itens: ItemCompraFederal[], numero: number | null) {
  if (!Number.isSafeInteger(numero) || (numero ?? 0) < 1) return undefined
  const exatos = itens.filter(i => i.numeroPortal === numero)
  if (exatos.length > 0) return exatos.length === 1 ? exatos[0] : undefined
  const antigos = itens.filter(i => i.numeroPortal == null && i.numero === numero)
  return antigos.length === 1 ? antigos[0] : undefined
}

function FichaDialog({ titulo, contexto, aoFechar, children }: { titulo: string; contexto: string; aoFechar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const fechar = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current
    const anterior = document.activeElement
    if (!dialog?.showModal) return
    dialog.showModal()
    fechar.current?.focus()
    return () => {
      if (dialog.open) dialog.close()
      if (anterior instanceof HTMLElement && anterior.isConnected) anterior.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(
    <dialog ref={ref} aria-labelledby={id} onCancel={e => { e.preventDefault(); aoFechar() }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border bg-card p-0 text-foreground shadow-2xl backdrop:bg-black/65 sm:inset-0 sm:m-auto sm:max-w-3xl sm:rounded-2xl">
      <header className="sticky top-0 z-10 flex items-start gap-3 border-b bg-card px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <p className="break-words text-xs font-medium text-muted-foreground">{contexto}</p>
          <h2 id={id} className="mt-1 break-words text-lg font-bold leading-tight sm:text-xl">{titulo}</h2>
        </div>
        <button type="button" ref={fechar} aria-label="Fechar ficha" onClick={aoFechar} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-muted-foreground hover:bg-muted">
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </header>
      <div className="space-y-4 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">{children}</div>
    </dialog>, document.body)
}

function Dado({ rotulo, children, realce }: { rotulo: string; children: ReactNode; realce?: boolean }) {
  return <div className="min-w-0"><dt className="text-[11px] font-semibold uppercase text-muted-foreground">{rotulo}</dt>
    <dd className={`mt-1 break-words font-semibold tabular-nums ${realce ? 'text-emerald-700 dark:text-emerald-300' : ''}`}>{children}</dd></div>
}

export default function FichaItemPreco({ compra: c, aoFechar }: { compra: CompraPreco; aoFechar: () => void }) {
  const { estado } = useRecursos()
  const idValido = /^\d{15,20}$/.test(c.idCompra)
  const q = useQuery({ queryKey: ['compra-federal', c.idCompra], enabled: idValido, staleTime: 600_000, retry: false,
    queryFn: ({ signal }) => abrirCompra(c.idCompra, signal) })
  const compra = q.data
  const direto = contratacaoSemDisputa(compra?.modalidadeIdPncp, compra?.modalidade, compra?.modoDisputaIdPncp)
  const mostrar = estado('recurso-concorrentes-edital') === 'liberado' && !direto
  const controle = compra?.controle && /^\d{14}-1-\d+\/\d{4}$/.test(compra.controle) ? compra.controle : null
  const enviadas = useQuery({ queryKey: ['atas-enviadas', c.idCompra], enabled: mostrar && idValido, retry: false, staleTime: 300_000, refetchOnWindowFocus: false,
    queryFn: ({ signal }) => atasEnviadas(c.idCompra, signal) })
  const itens = compra?.itens ?? []
  const alvo = itemExatoDaFicha(itens, c.numeroItem)
  const termoDoItem = enviadas.data?.some(e => e.resultado.itens?.some(i => i.tipo === 'item'
    && i.numero === c.numeroItem && i.fonte === 'termo-comprasgov' && i.empresas.length)) ?? false
  // Primeiro a leitura já processada. Não baixa ou interpreta o PDF do PNCP se o termo do item já estiver disponível.
  const ata = useQuery({ queryKey: ['atas-compra', controle], enabled: mostrar && !!controle && (enviadas.isSuccess || enviadas.isError) && !termoDoItem,
    retry: false, staleTime: 15 * 60_000, refetchOnWindowFocus: false, queryFn: ({ signal }) => atasDaCompra(controle!, signal) })
  const atas = juntarAtas(termoDoItem ? undefined : ata.data, enviadas.data)
  const conciliados = mostrar && alvo ? concorrentesDoItem(alvo, itens, atas, 'item').lista : []
  const vistas = new Set(conciliados.flatMap(e => e.cnpj ? [apenasDigitos(e.cnpj)] : []))
  const existentes: Concorrente[] = mostrar && c.numeroItem ? (c.propostas ?? []).filter(e => !vistas.has(apenasDigitos(e.cnpj))).map(e => ({
    chave: `h${e.cnpj}`, cnpj: e.cnpj, nome: e.fornecedor, porte: null, meEpp: false,
    colocacao: Number.isSafeInteger(e.colocacao) && e.colocacao! > 0 ? e.colocacao : null,
    valorUnitario: e.preco, valorTotal: null, valorInicial: e.precoInicial, situacao: e.situacao,
    marca: e.marca, modelo: e.modelo, quantidade: e.quantidade, motivo: e.motivo, fonte: 'historico',
  })) : []
  const licitantes = [...conciliados, ...existentes].sort(compararConcorrentesDoItem)
  const grupo = alvo?.grupo && alvo.grupo > 0 ? alvo.grupo : null
  const grupoLinhas = mostrar && grupo != null && alvo
    ? concorrentesDoItem({ ...alvo, numero: grupo, grupo, resultados: [], cancelados: [] }, itens.filter(i => i.grupo === grupo), atas, 'grupo').lista
    : []
  const soHomologados = licitantes.length > 0 && licitantes.every(l => (l.fonte === 'oficial' && l.origemColocacao == null) || (l.fonte === 'historico' && l.situacao === 'vencedora' && l.colocacao == null))
  const carregando = q.isFetching || (!termoDoItem && ata.isFetching) || enviadas.isFetching
  const erro = q.isError || (!termoDoItem && ata.isError) || enviadas.isError
  const refazer = erro ? () => {
    if (q.isError) void q.refetch()
    if (!termoDoItem && ata.isError) void ata.refetch()
    if (enviadas.isError) void enviadas.refetch()
  } : undefined
  const credor = c.cnpj && apenasDigitos(c.cnpj)
  const homologacoes = (alvo?.resultados ?? []).filter(r => credor && r.cnpj && apenasDigitos(r.cnpj) === credor && r.valorUnitario === c.preco)
  const homologado = homologacoes.length === 1 ? homologacoes[0] : undefined
  const marca = c.marca ?? (homologado && alvo?.marca) ?? null
  const titulo = `${c.numeroItem == null ? 'Item' : `Item Nº ${c.numeroItem}`} · ${nomeCurtoPreco(c)}`
  const rotaCompleta = rotaCompraCompleta(c)
  const detalhe = c.detalhe?.trim() || alvo?.descricao?.trim() || c.descricao.trim()
  const resumido = detalhe.length > 210 ? detalhe.slice(0, 210).replace(/\s+\S*$/, '').trim() + '…' : detalhe
  const contexto = [c.uasg, c.orgao, identificacaoCompra(c.idCompra, c.modalidade)].filter(Boolean).join(' · ')

  return <FichaDialog titulo={titulo} contexto={contexto} aoFechar={aoFechar}>
    <section aria-label="Resumo do item" className="space-y-3 rounded-xl border bg-muted/20 p-3 sm:p-4">
      {detalhe && <div className="min-w-0 space-y-1 text-sm">
        <h3 className="font-semibold">Descrição do item</h3>
        {resumido !== detalhe ? <details className="group peer">
          <summary className="cursor-pointer font-semibold text-primary">
            <span className="group-open:hidden">Ver descrição completa</span><span className="hidden group-open:inline">Recolher descrição</span>
          </summary>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">{detalhe}</p>
        </details> : null}
        <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground${resumido !== detalhe ? ' peer-open:hidden' : ''}`}>{resumido}</p>
      </div>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {alvo?.situacao && <Badge>{alvo.situacao}</Badge>}
        {compra?.abertura && <span>Abertura: {formatarData(compra.abertura)}</span>}
        {!compra?.abertura && c.data && <span>Data do registro: {formatarData(c.data)}</span>}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm sm:grid-cols-3">
        <Dado rotulo="Estimado (unit.)">{alvo?.sigiloso ? 'Sigiloso' : formatarMoeda(alvo?.valorEstimado)}</Dado>
        <Dado rotulo="Homologado (unit.)" realce>{formatarMoeda(c.preco)}</Dado>
        <Dado rotulo="Total homologado" realce>{formatarMoeda(homologado?.valorTotal)}</Dado>
        <Dado rotulo="Unidade">{c.unidade || '—'}</Dado>
        <Dado rotulo="Quantidade">{c.quantidade?.toLocaleString('pt-BR') ?? '—'}</Dado>
        {marca && <Dado rotulo="Marca">{marca}</Dado>}
      </dl>
    </section>
    {mostrar && c.numeroItem != null && <PainelConcorrentes titulo="Licitantes do item" tipo="item" numero={c.numeroItem}
      lista={licitantes} carregando={carregando} tentarNovamente={refazer}
      avisoLista={termoDoItem && licitantes.length ? 'Propostas registradas no termo de julgamento do Compras.gov.br. A posição só aparece quando foi publicada.' : soHomologados
        ? 'A fonte retornou apenas o resultado homologado do item. Não é a lista completa de propostas ou decisões.'
        : licitantes.length ? 'Licitantes identificados nas fontes disponíveis. A posição só aparece quando foi publicada.'
          : 'A classificação deste item não está disponível nas fontes consultadas.'} />}
    {mostrar && <DecisoesDoItem registros={decisoesDoEscopo(atas, 'item', c.numeroItem)} />}
    {mostrar && grupo != null && <section className="rounded-xl border p-3" aria-label={`Grupo ${grupo}`}>
      <p className="text-sm text-muted-foreground">Este item faz parte do lote/grupo {grupo}. As propostas do lote não viram colocações individuais por item.</p>
      <PainelConcorrentes titulo={`Licitantes do Lote/Grupo ${grupo}`} tipo="grupo" numero={grupo} lista={grupoLinhas} carregando={carregando} tentarNovamente={refazer} avisoLista={grupoLinhas.length ? 'Propostas identificadas nas fontes disponíveis para este lote.' : 'Ainda não foi localizada uma lista de propostas para este lote. Isso não significa que só houve uma empresa.'} />
      <DecisoesDoItem registros={decisoesDoEscopo(atas, 'grupo', grupo)} />
    </section>}
    {rotaCompleta && <footer className="flex flex-wrap gap-x-4 gap-y-2 border-t pt-3 text-sm">
      <Link className="font-semibold text-primary underline" to={rotaCompleta}>Ver compra completa</Link>
      {mostrar && estado('recurso-abrir-edital-portal') === 'liberado' && <a className="font-semibold text-primary underline"
        href={linkCompraComprasGov(c.idCompra)} target="_blank" rel="noopener noreferrer">Propostas no Compras.gov.br</a>}
    </footer>}
  </FichaDialog>
}
