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

export const SELO: Record<SituacaoConcorrente, { texto: string; cor: 'verde' | 'azul' | 'vermelho' | 'amarelo' | 'neutro' }> = {
  vencedora: { texto: 'Vencedora', cor: 'verde' }, classificada: { texto: 'Classificada', cor: 'azul' },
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
export function ConcorrentesEdital({ item, todos, colocacoes, atas, carregando }: { item: ItemCompra; todos: ItemCompra[]; colocacoes?: ColocacaoItem[]; atas?: AtasCompra; carregando: boolean }) {
  const federal = itemParaConcorrentes(item, colocacoes)
  const { lista } = concorrentesDoItem(federal, todos.map((i) => itemParaConcorrentes(i)), atas, 'item')
  return <PainelConcorrentes tipo="item" numero={federal.numero} numeroPortal={federal.numeroPortal ?? federal.numero} lista={lista} atas={atas} carregando={carregando} />
}

const ContextoPropostas = createContext<ReturnType<typeof useBuscaPropostas> | null>(null)

export function PropostasDaCompra({ idCompra, children }: { idCompra: string | null; children: ReactNode }) {
  const busca = useBuscaPropostas(idCompra)
  return <ContextoPropostas.Provider value={idCompra ? busca : null}>{children}</ContextoPropostas.Provider>
}

export function PainelConcorrentes({ tipo, numero, lista, atas, carregando, numeroPortal = numero }: { tipo: 'item' | 'grupo' | 'lote'; numero: number; lista: Concorrente[]; atas?: AtasCompra; carregando: boolean; numeroPortal?: number }) {
  const busca = useContext(ContextoPropostas)
  const consultou = busca?.alvosAtuais.includes(numeroPortal)
  const estado = busca?.estado
  const completo = atas?.itens?.some((i) => i.fonte === 'portal' && i.tipo === (tipo === 'item' ? 'item' : 'grupo') && i.numero === numeroPortal)
  const ocupado = estado?.fase === 'buscando' || estado?.fase === 'gravando' || estado?.fase === 'fila' || estado?.fase === 'ajuda'
  return <section className="mt-4 text-sm">
    <h4 className="mb-2 flex items-center gap-2 font-semibold"><Trophy className="h-4 w-4 shrink-0 text-amber-400" />Concorrentes do {tipo} {numero}{lista.length > 0 && <span className="font-normal text-muted-foreground">· {lista.length}</span>}</h4>
    {lista.length > 0 && <ol className="space-y-2">{lista.map((c) => <LinhaConcorrente key={c.chave} c={c} grupo={tipo !== 'item'} />)}</ol>}
    {carregando ? <p className="mt-2 text-muted-foreground" role="status">Consultando os dados e documentos da compra…</p> : !completo && (
      <p className="mt-2 text-muted-foreground">{lista.length ? 'Lista parcial com os dados publicados e importados até agora.' : 'Ainda não há propostas disponíveis no LicitaForce para este ' + tipo + '.'}</p>
    )}
    {consultou && !completo && ocupado && <p role="status" className="mt-2 text-muted-foreground">{estado?.fase === 'ajuda' ? estado.mensagem : estado?.fase === 'gravando' ? 'Salvando as propostas no LicitaForce…' : estado?.fase === 'fila' ? 'Aguardando outra busca da extensão terminar…' : 'Carregando o item no Compras.gov.br…'}</p>}
    {!carregando && !completo && busca && <details className="mt-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer font-semibold">Importar propostas do Compras.gov.br</summary>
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

export function ConcorrentesGrupo({ tipo, numero, membros, atas, carregando }: { tipo: 'grupo' | 'lote'; numero: number; membros: ItemCompraFederal[]; atas?: AtasCompra; carregando: boolean }) {
  const [escolha, setEscolha] = useState<boolean | null>(null)
  const temPropostas = Boolean(atas?.itens?.some(i => i.tipo === 'grupo' && i.numero === numero && i.empresas.length > 0))
  const aberto = escolha ?? temPropostas
  const grupo = { ...membros[0], numero, grupo: numero, marca: null, resultados: [], cancelados: [] }
  const { lista } = aberto ? concorrentesDoItem(grupo, membros, atas, 'grupo') : { lista: [] }
  if (aberto && !atas?.itens?.some((i) => i.fonte === 'portal' && i.tipo === 'grupo' && i.numero === numero)) {
    const vistos = new Set(lista.map((c) => c.cnpj ?? c.nome))
    for (const membro of membros) for (const c of concorrentesDoItem(membro, membros, atas, 'item').lista) {
      const chave = c.cnpj ?? c.nome
      if (!chave || vistos.has(chave)) continue
      vistos.add(chave)
      lista.push({ ...c, chave, situacao: 'participou', colocacao: null, marca: null, modelo: null, quantidade: null, motivo: null, valorUnitario: null, valorTotal: null })
    }
  }
  return <details open={aberto} onToggle={(e) => { if (e.currentTarget.open !== aberto) setEscolha(e.currentTarget.open) }} className="mb-2 rounded-xl border px-4 py-2.5">
    <summary className="cursor-pointer font-semibold">Concorrentes do {tipo} {numero}</summary>
    {aberto && <PainelConcorrentes tipo={tipo} numero={numero} lista={lista} atas={atas} carregando={carregando} />}
  </details>
}
