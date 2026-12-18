import { doComprasGov, pesoFonte, type AtasCompra, type DecisaoDoTermo, type TipoOcorrencia } from './atas'
import type { ItemCompraFederal } from './compraFederal'
import { apenasDigitos } from './format'

// Todas as empresas que disputaram um item (ou o grupo/lote dele), juntando:
// - resultados homologados (vencedora e cadastro de reserva, com colocação e valores);
// - resultados cancelados (com o motivo publicado);
// - desclassificadas, inabilitadas, recusadas e sem proposta lidas nas atas do PNCP, quando a ata cita o item ou o grupo;
// - empresas por item lidas no termo de julgamento enviado pelo usuário (valor, situação e motivo de cada uma);
// - todas as propostas de cada item capturadas no Compras.gov.br pelo botão favorito (fonte 'portal', a mais completa);
// - demais empresas citadas na ata, que só se ligam ao item quando a compra tem um item (ou um grupo) só.

export type SituacaoConcorrente = 'vencedora' | 'homologada' | 'classificada' | 'cancelado' | TipoOcorrencia | 'participou'

export interface Concorrente {
  chave: string; cnpj: string | null; nome: string | null; porte: string | null; meEpp: boolean
  colocacao: number | null; ordemHomologacao?: number | null; origemColocacao?: 'ata' | 'portal'; valorUnitario: number | null; valorOfertado?: number | null; valorTotal: number | null
  situacao: SituacaoConcorrente; motivo: string | null; fonte: 'oficial' | 'ata' | 'portal' | 'historico'
  marca?: string | null; modelo?: string | null; uf?: string | null; valorInicial?: number | null; quantidade?: number | null
}

/** "Itens 1, 3 a 5" → { tipo: 'item', numeros: {1,3,4,5} }. Lote e grupo viram 'grupo'. */
export function numerosCitados(texto: string | null): { tipo: 'item' | 'grupo'; numeros: Set<number> } | null {
  if (!texto) return null
  const m = /^(ite(?:m|ns)|lotes?|grupos?)\s+(.+)$/i.exec(texto.trim())
  if (!m) return null
  const numeros = new Set<number>()
  for (const parte of m[2].split(/\s*(?:,|\be\b)\s*/)) {
    const faixa = /^(\d{1,4})\s*(?:a|-|até)\s*(\d{1,4})$/i.exec(parte.trim())
    if (faixa) {
      const [a, b] = [Number(faixa[1]), Number(faixa[2])]
      if (b >= a && b - a <= 500) for (let n = a; n <= b; n++) numeros.add(n)
    } else if (/^\d{1,4}$/.test(parte.trim())) numeros.add(Number(parte))
  }
  return numeros.size ? { tipo: /^ite/i.test(m[1]) ? 'item' : 'grupo', numeros } : null
}

/** A ocorrência fala deste item? Pelo número do item ou do grupo/lote; sem indicação, só se a compra tem um item/grupo. */
function citaItem(itens: string | null, item: ItemCompraFederal, unico: boolean): boolean | null {
  const c = numerosCitados(itens)
  if (!c) return unico ? true : null
  if (c.tipo === 'item') return c.numeros.has(item.numero)
  return item.grupo != null && item.grupo > 0 ? c.numeros.has(item.grupo) : unico
}

const so = (s: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const posicaoValida = (n: unknown): number | null => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null
const PRIORIDADE: Record<SituacaoConcorrente, number> = { vencedora: 0, homologada: 1, classificada: 1, recusa: 2, desclassificacao: 3, inabilitacao: 4, cancelado: 5, sem_proposta: 6, participou: 7 }

/** Somente para listas do mesmo item ou grupo, nunca como substituto da colocação. */
export function compararConcorrentesDoItem(a: Concorrente, b: Concorrente) {
  const ordenarPreco = a.situacao === 'desclassificacao' && b.situacao === 'desclassificacao'
  const preco = (c: Concorrente) => (ordenarPreco ? c.valorOfertado ?? c.valorUnitario : c.valorUnitario) ?? Infinity
  return (a.colocacao ?? Infinity) - (b.colocacao ?? Infinity) || PRIORIDADE[a.situacao] - PRIORIDADE[b.situacao] ||
    (a.ordemHomologacao ?? Infinity) - (b.ordemHomologacao ?? Infinity) || preco(a) - preco(b) || 0
}


/**
 * A ordem publicada da disputa vem da proposta/ata, nunca da posição no resultado PNCP.
 * Sem posição de disputa, o resultado homologado e sua ordem são dados separados. `semItem` são empresas da ata que não dá para ligar ao item.
 */
export function concorrentesDoItem(item: ItemCompraFederal, todos: ItemCompraFederal[], atas?: AtasCompra | null, escopo?: 'item' | 'grupo'): { lista: Concorrente[]; semItem: Concorrente[] } {
  const grupos = new Set(todos.map((i) => (i.grupo && i.grupo > 0 ? `g${i.grupo}` : `i${i.numero}`)))
  const unico = escopo === 'item' ? todos.length <= 1 : grupos.size <= 1
  const lista: Concorrente[] = []
  // Mesmo CNPJ; sem CNPJ de um dos lados, nome contido no outro (a ata costuma abreviar a razão social).
  const mesmoNome = (a: string | null, b: string | null) => { const [x, y] = [so(a), so(b)]; return x.length >= 5 && y.length >= 5 && (x.includes(y) || y.includes(x)) }
  const achar = (cnpj: string | null, nome: string | null) => {
    const id = cnpj ? apenasDigitos(cnpj) : null
    const exato = id && lista.find(c => c.cnpj && apenasDigitos(c.cnpj) === id)
    if (exato) return exato
    const peloNome = lista.filter(c => (!id || !c.cnpj) && mesmoNome(c.nome, nome))
    return peloNome.length === 1 ? peloNome[0] : undefined
  }

  item.resultados.forEach((r, i) => {
    const ordem = Number(r.ordem)
    const ordemHomologacao = posicaoValida(ordem)
    const vencedora = ordemHomologacao === 1 || (ordemHomologacao == null && item.resultados.length === 1)
    lista.push({ chave: `r${i}`, cnpj: r.cnpj, nome: r.fornecedor, porte: r.porte, meEpp: r.meEpp, colocacao: null, ordemHomologacao, valorUnitario: r.valorUnitario, valorTotal: r.valorTotal, situacao: vencedora ? 'vencedora' : ordemHomologacao == null ? 'homologada' : 'classificada', motivo: null, fonte: 'oficial', uf: r.uf, marca: vencedora ? item.marca : null })
  })
  ;(item.cancelados ?? []).forEach((r, i) => {
    if (achar(r.cnpj, r.fornecedor)) return
    lista.push({ chave: `c${i}`, cnpj: r.cnpj, nome: r.fornecedor, porte: r.porte, meEpp: r.meEpp, colocacao: null, valorUnitario: r.valorUnitario, valorTotal: r.valorTotal, situacao: 'cancelado', motivo: r.motivoCancelamento ?? null, fonte: 'oficial' })
  })

  const semItem: Concorrente[] = []
  const vistosSemItem = new Set<string>(), deOutroItem = new Set<string>()
  const juntar = (cnpj: string | null, nome: string | null, tipo: TipoOcorrencia, itens: string | null, motivo: string, colocacao: number | null = null) => {
    if (escopo === 'grupo' && numerosCitados(itens)?.tipo !== 'grupo') return
    if (escopo === 'item' && numerosCitados(itens)?.tipo === 'grupo') return
    const cita = citaItem(itens, item, unico)
    if (cita === false) { if (cnpj) deOutroItem.add(cnpj); return }
    if (cita === null) {
      const k = cnpj ?? so(nome)
      if (k && !vistosSemItem.has(k)) { vistosSemItem.add(k); semItem.push({ chave: `s${k}`, cnpj, nome, porte: null, meEpp: false, colocacao: null, valorUnitario: null, valorTotal: null, situacao: tipo, motivo, fonte: 'ata' }) }
      return
    }
    const atual = achar(cnpj, nome)
    if (atual) {
      // O resultado oficial vale mais que a leitura da ata (a empresa pode ter caído em outra fase e voltado no recurso).
      if (atual.fonte === 'oficial' || atual.fonte === 'portal') return
      if (PRIORIDADE[tipo] < PRIORIDADE[atual.situacao]) atual.situacao = tipo
      atual.motivo ??= motivo
      return
    }
    lista.push({ chave: `a${lista.length}`, cnpj, nome, porte: null, meEpp: false, colocacao, valorUnitario: null, valorTotal: null, situacao: tipo, motivo, fonte: 'ata' })
  }

  // O termo e o portal podem registrar propostas do próprio item ou grupo mesmo sem preço.
  // Propostas do portal primeiro: são o registro oficial da disputa, e a leitura de PDF só completa o que faltar.
  const secoes = [...(atas?.itens ?? [])].sort((a, b) => pesoFonte(b.fonte) - pesoFonte(a.fonte))
  for (const sec of secoes) {
    const portal = doComprasGov(sec.fonte)
    const doItem = sec.tipo === 'item'
      ? escopo !== 'grupo' && sec.numero === (portal || sec.fonte === 'termo-comprasgov' ? item.numeroPortal ?? item.numero : item.numero)
      : escopo !== 'item' && sec.numero === item.grupo
    for (const e of sec.empresas) {
      if (!doItem) { deOutroItem.add(e.cnpj); continue }
      const atual = achar(e.cnpj, e.nome)
      if (atual) {
        atual.cnpj ??= e.cnpj
        atual.nome ??= e.nome
        atual.marca ??= e.marca
        atual.modelo ??= e.modelo
        atual.uf ??= e.uf
        atual.quantidade ??= e.quantidade
        const situacao = portal && e.adjudicada ? 'vencedora' : e.situacao
        const posicao = posicaoValida(e.colocacao)
        const mesmaSituacao = atual.situacao === situacao
        if (posicao != null && (portal || mesmaSituacao) && (atual.colocacao == null || (portal && atual.origemColocacao !== 'portal'))) {
          atual.colocacao = posicao
          atual.origemColocacao = portal ? 'portal' : 'ata'
        }
        // Valores e motivo precisam vir da mesma situação. A posição explícita da
        // proposta oficial é uma informação separada do resultado homologado.
        if (mesmaSituacao) {
          atual.valorOfertado ??= e.valorOfertado
          atual.valorInicial ??= e.valorInicial
          atual.valorUnitario ??= e.valor
          atual.valorTotal ??= e.valorTotal ?? null
          atual.motivo ??= e.motivo
        } else if (atual.fonte === 'ata' && situacao !== 'participou' && situacao !== 'classificada' && PRIORIDADE[situacao] > PRIORIDADE[atual.situacao]) {
          atual.situacao = situacao
          atual.motivo = e.motivo
          atual.valorInicial = e.valorInicial ?? null
          atual.colocacao = posicao
          atual.origemColocacao = posicao == null ? undefined : 'ata'
          atual.valorUnitario = e.valor ?? null
          atual.valorOfertado = e.valorOfertado
          atual.valorTotal = e.valorTotal ?? null
        }
        continue
      }
      lista.push({ chave: `t${lista.length}`, cnpj: e.cnpj, nome: e.nome, porte: portal && e.meEpp ? 'ME/EPP' : null, meEpp: false, colocacao: posicaoValida(e.colocacao), origemColocacao: posicaoValida(e.colocacao) == null ? undefined : portal ? 'portal' : 'ata', valorUnitario: e.valor, valorOfertado: e.valorOfertado, valorTotal: e.valorTotal ?? null, situacao: portal && e.adjudicada ? 'vencedora' : e.situacao, motivo: e.motivo, fonte: portal ? 'portal' : 'ata', marca: e.marca, modelo: e.modelo, uf: e.uf, valorInicial: e.valorInicial, quantidade: e.quantidade })
    }
  }
  for (const c of lista) if (c.cnpj) deOutroItem.delete(c.cnpj)

  for (const d of decisoesDoEscopo(atas, escopo === 'grupo' ? 'grupo' : 'item', escopo === 'grupo' ? item.grupo : item.numeroPortal)) {
    const rotulo = escopo === 'grupo' ? `Grupo ${item.grupo}` : `Item ${item.numero}`
    juntar(d.cnpj, d.nome, d.situacao, rotulo, d.motivo ?? 'Motivo não informado no termo.')
  }
  for (const p of atas?.participantes ?? []) for (const s of p.situacoes ?? []) juntar(p.cnpj, p.nome, s.tipo, s.itens, s.motivo)
  for (const o of atas?.ocorrencias ?? []) if (o.empresa || o.cnpj) juntar(o.cnpj, o.empresa, o.tipo, o.itens, o.motivo)

  // Demais citadas na ata, sem situação: concorrentes do item só quando a compra tem um item/grupo.
  for (const p of atas?.participantes ?? []) {
    if (escopo === 'grupo') break
    if (achar(p.cnpj, p.nome) || vistosSemItem.has(p.cnpj) || deOutroItem.has(p.cnpj)) continue
    const c: Concorrente = { chave: `p${p.cnpj}`, cnpj: p.cnpj, nome: p.nome, porte: null, meEpp: false, colocacao: unico ? p.colocacao ?? null : null, valorUnitario: null, valorTotal: null, situacao: unico && p.colocacao ? 'classificada' : 'participou', motivo: null, fonte: 'ata' }
    if (unico) lista.push(c)
    else { vistosSemItem.add(p.cnpj); semItem.push(c) }
  }

  lista.sort(compararConcorrentesDoItem)
  return { lista, semItem }
}


/** Permite propostas do portal somente com o número oficial do item ou grupo da compra confirmada. */
export function atasComItensDoPortalConfirmados(
  atas: AtasCompra | undefined, compraConfirmada: boolean,
  numeros: Iterable<number>, grupos: Iterable<number>,
) {
  if (!atas) return undefined
  const itensPortal = new Set(numeros), gruposPortal = new Set(grupos)
  return {
    ...atas,
    itens: atas.itens?.filter(i => !doComprasGov(i.fonte) ||
      (compraConfirmada && (i.tipo === 'item' ? itensPortal : gruposPortal).has(i.numero))),
  }
}


function chaveTempo(data: string | null) {
  const p = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}:\d{2}:\d{2})$/.exec(data ?? '')
  return p ? p[3]+p[2]+p[1]+p[4] : '9999'
}

/** Decisões datadas do termo do Compras.gov; usa o número do portal, não o sequencial PNCP. */
export function decisoesDoEscopo(atas: AtasCompra | undefined, tipo: 'item' | 'grupo', numero: number | null | undefined) {
  if (!numero || numero < 1) return []
  const porChave = new Map<string,DecisaoDoTermo>()
  for (const evento of atas?.decisoes ?? []) {
    if (evento.tipo !== tipo || evento.numero !== numero) continue
    const k = [evento.cnpj,evento.situacao,evento.data,evento.motivo].join('|')
    if (!porChave.has(k)) porChave.set(k,evento)
  }
  return [...porChave.values()].sort((a,b)=>chaveTempo(a.data).localeCompare(chaveTempo(b.data)))
}
