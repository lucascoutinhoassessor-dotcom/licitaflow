// Curva ABC dos itens de um processo: ordena os itens pelo valor total e separa os que concentram o dinheiro.
// Classe A: itens que somam os primeiros 80% do valor · B: os próximos 15% · C: os 5% restantes.
// Serve para focar a cotação, a negociação com fornecedores e os lances nos itens que decidem o resultado.

export type Classe = 'A' | 'B' | 'C'
export type BaseAbc = 'orgao' | 'proposta' | 'mercado'

export const BASES_ABC: Record<BaseAbc, string> = {
  orgao: 'Valor estimado do órgão',
  proposta: 'Sua proposta',
  mercado: 'Preço de mercado (mediana)',
}

export interface ItemAbc {
  id: string
  numero_item: number | null
  lote: string | null
  descricao: string
  unidade: string | null
  quantidade: number
  valor_ref_unit: number | null
  preco_proposto_unit?: number | null
  mercado?: { mediana?: number | null } | null
}

export interface LinhaAbc {
  item: ItemAbc
  posicao: number
  unitario: number
  total: number
  pct: number
  acumulado: number
  classe: Classe
}

export interface ResumoClasse { classe: Classe; itens: number; pctItens: number; valor: number; pctValor: number }

export interface CurvaAbc { base: BaseAbc; linhas: LinhaAbc[]; semValor: ItemAbc[]; total: number; resumo: ResumoClasse[] }

export const LIMITE_A = 80
export const LIMITE_B = 95

export function unitarioDaBase(i: ItemAbc, base: BaseAbc): number | null {
  const v = base === 'orgao' ? i.valor_ref_unit : base === 'proposta' ? i.preco_proposto_unit : i.mercado?.mediana
  return v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null
}

/** Base com mais itens valorados, na ordem órgão → proposta → mercado. */
export function melhorBase(itens: ItemAbc[]): BaseAbc {
  let melhor: BaseAbc = 'orgao', n = -1
  for (const b of ['orgao', 'proposta', 'mercado'] as BaseAbc[]) {
    const c = itens.filter((i) => unitarioDaBase(i, b) != null && Number(i.quantidade) > 0).length
    if (c > n) { melhor = b; n = c }
  }
  return melhor
}

export function curvaAbc(itens: ItemAbc[], base: BaseAbc): CurvaAbc {
  const valorados: { item: ItemAbc; unitario: number; total: number }[] = []
  const semValor: ItemAbc[] = []
  for (const item of itens) {
    const unitario = unitarioDaBase(item, base)
    const qtd = Number(item.quantidade)
    if (unitario == null || !(qtd > 0)) semValor.push(item)
    else valorados.push({ item, unitario, total: unitario * qtd })
  }
  valorados.sort((a, b) => b.total - a.total || (a.item.numero_item ?? 0) - (b.item.numero_item ?? 0))
  const total = valorados.reduce((s, v) => s + v.total, 0)
  let antes = 0
  const linhas = valorados.map((v, i) => {
    const pct = total ? (v.total / total) * 100 : 0
    // O item que cruza a fronteira fica na classe de cima: é ele que completa os 80% (ou 95%).
    const classe: Classe = antes < LIMITE_A ? 'A' : antes < LIMITE_B ? 'B' : 'C'
    antes += pct
    return { item: v.item, posicao: i + 1, unitario: v.unitario, total: v.total, pct, acumulado: Math.min(antes, 100), classe }
  })
  const resumo = (['A', 'B', 'C'] as Classe[]).map((classe) => {
    const l = linhas.filter((x) => x.classe === classe)
    const valor = l.reduce((s, x) => s + x.total, 0)
    return { classe, itens: l.length, pctItens: linhas.length ? (l.length / linhas.length) * 100 : 0, valor, pctValor: total ? (valor / total) * 100 : 0 }
  })
  return { base, linhas, semValor, total, resumo }
}

const num = (v: number | null | undefined, casas = 2) => (v == null ? '' : v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }))
const campo = (s: string | number | null | undefined) => {
  let t = String(s ?? '').replace(/\r?\n/g, ' ')
  if (/^[=+\-@\t]/.test(t)) t = `'${t}` // evita fórmula ao abrir no Excel
  return /[";]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

/** Planilha da curva ABC em CSV (";" e vírgula decimal: abre direto no Excel em português). */
export function planilhaCurvaAbc(cab: { processo: string; orgao: string | null }, c: CurvaAbc): string {
  const saida = [
    `CURVA ABC DOS ITENS;${campo(cab.processo)}`,
    ...(cab.orgao ? [`Órgão;${campo(cab.orgao)}`] : []),
    `Base de valor;${BASES_ABC[c.base]}`,
    `Regra;Classe A até ${LIMITE_A}% do valor acumulado · B até ${LIMITE_B}% · C o restante`,
    '',
    'Classe;Itens;% dos itens;Valor (R$);% do valor',
    ...c.resumo.map((r) => [r.classe, r.itens, num(r.pctItens, 1), num(r.valor), num(r.pctValor, 1)].join(';')),
    ['Total', c.linhas.length, c.linhas.length ? '100,0' : '', num(c.total), c.total ? '100,0' : ''].join(';'),
    '',
    'Posição;Classe;Item;Lote;Descrição;Unidade;Quantidade;Valor unitário (R$);Valor total (R$);% do total;% acumulado',
    ...c.linhas.map((l) => [l.posicao, l.classe, l.item.numero_item ?? '', campo(l.item.lote), campo(l.item.descricao), campo(l.item.unidade),
      num(Number(l.item.quantidade), Number(l.item.quantidade) % 1 ? 4 : 0), num(l.unitario), num(l.total), num(l.pct, 2), num(l.acumulado, 2)].join(';')),
    ...(c.semValor.length ? ['', `Itens sem valor na base escolhida (${c.semValor.length})`, ...c.semValor.map((i) => ['', '', i.numero_item ?? '', campo(i.lote), campo(i.descricao), campo(i.unidade), num(Number(i.quantidade), Number(i.quantidade) % 1 ? 4 : 0)].join(';'))] : []),
  ]
  return '﻿' + saida.join('\r\n')
}
