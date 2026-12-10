import { createContext, useContext, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Trophy } from 'lucide-react'
import { Badge } from '@/components/ui'
import { cnpjValido, formatarCnpj } from '@/lib/format'
import { consultarContatoFornecedor, type ItemCompraFederal } from '@/lib/compraFederal'
import { concorrentesDoItem, type Concorrente, type SituacaoConcorrente } from '@/lib/concorrentesItem'
import type { ItemCompra } from '@/lib/filtrosOportunidades'
import type { ColocacaoItem } from '@/lib/resultadosEdital'
import type { AtasCompra } from '@/lib/atas'
import { cn } from '@/lib/utils'
import { identificacaoGrupo } from '@/lib/itensEdital'
import { PACOTE_EXTENSAO, VERSAO_EXTENSAO, useBuscaPropostas } from '@/lib/extensao'
import { textoPedido, usePedidoPropostasApp, type EstadoPedidoApp } from '@/lib/pedidoPropostas'

export const SELO: Record<SituacaoConcorrente, { texto: string; cor: 'verde' | 'azul' | 'vermelho' | 'amarelo' | 'neutro' }> = {
  vencedora: { texto: 'Vencedora', cor: 'verde' }, homologada: { texto: 'Homologada', cor: 'azul' }, classificada: { texto: 'Classificada', cor: 'azul' },
  desclassificacao: { texto: 'Desclassificada', cor: 'vermelho' }, inabilitacao: { texto: 'Inabilitada', cor: 'amarelo' },
  recusa: { texto: 'Proposta recusada', cor: 'vermelho' }, cancelado: { texto: 'Resultado cancelado', cor: 'neutro' },
  sem_proposta: { texto: 'Não enviou proposta', cor: 'neutro' }, participou: { texto: 'Participou', cor: 'neutro' },
}

const ORIGEM_FONTE: Record<Concorrente['fonte'], string> = { oficial: '', ata: ' · lido na ata', portal: ' · proposta no Compras.gov.br' }
const moedaProposta = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })

function ContatoConcorrente({ cnpj }: { cnpj: string }) {
  const [aberto, setAberto] = useState(false)
  const consulta = useQuery({
    queryKey: ['contato-fornecedor', cnpj], enabled: aberto, retry: false, staleTime: 3_600_000,
    queryFn: ({ signal }) => consultarContatoFornecedor(cnpj, signal),
  })
  const dados = consulta.data
  return <details className="mt-2 text-xs" onToggle={(e) => setAberto(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold text-sky-700 dark:text-sky-300">Endereço e telefone</summary>
    <div className="mt-2 space-y-1 text-muted-foreground" aria-live="polite">
      {consulta.isFetching ? <p>Consultando o cadastro público…</p> : consulta.isError ? (
        <p>O cadastro público está indisponível. <button type="button" className="font-semibold underline" onClick={() => consulta.refetch()}>Tentar novamente</button></p>
      ) : dados ? <>
        <p><strong>Endereço</strong> · {dados.endereco ?? 'Não informado'}</p>
        <p><strong>Telefone</strong> · {dados.telefones.length ? dados.telefones.map((n) => (
          <a className="mr-3 whitespace-nowrap underline" key={n} href={`tel:+55${n}`}>({n.slice(0, 2)}) {n.slice(2, -4)}-{n.slice(-4)}</a>
        )) : 'Não informado'}</p>
        {dados.email && <p className="break-words"><strong>E-mail</strong> · <a className="underline" href={`mailto:${dados.email}`}>{dados.email}</a></p>}
      </> : consulta.isSuccess && <p>O CNPJ não foi localizado no cadastro público.</p>}
    </div>
  </details>
}

export function LinhaConcorrente({ c, grupo = false }: { c: Concorrente; grupo?: boolean }) {
  const selo = SELO[c.situacao]
  return (
    <li className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border p-3', ['desclassificacao', 'inabilitacao', 'recusa', 'cancelado', 'sem_proposta'].includes(c.situacao) && 'border-dashed')}>
      <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold', c.situacao === 'vencedora' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-muted text-muted-foreground')} title={c.colocacao ? `${c.colocacao}º colocado` : 'Colocação não publicada'}>{c.colocacao ? `${c.colocacao}º` : '–'}</span>
      <div className="min-w-0 flex-1 break-words">
        <span className="flex flex-wrap items-center gap-2">
          {c.cnpj && /^\d{14}$/.test(c.cnpj) ? <Link className="font-semibold text-sky-700 hover:underline dark:text-sky-300" to={`/app/analise-empresas/${c.cnpj}`}>{c.nome ?? `CNPJ ${formatarCnpj(c.cnpj)}`}</Link> : <span className="font-semibold">{c.nome}</span>}
          <Badge cor={selo.cor}>{selo.texto}</Badge>
        </span>
        <span className="block text-xs text-muted-foreground">{c.cnpj ? `CNPJ ${formatarCnpj(c.cnpj)}` : 'CNPJ não informado'}{c.uf ? ` · ${c.uf}` : ''}{c.porte ? ` · ${c.porte}` : ''}{c.meEpp ? ' · benefício ME/EPP' : ''}{ORIGEM_FONTE[c.fonte]}</span>
        <span className="mt-1 block text-xs text-muted-foreground">Marca · {c.marca ?? 'Não informada'}{c.modelo && ` · Modelo ${c.modelo}`}{c.quantidade ? ` · Qtd. ofertada ${c.quantidade.toLocaleString('pt-BR')}` : ''}</span>
        {c.motivo && <span className="mt-1 block text-xs text-muted-foreground">{c.situacao === 'cancelado' ? 'Motivo do cancelamento: ' : 'Motivo: '}{c.motivo.length > 220 ? `${c.motivo.slice(0, 217)}…` : c.motivo}</span>}
        {c.cnpj && cnpjValido(c.cnpj) && <ContatoConcorrente cnpj={c.cnpj.replace(/\D/g, '')} />}
      </div>
      <div className="ml-7 w-full text-xs text-muted-foreground sm:ml-0 sm:w-auto sm:text-right">
        {c.valorUnitario == null && c.valorTotal == null && (grupo || c.valorInicial == null) && <p>Preço não informado</p>}
        {grupo ? (c.valorTotal ?? c.valorUnitario) != null && <p>Total do grupo ou lote <strong className="text-foreground">{moedaProposta.format((c.valorTotal ?? c.valorUnitario)!)}</strong></p> : <>
          {c.valorUnitario != null && <p>Unitário <strong className="text-foreground">{moedaProposta.format(c.valorUnitario)}</strong></p>}
          {c.valorTotal != null && <p>Total {moedaProposta.format(c.valorTotal)}</p>}
          {c.valorInicial != null && c.valorInicial !== c.valorUnitario && <p>Proposta inicial {moedaProposta.format(c.valorInicial)}</p>}
        </>}
      </div>
    </li>
  )
}

/** Item do edital (PNCP) no formato que concorrentesDoItem usa, com as colocações homologadas dele. */
export function itemParaConcorrentes(item: ItemCompra, colocacoes: ColocacaoItem[] = []): ItemCompraFederal {
  const grupo = Number(identificacaoGrupo(item, 'grupo') ?? identificacaoGrupo(item, 'lote'))
  return {
    numero: item.numeroItem, numeroPortal: item.numeroPortal, descricao: item.descricao ?? '', resumo: null, tipo: null, quantidade: null, unidade: null, valorEstimado: null,
    sigiloso: false, situacao: null, criterio: null, beneficio: null, grupo: Number.isInteger(grupo) && grupo > 0 ? grupo : null, marca: null,
    resultados: colocacoes.filter((c) => c.item === item.numeroItem).sort((a, b) => (a.ordem ?? 99) - (b.ordem ?? 99)).map((c) => ({
      fornecedor: c.nome, cnpj: c.cnpj, porte: null, quantidade: null, valorUnitario: c.valorUnitario, valorTotal: c.valorTotal, ordem: c.ordem, meEpp: false, desconto: null, situacao: null,
    })),
  }
}

/** Concorrentes de um item da página do edital: homologadas, propostas do Compras.gov.br e leitura das atas. */
export function ConcorrentesEdital({ item, todos, colocacoes, atas, carregando, tentarNovamente }: { item: ItemCompra; todos: ItemCompra[]; colocacoes?: ColocacaoItem[]; atas?: AtasCompra; carregando: boolean; tentarNovamente?: () => void }) {
  const federal = itemParaConcorrentes(item, colocacoes)
  const { lista } = concorrentesDoItem(federal, todos.map((i) => itemParaConcorrentes(i)), atas, 'item')
  return <PainelConcorrentes tipo="item" numero={federal.numero} numeroPortal={federal.numeroPortal ?? federal.numero} lista={lista} atas={atas} carregando={carregando} tentarNovamente={tentarNovamente} />
}

const ContextoPropostas = createContext<(ReturnType<typeof useBuscaPropostas> & { preparar: () => void; pedidoApp: EstadoPedidoApp | null }) | null>(null)

/**
 * Propostas do Compras.gov.br da compra: pede ao app Pregão ao Vivo da empresa assim que a página abre
 * (sem extensão) e mantém a extensão como alternativa manual.
 */
export function PropostasDaCompra({ idCompra, itens = [], temPropostas = false, children }: { idCompra: string | null; itens?: number[]; temPropostas?: boolean; children: ReactNode }) {
  const [habilitada, setHabilitada] = useState(false)
  const busca = useBuscaPropostas(habilitada ? idCompra : null)
  const pedidoApp = usePedidoPropostasApp(idCompra, itens, temPropostas)
  return <ContextoPropostas.Provider value={idCompra ? { ...busca, preparar: () => setHabilitada(true), pedidoApp } : null}>{children}</ContextoPropostas.Provider>
}

export function PainelConcorrentes({ tipo, numero, lista, atas, carregando, tentarNovamente, avisoLista, numeroPortal = numero }: { tipo: 'item' | 'grupo' | 'lote'; numero: number; lista: Concorrente[]; atas?: AtasCompra; carregando: boolean; tentarNovamente?: () => void; avisoLista?: string; numeroPortal?: number }) {
  const busca = useContext(ContextoPropostas)
  const consultou = busca?.alvosAtuais.includes(numeroPortal)
  const estado = busca?.estado
  const doPortal = atas?.itens?.some((i) => i.fonte === 'portal' && i.tipo === (tipo === 'item' ? 'item' : 'grupo') && i.numero === numeroPortal && i.empresas.length > 0)
  const ocupado = estado?.fase === 'buscando' || estado?.fase === 'gravando' || estado?.fase === 'fila' || estado?.fase === 'ajuda'
  const cobertura = avisoLista ?? (doPortal
    ? 'Propostas registradas do Compras.gov.br; a fonte pode não informar todas as posições.'
    : lista.length
      ? lista.every(c => c.fonte === 'oficial')
        ? 'Resultados homologados divulgados. A classificação completa da disputa não está disponível aqui.'
        : 'Lista parcial com os resultados e atas disponíveis. A posição aparece quando informada pela fonte.'
      : `Ainda não há classificação disponível para este ${tipo}. Isso não significa que não houve concorrentes.`)
  return <section className="mt-4 text-sm">
    <h4 className="mb-2 flex items-center gap-2 font-semibold"><Trophy className="h-4 w-4 shrink-0 text-amber-400" />Classificação dos concorrentes · {tipo} {numero}{lista.length > 0 && <span className="font-normal text-muted-foreground">· {lista.length}</span>}</h4>
    {lista.length > 0 && <ol className="space-y-2">{lista.map((c) => <LinhaConcorrente key={c.chave} c={c} grupo={tipo !== 'item'} />)}</ol>}
    {carregando ? <p className="mt-2 text-muted-foreground" role="status">Consultando os dados e documentos da compra…</p>
      : tentarNovamente ? <p className="mt-2 text-muted-foreground" role="status">Não foi possível consultar todas as fontes agora. <button type="button" className="font-semibold text-primary underline" onClick={tentarNovamente}>Tentar novamente</button></p>
        : <p className="mt-2 text-muted-foreground">{cobertura}</p>}
    {!doPortal && !carregando && tipo === 'item' && textoPedido(busca?.pedidoApp ?? null) && <p role="status" className="mt-2 text-muted-foreground">{textoPedido(busca?.pedidoApp ?? null)}</p>}
    {consultou && !doPortal && ocupado && <p role="status" className="mt-2 text-muted-foreground">{estado?.fase === 'ajuda' ? estado.mensagem : estado?.fase === 'gravando' ? 'Salvando as propostas no LicitaForce…' : estado?.fase === 'fila' ? 'Aguardando outra busca da extensão terminar…' : 'Carregando o item no Compras.gov.br…'}</p>}
    {!carregando && !doPortal && busca && tipo === 'item' && <details className="mt-2 text-xs text-muted-foreground" onToggle={event => { if (event.currentTarget.open) busca.preparar() }}>
      <summary className="cursor-pointer font-semibold">Complementar a lista (opcional)</summary>
      <p className="mt-1">Consulte as propostas disponíveis acima sem extensão. Para adicionar outras, envie a ata em PDF no início da seção ou use a sincronização manual.</p>
      {(estado?.fase === 'sem-extensao' || estado?.fase === 'desatualizada') ? (
        <div>
          <p className="mt-1">Envie o termo de julgamento em PDF na seção de itens ou sincronize pelo Chrome ou Edge no computador.</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li><a href={PACOTE_EXTENSAO} download className="font-semibold underline">Baixe a extensão {VERSAO_EXTENSAO}</a> e use “Extrair tudo” para criar uma pasta com o arquivo <code>manifest.json</code>.</li>
            <li>Em <code>chrome://extensions</code> ou <code>edge://extensions</code>, remova a versão anterior, se estiver instalada. Ligue o modo do desenvolvedor e selecione a pasta que contém <code>manifest.json</code> em “Carregar sem compactação”.</li>
            <li>Recarregue a compra e use “Sincronizar propostas” no item.</li>
          </ol>
        </div>
      ) : !ocupado && <button type="button" className="mt-1 font-semibold text-primary underline" onClick={() => busca.buscar([numeroPortal])}>{consultou && estado?.fase === 'erro' ? 'Tentar novamente' : 'Sincronizar propostas'}</button>}
      {consultou && estado?.fase === 'ajuda' && <button type="button" className="mt-1 font-semibold text-primary underline" onClick={busca.mostrarPortal}>Mostrar aba do Compras.gov.br</button>}
      {consultou && estado?.fase === 'erro' && <p role="status" className="mt-1">{estado.mensagem}</p>}
    </details>}
  </section>
}

export function ConcorrentesGrupo({ tipo, numero, membros, atas, carregando, tentarNovamente }: { tipo: 'grupo' | 'lote'; numero: number; membros: ItemCompraFederal[]; atas?: AtasCompra; carregando: boolean; tentarNovamente?: () => void }) {
  const [escolha, setEscolha] = useState<boolean | null>(null)
  const temPropostasDoGrupo = Boolean(atas?.itens?.some(i => i.tipo === 'grupo' && i.numero === numero && i.empresas.length > 0))
  const temPropostasDosItens = membros.some(m => m.resultados.length > 0 || (m.cancelados?.length ?? 0) > 0
    || atas?.itens?.some(i => i.tipo === 'item' && i.numero === (i.fonte === 'portal' ? m.numeroPortal ?? m.numero : m.numero) && i.empresas.length > 0))
  const temPropostas = temPropostasDoGrupo || temPropostasDosItens
  const aberto = escolha ?? temPropostas
  if (!membros.length) return null
  const grupo = { ...membros[0], numero, grupo: numero, marca: null, resultados: [], cancelados: [] }
  const { lista } = aberto ? concorrentesDoItem(grupo, membros, atas, 'grupo') : { lista: [] }
  let participantesDosItens = false
  if (aberto && !atas?.itens?.some((i) => i.fonte === 'portal' && i.tipo === 'grupo' && i.numero === numero && i.empresas.length > 0)) {
    const vistos = new Set(lista.map((c) => c.cnpj ?? c.nome))
    for (const membro of membros) for (const c of concorrentesDoItem(membro, membros, atas, 'item').lista) {
      const chave = c.cnpj ?? c.nome
      if (!chave || vistos.has(chave)) continue
      vistos.add(chave)
      participantesDosItens = true
      lista.push({ ...c, chave, situacao: 'participou', colocacao: null, marca: null, modelo: null, quantidade: null, motivo: null, valorUnitario: null, valorTotal: null, valorInicial: null })
    }
  }
  return <details open={aberto} onToggle={(e) => { if (e.currentTarget.open !== aberto) setEscolha(e.currentTarget.open) }} className="mb-2 rounded-xl border px-4 py-2.5">
    <summary className="cursor-pointer font-semibold">Classificação dos concorrentes · {tipo} {numero}</summary>
    {aberto && <PainelConcorrentes tipo={tipo} numero={numero} lista={lista} atas={atas} carregando={carregando} tentarNovamente={tentarNovamente}
      avisoLista={participantesDosItens ? `Lista parcial: inclui empresas identificadas nos itens, sem atribuir a elas uma posição no ${tipo}.` : undefined} />}
  </details>
}
