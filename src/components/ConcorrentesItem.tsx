import { ordenarPorPrecoOfertado, precoOfertado } from '@/lib/ordemPropostas'
import { useAcessoFichaEmpresa } from '@/hooks/useAcessoFichaEmpresa'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ChevronDown, Trophy } from 'lucide-react'
import { Badge, Select } from '@/components/ui'
import { cnpjValido, formatarCnpj } from '@/lib/format'
import { consultarContatoFornecedor, type ItemCompraFederal } from '@/lib/compraFederal'
import { concorrentesDoItem, decisoesDoEscopo, type Concorrente, type SituacaoConcorrente } from '@/lib/concorrentesItem'
import type { ItemCompra } from '@/lib/filtrosOportunidades'
import type { ColocacaoItem } from '@/lib/resultadosEdital'
import { doComprasGov, NOME_TIPO, type AtasCompra, type DecisaoDoTermo } from '@/lib/atas'
import { cn } from '@/lib/utils'
import { identificacaoGrupo } from '@/lib/itensEdital'

export const SELO: Record<SituacaoConcorrente, { texto: string; cor: 'verde' | 'azul' | 'vermelho' | 'amarelo' | 'neutro' }> = {
  vencedora: { texto: 'Vencedora', cor: 'verde' }, homologada: { texto: 'Homologada', cor: 'azul' }, classificada: { texto: 'Classificada', cor: 'azul' },
  desclassificacao: { texto: 'Desclassificada', cor: 'vermelho' }, inabilitacao: { texto: 'Inabilitada', cor: 'amarelo' },
  recusa: { texto: 'Proposta recusada', cor: 'vermelho' }, cancelado: { texto: 'Resultado cancelado', cor: 'neutro' },
  sem_proposta: { texto: 'Não enviou proposta', cor: 'neutro' }, participou: { texto: 'Participou', cor: 'neutro' },
}

const ORIGEM_FONTE: Record<Concorrente['fonte'], string> = { oficial: '', ata: ' · lido na ata', portal: ' · proposta no Compras.gov.br', historico: ' · proposta registrada no histórico' }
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

export function LinhaConcorrente({ c, grupo = false, podeAbrirFicha = false }: { c: Concorrente; grupo?: boolean; podeAbrirFicha?: boolean }) {
  const selo = SELO[c.situacao]
  const nome = c.nome ?? (c.cnpj ? `CNPJ ${formatarCnpj(c.cnpj)}` : 'Empresa não identificada')
  const origem = c.origemColocacao === 'portal' ? 'Compras.gov.br' : c.origemColocacao === 'ata' ? 'ata' : null
  const homologado = c.fonte === 'oficial' && c.situacao !== 'cancelado'
  const exibido = c.situacao === 'desclassificacao' ? c.valorOfertado ?? c.valorUnitario : c.valorUnitario
  const ofertado = precoOfertado(c)
  const seloTexto = homologado && c.situacao === 'classificada' ? 'Resultado publicado' : selo.texto
  return (
    <li className={cn('overflow-hidden rounded-xl border', c.situacao === 'vencedora' && 'border-emerald-500/40')}>
      <details className="group">
        <summary className="flex min-w-0 cursor-pointer list-none items-start gap-2 rounded-xl px-3 py-3 hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden sm:items-center sm:gap-3">
          {c.colocacao != null && <span className={cn('flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg px-1 text-xs font-bold', c.situacao === 'vencedora' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-muted text-muted-foreground')} title={`${c.colocacao}º colocado na disputa${origem ? ` · ${origem}` : ''}`}>{c.colocacao}º</span>}
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
            <span className="font-semibold">{nome}</span>
            <Badge cor={selo.cor}>{seloTexto}</Badge>
          </span>
          <ChevronDown aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 sm:mt-0" />
        </summary>
        <div className="grid min-w-0 gap-3 border-t px-3 py-3 text-xs text-muted-foreground sm:grid-cols-2">
          <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
            <p>{c.cnpj ? `CNPJ ${formatarCnpj(c.cnpj)}` : 'CNPJ não informado'}{c.uf ? ` · ${c.uf}` : ''}{c.porte ? ` · ${c.porte}` : ''}{c.meEpp ? ' · benefício ME/EPP' : ''}{ORIGEM_FONTE[c.fonte]}</p>
            {c.colocacao && c.origemColocacao && <p>Posição publicada: {origem}</p>}
            {c.fonte === 'oficial' && <p>Fonte do resultado: PNCP{c.ordemHomologacao ? ` · Ordem no resultado: ${c.ordemHomologacao}` : ''}</p>}
            <p>Marca · {c.marca ?? 'Não informada'}{c.modelo && ` · Modelo ${c.modelo}`}{c.quantidade != null && ` · Qtd. ofertada ${c.quantidade.toLocaleString('pt-BR')}`}</p>
            {c.motivo && <p>{c.situacao === 'cancelado' ? 'Motivo do cancelamento: ' : 'Motivo: '}{c.motivo}</p>}
            {podeAbrirFicha && c.cnpj && /^\d{14}$/.test(c.cnpj) && <Link className="inline-block font-semibold text-sky-700 underline dark:text-sky-300" to={`/app/analise-empresas/${c.cnpj}`}>Ver ficha da empresa</Link>}
            {c.cnpj && cnpjValido(c.cnpj) && <ContatoConcorrente cnpj={c.cnpj.replace(/\D/g, '')} />}
          </div>
          <div className="min-w-0 space-y-1 break-words sm:text-right">
            {c.valorUnitario == null && c.valorTotal == null && (grupo || c.valorInicial == null) && <p>Preço não informado</p>}
            {grupo ? (c.valorTotal ?? c.valorUnitario) != null && <p>Total do grupo ou lote <strong className="text-foreground">{moedaProposta.format((c.valorTotal ?? c.valorUnitario)!)}</strong></p> : <>
              {exibido != null && <p>{homologado ? 'Unitário homologado' : c.situacao === 'desclassificacao' ? 'Preço ofertado (unit.)' : 'Unitário divulgado'} <strong className="text-foreground">{moedaProposta.format(exibido)}</strong></p>}
              {ofertado != null && (c.situacao !== 'desclassificacao' || ofertado !== exibido) && (ofertado !== exibido || homologado) && <p>Preço ofertado (unit.) <strong className="text-foreground">{moedaProposta.format(ofertado)}</strong></p>}
              {c.valorTotal != null && <p>{homologado ? 'Total homologado' : 'Total divulgado'} {moedaProposta.format(c.valorTotal)}</p>}
              {c.valorInicial != null && c.valorInicial !== c.valorUnitario && <p>Proposta inicial {moedaProposta.format(c.valorInicial)}</p>}
            </>}
          </div>
        </div>
      </details>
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
  return <>
    <PainelConcorrentes recolhido titulo="Licitantes do item" tipo="item" numero={federal.numero} lista={lista} carregando={carregando} tentarNovamente={tentarNovamente} />
    <DecisoesDoItem registros={decisoesDoEscopo(atas, 'item', federal.numeroPortal)} />
  </>
}

export function DecisoesDoItem({ registros }: { registros: DecisaoDoTermo[] }) {
  if (!registros.length) return null
  return <details className="mt-3 rounded-xl border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Decisões registradas no termo · {registros.length}</summary>
    <ol className="mt-3 space-y-2">
      {registros.map((e,i)=><li key={i} className="break-words border-l-2 pl-3">
        <p className="text-xs text-muted-foreground">{[e.data,e.documento].filter(Boolean).join(' · ')}</p>
        <p className="font-medium">{NOME_TIPO[e.situacao]} · {e.nome}</p>
        {e.motivo && <p className="text-muted-foreground">{e.motivo}</p>}
      </li>)}
    </ol>
  </details>
}

export function PainelConcorrentes({ tipo, numero, lista, carregando, tentarNovamente, avisoLista, titulo, recolhido = false }: { titulo?: string; tipo: 'item' | 'grupo' | 'lote'; numero: number; lista: Concorrente[]; carregando: boolean; tentarNovamente?: () => void; avisoLista?: string; recolhido?: boolean }) {
  const podeAbrirFicha = useAcessoFichaEmpresa()
  const [ordenarPreco, setOrdenarPreco] = useState(false)
  const podeOrdenar = tipo === 'item' && lista.length > 1 && lista.some(c => precoOfertado(c) !== null)
  const porPreco = ordenarPreco && podeOrdenar
  const visiveis = porPreco ? ordenarPorPrecoOfertado(lista) : lista
  const numerados = lista.filter(c => c.colocacao != null)
  const tituloPadrao = `${numerados.length ? 'Classificação dos concorrentes' : 'Licitantes identificados'} · ${tipo} ${numero}`
  const temDesclassificadas = lista.some(c => c.situacao === 'desclassificacao' && c.colocacao == null && (c.valorOfertado ?? c.valorUnitario) != null)
  const cobertura = avisoLista ?? (lista.some(c => c.fonte === 'portal' || c.origemColocacao === 'portal')
    ? 'Propostas registradas do Compras.gov.br; a fonte pode não informar todas as posições.'
    : lista.length
      ? lista.every(c => c.fonte === 'oficial' && c.origemColocacao == null)
        ? 'Resultados oficiais do PNCP. A ordem do resultado não é a posição na disputa.'
        : 'Lista parcial com os resultados e atas disponíveis. A posição aparece quando informada pela fonte.'
      : `Ainda não há classificação disponível para este ${tipo}. Isso não significa que não houve concorrentes.`)
  const corpo = <>
    {lista.length > numerados.length && <p className="mb-2 text-xs text-muted-foreground">{numerados.length ? 'Algumas colocações não foram confirmadas na fonte.' : 'Colocações não confirmadas na fonte. A ordem abaixo não é a classificação oficial.'}</p>}
    {temDesclassificadas && <p className="mb-2 text-xs text-muted-foreground">Desclassificadas sem colocação: menor preço ofertado primeiro. Não é classificação oficial.</p>}
    {podeOrdenar && <div className="mb-2 flex flex-wrap items-center gap-2">
      <Select aria-label={`Ordem das propostas do item ${numero}`} className="w-full sm:w-auto" value={porPreco ? 'preco' : 'classificacao'} onChange={e => setOrdenarPreco(e.currentTarget.value === 'preco')}>
        <option value="classificacao">Ordem padrão</option>
        <option value="preco">Menor preço ofertado</option>
      </Select>
      {porPreco && <p className="text-xs text-muted-foreground" role="status">Ordenação por preço unitário ofertado, não pela classificação oficial. Propostas sem preço informado aparecem no fim.</p>}
    </div>}
    {lista.length > 0 && <ol className="space-y-2">{visiveis.map((c) => <LinhaConcorrente key={c.chave} c={c} grupo={tipo !== 'item'} podeAbrirFicha={podeAbrirFicha} />)}</ol>}
    {carregando ? <p className="mt-2 text-muted-foreground" role="status">Consultando os dados e documentos da compra…</p>
      : tentarNovamente ? <p className="mt-2 text-muted-foreground" role="status">Não foi possível consultar todas as fontes agora. <button type="button" className="font-semibold text-primary underline" onClick={tentarNovamente}>Tentar novamente</button></p>
        : <p className="mt-2 text-muted-foreground">{cobertura}</p>}
  </>
  const cabecalho = <><Trophy className="h-4 w-4 shrink-0 text-amber-400" />{titulo ?? tituloPadrao}{lista.length > 0 && <span className="font-normal text-muted-foreground">· {lista.length} identificados</span>}</>
  // Recolhido: só o cabeçalho com a contagem; a lista e os avisos aparecem quando o usuário abre.
  if (recolhido) return <details className="group/painel mt-4 rounded-xl border text-sm">
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2.5 font-semibold hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
      {cabecalho}{carregando && !lista.length && <span className="font-normal text-muted-foreground">· consultando…</span>}
      <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open/painel:rotate-180" />
    </summary>
    <div className="border-t px-3 pb-3 pt-2">{corpo}</div>
  </details>
  return <section className="mt-4 text-sm">
    <h4 className="mb-2 flex items-center gap-2 font-semibold">{cabecalho}</h4>
    {corpo}
  </section>
}

export function ConcorrentesGrupo({ tipo, numero, membros, atas, carregando, tentarNovamente, abrir = false }: { tipo: 'grupo' | 'lote'; numero: number; membros: ItemCompraFederal[]; atas?: AtasCompra; carregando: boolean; tentarNovamente?: () => void; abrir?: boolean }) {
  const [escolha, setEscolha] = useState<boolean | null>(null)
  // Começa recolhido: o usuário abre o grupo que quiser ver.
  const aberto = escolha ?? abrir
  if (!membros.length) return null
  const grupo = { ...membros[0], numero, grupo: numero, marca: null, resultados: [], cancelados: [] }
  const { lista } = aberto ? concorrentesDoItem(grupo, membros, atas, 'grupo') : { lista: [] }
  let participantesDosItens = false
  if (aberto && !atas?.itens?.some((i) => doComprasGov(i.fonte) && i.tipo === 'grupo' && i.numero === numero && i.empresas.length > 0)) {
    const vistos = new Set(lista.map((c) => c.cnpj ?? c.nome))
    for (const membro of membros) for (const c of concorrentesDoItem(membro, membros, atas, 'item').lista) {
      const chave = c.cnpj ?? c.nome
      if (!chave || vistos.has(chave)) continue
      vistos.add(chave)
      participantesDosItens = true
      lista.push({ ...c, chave, situacao: 'participou', colocacao: null, ordemHomologacao: null, origemColocacao: undefined, marca: null, modelo: null, quantidade: null, motivo: null, valorUnitario: null, valorTotal: null, valorInicial: null })
    }
  }
  return <details open={aberto} onToggle={(e) => { if (e.currentTarget.open !== aberto) setEscolha(e.currentTarget.open) }} className="mb-2 rounded-xl border px-4 py-2.5">
    <summary className="cursor-pointer font-semibold">Classificação dos concorrentes · {tipo} {numero}</summary>
    {aberto && <PainelConcorrentes tipo={tipo} numero={numero} lista={lista} carregando={carregando} tentarNovamente={tentarNovamente}
      avisoLista={participantesDosItens ? `Lista parcial: inclui empresas identificadas nos itens, sem atribuir a elas uma posição no ${tipo}.` : undefined} />}
  </details>
}
