import { useAcessoFichaEmpresa } from '@/hooks/useAcessoFichaEmpresa'
import { Link } from 'react-router-dom'
import { ChevronDown, Users } from 'lucide-react'
import { Badge, Card, Carregando } from '@/components/ui'
import { ListaOcorrencias } from '@/components/OcorrenciasAta'
import { doComprasGov, NOME_TIPO, pesoFonte, type AtasCompra, type TipoOcorrencia } from '@/lib/atas'
import type { ColocacaoItem } from '@/lib/resultadosEdital'
import { apenasDigitos, formatarCnpj, formatarMoeda } from '@/lib/format'

export interface Vencedora { cnpj: string; nome: string | null; itens: number; valor: number }

type Situacao = { tipo: TipoOcorrencia; itens: string | null; motivo: string; oferta?: { tipo: 'item' | 'grupo'; numero: number; valor: number | null; marca: string | null; modelo: string | null } }

type Linha = {
  chave: string; cnpj: string | null; nome: string | null; itens: number; valor: number
  /** Melhor colocação publicada em um item (não define vitória). */
  classificada?: boolean; adjudicada?: boolean; participou?: boolean; colocacao: number | null; colocacoes: string[]; situacoes: Situacao[]
}
const COR_SITUACAO = { desclassificacao: 'vermelho', inabilitacao: 'amarelo', recusa: 'neutro', sem_proposta: 'neutro' } as const
// Ordem da lista: vencedoras, classificadas pela colocação, depois desclassificadas, inabilitadas, sem proposta e demais citadas.
const PESO: Record<TipoOcorrencia, number> = { recusa: 2, desclassificacao: 3, inabilitacao: 4, sem_proposta: 5 }
function peso(l: Linha) {
  if (l.colocacao) return 0
  if (l.itens > 0 || l.adjudicada) return 1
  return l.situacoes.length ? Math.min(...l.situacoes.map((s) => PESO[s.tipo])) : 6
}
const pt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })
const temMotivo = (s: string) => Boolean(s.trim()) && !/^Motivo não informado\b/i.test(s)
const termoDoItem = (s: Situacao) => /^(item|grupo|lote)\s+(\d+)\b/i.exec(s.itens ?? '')
const chaveSituacao = (s: Situacao) => {
  const m = termoDoItem(s)
  return m ? `${m[1].toLowerCase()}:${Number(m[2])}:${s.tipo}` : `${s.itens ?? ''}:${s.tipo}`
}
function registrarSituacao(l: Linha, nova: Situacao) {
  const mesma = l.situacoes.find(s => chaveSituacao(s) === chaveSituacao(nova) &&
    (s.motivo === nova.motivo || !temMotivo(s.motivo) || !temMotivo(nova.motivo)))
  if (!mesma) { l.situacoes.push(nova); return }
  if (!temMotivo(mesma.motivo) && temMotivo(nova.motivo)) mesma.motivo = nova.motivo
  if (!mesma.oferta && nova.oferta) { mesma.oferta = nova.oferta; mesma.itens = nova.itens }
}
const precoDaSituacao = (s: Situacao | undefined) => s?.oferta?.valor ?? Infinity
function compararOfertas(a: Situacao | undefined, b: Situacao | undefined) {
  if (!a?.oferta || !b?.oferta) return Number(!a?.oferta) - Number(!b?.oferta)
  // Valores só são comparáveis dentro do mesmo item ou grupo.
  return a.oferta.tipo.localeCompare(b.oferta.tipo) || a.oferta.numero - b.oferta.numero ||
    (precoDaSituacao(a) - precoDaSituacao(b) || 0)
}
const primeiraOferta = (l: Linha) => l.situacoes.filter(s => s.oferta).sort(compararOfertas)[0]
// Um selo só por empresa: quem venceu algum item fica "Vencedora"; as desclassificações dela aparecem por item no detalhe.
const ORDEM_SELO: TipoOcorrencia[] = ['desclassificacao', 'inabilitacao', 'recusa', 'sem_proposta']
const SELO_SITUACAO: Record<TipoOcorrencia, string> = { desclassificacao: 'Desclassificada', inabilitacao: 'Inabilitada', recusa: 'Proposta recusada', sem_proposta: NOME_TIPO.sem_proposta }
const CONTA_SITUACAO: Record<TipoOcorrencia, [string, string]> = {
  desclassificacao: ['desclassificação', 'desclassificações'], inabilitacao: ['inabilitação', 'inabilitações'],
  recusa: ['proposta recusada', 'propostas recusadas'], sem_proposta: ['sem proposta', 'sem proposta'],
}
function resumoDetalhes(l: Linha) {
  const partes: string[] = []
  const posicoes = l.colocacoes.length
  if (posicoes) partes.push(`${posicoes} ${posicoes === 1 ? 'posição' : 'posições'}`)
  for (const t of ORDEM_SELO) {
    const n = l.situacoes.filter((s) => s.tipo === t).length
    if (n) partes.push(`${n} ${CONTA_SITUACAO[t][n === 1 ? 0 : 1]}`)
  }
  return partes.join(' · ')
}
const so = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')

function SeloEmpresa({ l }: { l: Linha }) {
  if (l.itens > 0 || l.adjudicada) return <Badge cor="verde">Vencedora</Badge>
  const tipo = ORDEM_SELO.find((t) => l.situacoes.some((s) => s.tipo === t))
  if (tipo) return <Badge cor={COR_SITUACAO[tipo]}>{SELO_SITUACAO[tipo]}</Badge>
  return l.colocacao || l.classificada ? <Badge cor="azul">Classificada</Badge> : <Badge>{l.participou ? 'Participou' : 'Mencionada nos registros'}</Badge>
}

/** Empresas identificadas pelos dados e documentos já disponíveis para esta compra. */
export default function EmpresasDisputa({ vencedoras = [], colocacoes = [], atas, carregandoAtas = false, carregandoResultados = false, tentarNovamente }: {
  vencedoras?: Vencedora[]; colocacoes?: ColocacaoItem[]; atas?: AtasCompra; carregandoAtas?: boolean; carregandoResultados?: boolean; tentarNovamente?: () => void
}) {
  const podeAbrirFicha = useAcessoFichaEmpresa()
  const por = new Map<string, Linha>()
  const pegar = (cnpj: string, nome: string | null) => {
    cnpj = apenasDigitos(cnpj) || cnpj
    const l = por.get(cnpj) ?? { chave: cnpj, cnpj, nome, itens: 0, valor: 0, colocacao: null, colocacoes: [], situacoes: [] }
    l.nome ??= nome
    por.set(cnpj, l)
    return l
  }
  for (const v of vencedoras) { const l = pegar(v.cnpj, v.nome); l.itens += v.itens; l.valor += v.valor }
  // Resultados homologados por item: ordem 1 (ou única) é a vencedora; as demais são colocações do cadastro de reserva.
  const porItem = new Map<number, ColocacaoItem[]>()
  for (const c of colocacoes) porItem.set(c.item, [...(porItem.get(c.item) ?? []), c])
  for (const lista of porItem.values()) {
    for (const c of lista) {
      const ordem = c.ordem ?? (lista.length === 1 ? 1 : null)
      const l = pegar(c.cnpj, c.nome)
      if (ordem === 1 && !vencedoras.length) { l.itens++; l.valor += c.valorTotal ?? 0 }
      if (ordem && ordem > 1) l.colocacoes.push(`Reserva: ${ordem}ª ordem no resultado do item ${c.item}`)
    }
  }
  // Uma adjudicação explícita do portal confirma a empresa vencedora, mesmo sem resultado
  // PNCP na tela. Não somamos itens/valores entre portais sem o vínculo de numeração.
  const secoes = [...(atas?.itens ?? [])].sort((a, b) => pesoFonte(b.fonte) - pesoFonte(a.fonte))
  for (const i of secoes) {
    const origem = doComprasGov(i.fonte) ? ' do Compras.gov.br' : ''
    const rotulo = `${i.tipo === 'grupo' ? 'grupo' : 'item'} ${i.numero}${origem}`
    const itens = rotulo[0].toUpperCase() + rotulo.slice(1)
    for (const e of i.empresas) {
      const l = pegar(e.cnpj, e.nome)
      l.participou = true
      if (doComprasGov(i.fonte) && e.adjudicada === true) l.adjudicada = true
      if (e.situacao === 'classificada') l.classificada = true
      if (e.situacao === 'desclassificacao' || e.situacao === 'inabilitacao' || e.situacao === 'recusa') {
        const preco = e.valorOfertado ?? e.valor
        registrarSituacao(l, { tipo: e.situacao, itens, motivo: e.motivo ?? 'Motivo não informado.',
          oferta: doComprasGov(i.fonte) || i.fonte === 'termo-comprasgov'
            ? { tipo: i.tipo, numero: i.numero, valor: e.situacao === 'desclassificacao' && preco != null && Number.isFinite(preco) && preco > 0 ? preco : null, marca: e.marca ?? null, modelo: e.modelo ?? null } : undefined })
      }
      if (typeof e.colocacao === 'number' && Number.isSafeInteger(e.colocacao) && e.colocacao > 0) {
        l.colocacao = Math.min(l.colocacao ?? e.colocacao, e.colocacao)
        const texto = `${e.colocacao}º no ${rotulo}`
        if (!l.colocacoes.includes(texto)) l.colocacoes.push(texto)
      }
    }
  }
  for (const p of atas?.participantes ?? []) {
    const l = pegar(p.cnpj, p.nome)
    if (p.colocacao && !l.colocacao) l.colocacao = p.colocacao
    for (const s of p.situacoes ?? []) registrarSituacao(l, { ...s })
  }
  // Ocorrências da ata cuja empresa não tem CNPJ no texto: entram pelo nome, para nenhuma desclassificada sumir.
  const nomes = [...por.values()].map((l) => so(l.nome ?? ''))
  for (const o of atas?.ocorrencias ?? []) {
    if (!o.empresa) continue
    if (o.cnpj && por.has(apenasDigitos(o.cnpj))) { registrarSituacao(por.get(apenasDigitos(o.cnpj))!, { ...o }); continue }
    const chave = so(o.empresa)
    if (chave.length < 5 || nomes.some((n) => n && (n.includes(chave) || chave.includes(n)))) continue
    const l = por.get(`nome:${chave}`) ?? { chave: `nome:${chave}`, cnpj: o.cnpj, nome: o.empresa, itens: 0, valor: 0, colocacao: null, colocacoes: [], situacoes: [] }
    registrarSituacao(l, { tipo: o.tipo, itens: o.itens, motivo: o.motivo })
    por.set(l.chave, l)
  }
  const ordenaveis = [...por.values()].map(l => ({ ...l, ofertaOrdem: primeiraOferta(l) }))
  const linhas = ordenaveis.sort((a, b) => peso(a) - peso(b) || (a.colocacao ?? Infinity) - (b.colocacao ?? Infinity) ||
    compararOfertas(a.ofertaOrdem, b.ofertaOrdem) || b.valor - a.valor)
  const temOfertas = linhas.some(l => l.ofertaOrdem?.oferta?.valor != null)
  const lidos = [...new Map((atas?.documentos ?? []).filter(d => d.lido && d.url).map(d => [d.url, d])).values()]
  const soHomologados = !(atas?.itens?.some(i => i.empresas.length) || atas?.participantes?.length || atas?.ocorrencias?.some(o => o.empresa))
  const contagem = { vencedoras: linhas.filter((l) => l.itens > 0 || l.adjudicada).length, fora: linhas.filter((l) => l.situacoes.length && !l.itens && !l.adjudicada).length }

  return (
    <Card id="empresas-identificadas" className="mb-5 min-w-0 scroll-mt-24 p-3 sm:p-5">
      <h2 className="mb-1 flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-sky-400" />Empresas identificadas na compra</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        {linhas.length ? `${linhas.length} ${linhas.length === 1 ? 'empresa' : 'empresas'} · ${contagem.vencedoras} com item vencido · ${contagem.fora} desclassificadas, inabilitadas ou sem proposta. ` : ''}
        {podeAbrirFicha && linhas.some(l => l.cnpj && /^\d{14}$/.test(l.cnpj)) && 'Selecione uma empresa com CNPJ para abrir a análise dela.'}
      </p>
      {temOfertas && <p className="mb-2 text-xs text-muted-foreground">Desclassificadas sem colocação: menor preço ofertado primeiro, dentro de cada item ou grupo. Isso não altera a classificação oficial.</p>}
      {linhas.length > 0 && (
        <ol className="divide-y">
          {linhas.map((l) => (
            <li key={l.chave} className="flex min-w-0 gap-2 py-2.5 text-sm sm:gap-3">
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${l.colocacao === 1 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`} title={l.colocacao ? `Melhor colocação publicada: ${l.colocacao}º` : 'Colocação não publicada'}>
                {l.colocacao ? `${l.colocacao}º` : '–'}
              </span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 w-full sm:flex-1">
                    {podeAbrirFicha && l.cnpj && /^\d{14}$/.test(l.cnpj) ? <Link to={`/app/analise-empresas/${l.cnpj}`} className="font-semibold text-sky-700 hover:underline dark:text-sky-300">{l.nome ?? `CNPJ ${formatarCnpj(l.cnpj)}`}</Link> : <span className="font-semibold">{l.nome ?? (l.cnpj ? `CNPJ ${formatarCnpj(l.cnpj)}` : 'Empresa não identificada')}</span>}
                    <span className="block text-xs text-muted-foreground">{l.cnpj ? `CNPJ ${formatarCnpj(l.cnpj)}` : 'CNPJ não informado na ata'}</span>
                  </span>
                  <SeloEmpresa l={l} />
                  {l.valor > 0 && <span className="font-semibold tabular-nums">{formatarMoeda(l.valor)}</span>}
                </span>
                {(l.colocacoes.length > 0 || l.situacoes.length > 0) && <details className="group mt-1 text-xs text-muted-foreground">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-semibold text-sky-700 hover:underline dark:text-sky-300 [&::-webkit-details-marker]:hidden">
                    Ver detalhes · {resumoDetalhes(l)}
                    <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="mt-1.5 space-y-1.5 border-l-2 pl-3">
                    {l.colocacoes.length > 0 && <p>Posições e resultados: {l.colocacoes.join(', ')}</p>}
                    {l.situacoes.map((s, i) => <div key={i} className="space-y-0.5">
                      <p><Badge cor={COR_SITUACAO[s.tipo]}>{SELO_SITUACAO[s.tipo]}</Badge> {s.itens ? `${s.itens}: ` : ''}{s.motivo}</p>
                      {s.oferta && <p>
                        {s.oferta.valor != null && <><strong>Preço ofertado:</strong> {pt.format(s.oferta.valor)}{s.oferta.tipo === 'item' ? ' / un.' : ' (grupo)'} · </>}
                        <strong>Marca:</strong> {s.oferta.marca ?? 'Não informada'} · <strong>Modelo:</strong> {s.oferta.modelo ?? 'Não informado'}
                      </p>}
                    </div>)}
                  </div>
                </details>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {carregandoResultados && <div className="mt-3"><Carregando texto="Buscando vencedores e colocações homologadas…" /></div>}
      {carregandoAtas && <div className="mt-3"><Carregando texto="Consultando os dados e documentos desta compra…" /></div>}
      {tentarNovamente && <p className="mt-3 text-sm">Não foi possível consultar todos os dados. <button type="button" className="font-semibold text-primary underline" onClick={tentarNovamente}>Tentar novamente</button></p>}
      {linhas.length > 0 ? <p className="mt-3 text-xs text-muted-foreground">{soHomologados
        ? 'Resultados homologados divulgados. Esta não é a lista completa de concorrentes.'
        : 'Lista parcial baseada nos resultados, propostas registradas e documentos disponíveis no LicitaForce.'}</p>
        : !carregandoAtas && !carregandoResultados && !tentarNovamente && <p className="text-sm text-muted-foreground">Ainda não há empresas identificadas nos dados disponíveis para esta compra. Isso não significa que não houve concorrentes.</p>}
      {lidos.length > 0 && <p className="mt-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">Documentos lidos: {lidos.map((d, i) => <span key={d.url}>{i > 0 && ', '}<a href={d.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{d.titulo}</a></span>)}. Confira os documentos originais.</p>}
      {!!atas?.ocorrencias.length && <details className="mt-4"><summary className="cursor-pointer text-sm font-semibold">Trechos da ata ({atas.ocorrencias.length})</summary><div className="mt-2"><ListaOcorrencias ocorrencias={atas.ocorrencias} /></div></details>}

    </Card>
  )
}
