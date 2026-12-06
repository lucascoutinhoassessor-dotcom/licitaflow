import type { ItemCompra } from './filtrosOportunidades'
import type { EstatisticaUnidade } from './precos'

/** Preço de mercado guardado no item (Painel de Preços, últimos 12 meses). */
export interface MercadoItem {
  unidade: string; n: number; minimo: number; maximo: number; media: number; mediana: number
  consultado_em: string; outra_unidade?: boolean
  /** Base da comparação: o código exato do item no catálogo (CATMAT/CATSER, informado no edital) ou a família (PDM). */
  base?: 'item_exato' | 'familia'; codigo_item?: number | null
  /** Marcas e fornecedores mais frequentes na amostra. */
  marcas?: { nome: string; n: number }[]; fornecedores?: { nome: string; n: number }[]
  metodo?:string;amostra?:number;excluidos?:number;incompleto?:boolean;catalogo_nome?:string;periodo?:{de:string;ate:string};q1?:number;q3?:number;dispersao?:number;evidencias?:import('./estudoPrecos').EvidenciaPreco[];avisos?:string[]
  /** Estudo ponderado (v2): preço de referência que pesa aderência, recência, quantidade parecida e mesma UF do órgão. */
  referencia?: number; p25?: number; p75?: number
  recortes?: Partial<Record<'uf' | 'quantidade' | 'recentes', import('./estudoPrecos').RecortePreco>>
  confianca?: 'alta' | 'media' | 'baixa'; aderencia_media?: number
  /** Compras fora do estudo: medida diferente da do item, ou descrição pouco parecida quando havia compras melhores. */
  divergentes?: number; menos_aderentes?: number
  /** Preço e peso de cada compra da amostra: base da chance de vencer em cada preço. */
  distribuicao?: [number, number][]
}

const PALAVRAS_VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'com', 'sem', 'a', 'o', 'as', 'os', 'tipo', 'tamanho', 'modelo',
  'aquisicao', 'contratacao', 'fornecimento', 'servico', 'servicos', 'material', 'unidade', 'cor', 'medindo', 'aproximadamente', 'minimo', 'maximo', 'ref', 'marca'])
const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** "UNIDADE (UN)" → "UN"; "Metro" → "M"; "caixa com 10" → "CX". Só para comparar unidades. */
export function unidadeCurta(u: string | null | undefined): string {
  const t = sem(String(u ?? '')).trim()
  const sigla = /\(([a-z0-9]{1,6})\)/.exec(t)?.[1]
  const base = sigla ?? t
  const mapa: Record<string, string> = { unidade: 'UN', unidades: 'UN', und: 'UN', unid: 'UN', un: 'UN', und_: 'UN', peca: 'UN', pecas: 'UN', pc: 'UN', pca: 'UN', pç: 'UN', metro: 'M', metros: 'M', m: 'M', mt: 'M', mts: 'M',
    caixa: 'CX', cx: 'CX', pacote: 'PCT', pct: 'PCT', pc_: 'PCT', resma: 'RESMA', rsm: 'RESMA', litro: 'L', litros: 'L', l: 'L', lt: 'L', quilograma: 'KG', quilo: 'KG', kg: 'KG', par: 'PAR', pr: 'PAR', rolo: 'RL', rl: 'RL',
    frasco: 'FR', fr: 'FR', fra: 'FR', fco: 'FR', frascoampola: 'FR', fram: 'FR', galao: 'GL', gl: 'GL', servico: 'SV', sv: 'SV', mes: 'MES', meses: 'MES', hora: 'H', horas: 'H', h: 'H', hr: 'H', diaria: 'DIA', dia: 'DIA',
    bobina: 'BOB', bob: 'BOB', ampola: 'AMP', amp: 'AMP', am: 'AMP', comprimido: 'COMP', comp: 'COMP', cp: 'COMP', cpr: 'COMP', capsula: 'CAPS', caps: 'CAPS', cap: 'CAPS',
    tubo: 'TB', tb: 'TB', bisnaga: 'BG', bg: 'BG', kit: 'KIT', kt: 'KIT', conjunto: 'CJ', cj: 'CJ', jogo: 'JG', jg: 'JG', envelope: 'ENV', env: 'ENV', saco: 'SC', sc: 'SC', sache: 'SACHE',
    fardo: 'FD', fd: 'FD', lata: 'LT', pote: 'PT', pt: 'PT', milheiro: 'MIL', mil: 'MIL', cento: 'CENTO', cto: 'CENTO', duzia: 'DZ', dz: 'DZ', grama: 'G', g: 'G', gr: 'G', mililitro: 'ML', ml: 'ML',
    tonelada: 'T', t: 'T', ton: 'T', bloco: 'BL', bl: 'BL', cartela: 'CART', blister: 'BLT', seringa: 'SER', bolsa: 'BOLSA', refil: 'REFIL', folha: 'FL', fl: 'FL', fls: 'FL', barra: 'BR', vidro: 'VD', bombona: 'BB', balde: 'BD', carga: 'CARGA',
    m2: 'M2', 'm²': 'M2', m3: 'M3', 'm³': 'M3', km: 'KM', unidadeinternacional: 'UI', ui: 'UI', dose: 'DOSE', teste: 'TESTE', licenca: 'LICENCA', ano: 'ANO', semana: 'SEMANA', minuto: 'MIN' }
  const junto = base.replace(/[\s-]+/g, '')
  if (/^metros? quadrados?$/.test(base)) return 'M2'
  if (/^metros? cubicos?$/.test(base)) return 'M3'
  const primeira = base.split(/[\s/,-]+/)[0] ?? ''
  return mapa[base] ?? mapa[junto] ?? mapa[primeira] ?? base.toUpperCase().slice(0, 12)
}

/** Conteúdo da embalagem escrito na unidade do item: "BOBINA 5000" → 5000; "CAIXA C/ 100" → 100; "UN" → null. */
export function capacidadeDaUnidade(u: string | null | undefined): number | null {
  const m = /(\d{1,7}(?:[.,]\d+)?)/.exec(String(u ?? ''))
  if (!m) return null
  const n = Number(m[1].replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Termo para procurar o item no catálogo: as primeiras palavras que dizem o que é (sem medidas e detalhes). */
export function termoDeBusca(descricao: string, palavras = 3): string {
  const antes = descricao.split(/[,;:(]|\s-\s/)[0] ?? descricao
  return sem(antes).replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter((p) => p.length >= 3 && !PALAVRAS_VAZIAS.has(p)).slice(0, palavras).join(' ')
}

/** Linha de processo_itens a partir de um item do edital no PNCP. */
export function itemDoEdital(i: ItemCompra) {
  const lote = i.numeroLote ?? i.lote ?? i.numeroGrupo ?? i.grupo
  return {
    numero_item: i.numeroItem,
    lote: lote != null && String(lote) !== '0' ? String(lote) : null,
    descricao: String(i.descricao ?? `Item ${i.numeroItem}`).replace(/\s+/g, ' ').trim().slice(0, 4000),
    unidade: i.unidadeMedida ? unidadeCurta(i.unidadeMedida) : null,
    quantidade: Number(i.quantidade) > 0 ? Number(i.quantidade) : 1,
    valor_ref_unit: i.orcamentoSigiloso ? null : (Number(i.valorUnitarioEstimado) > 0 ? Number(i.valorUnitarioEstimado) : null),
    origem: 'edital' as const,
    catalogo_tipo: i.materialOuServico === 'S' ? ('S' as const) : i.materialOuServico === 'M' ? ('M' as const) : null,
  }
}

/** Estatística do mercado na mesma unidade do item; se não houver, a unidade com mais compras (marcada). */
export function escolherEstatistica(unidades: EstatisticaUnidade[], unidadeItem: string | null): (EstatisticaUnidade & { outra_unidade: boolean }) | null {
  if (!unidades.length) return null
  const alvo = unidadeCurta(unidadeItem)
  const mesma = unidades.filter((u) => unidadeCurta(u.unidade) === alvo).sort((a, b) => b.n - a.n)[0]
  if (mesma) return { ...mesma, outra_unidade: false }
  const maior = [...unidades].sort((a, b) => b.n - a.n)[0]
  return { ...maior, outra_unidade: !!alvo }
}

export type SituacaoPreco = 'competitivo' | 'apertado' | 'prejuizo' | 'sem_custo' | 'sem_dados'
export interface Sugestao { preco: number | null; situacao: SituacaoPreco; texto: string }

/**
 * Preço sugerido para a proposta e quão competitivo é o item.
 * - Proposta: o valor do órgão (teto aceitável); sem ele, a mediana do mercado. Nunca abaixo do seu preço-limite.
 * - Competitivo: o preço-limite (custo + margem) fica abaixo da mediana do mercado, com folga para lances.
 * - Apertado: o limite fica entre a mediana e o valor do órgão. Prejuízo: o limite passa do valor do órgão.
 */
export function sugerirPreco({ referencia, mediana, limite }: { referencia: number | null; mediana: number | null; limite: number | null }): Sugestao {
  const r2 = (v: number) => Math.round(v * 100) / 100
  const base = mediana != null ? (referencia != null ? Math.min(mediana,referencia) : mediana) : referencia
  if (base == null) return { preco: null, situacao: 'sem_dados', texto: 'Sem valor do órgão nem preço de mercado para comparar.' }
  if (limite == null) return { preco: r2(base), situacao: 'sem_custo', texto: mediana!=null?'Referência calculada com preços pesquisados. Custo e margem são opcionais para analisar sua rentabilidade.':'Apenas estimativa do órgão; pesquise comparáveis para obter uma referência de mercado.' }
  if (referencia != null && limite > referencia) {
    return { preco: null, situacao: 'prejuizo', texto: `Seu preço-limite fica ${pct(limite, referencia)} acima do valor do órgão. Revise custo e margem antes de definir a proposta.` }
  }
  if (mediana != null && limite > mediana) {
    return { preco: r2(Math.max(base, limite)), situacao: 'apertado', texto: `Seu preço-limite fica ${pct(limite, mediana)} acima da mediana do mercado: pouco espaço para lances.` }
  }
  const folga = mediana != null ? ` Folga de ${pct(mediana, limite)} sobre o seu limite em relação à mediana.` : ''
  return { preco: r2(Math.max(base, limite)), situacao: 'competitivo', texto: `Preço-limite abaixo do mercado e do valor do órgão.${folga}` }
}
/** Valor estimado do órgão em relação à mediana do mercado, em texto: "Valor do órgão 4,5% acima da mediana do mercado". */
export function comparacaoOrgao(referencia: number | null | undefined, mediana: number | null | undefined): string | null {
  if (referencia == null || mediana == null || !(referencia > 0) || !(mediana > 0)) return null
  const d = Math.round(((referencia - mediana) / mediana) * 1000) / 10
  if (Math.abs(d) < 0.5) return 'Valor do órgão alinhado à mediana do mercado'
  return `Valor do órgão ${String(Math.abs(d)).replace('.', ',')}% ${d > 0 ? 'acima' : 'abaixo'} da mediana do mercado`
}
const pct = (a: number, b: number) => `${Math.round(((a - b) / b) * 1000) / 10}%`.replace('.', ',')

export const NOME_SITUACAO: Record<SituacaoPreco, { rotulo: string; cor: 'verde' | 'amarelo' | 'vermelho' | 'neutro' | 'azul' }> = {
  competitivo: { rotulo: 'Competitivo', cor: 'verde' }, apertado: { rotulo: 'Apertado', cor: 'amarelo' }, prejuizo: { rotulo: 'Acima do teto do órgão', cor: 'vermelho' },
  sem_custo: { rotulo: 'Referência de pesquisa', cor: 'azul' }, sem_dados: { rotulo: 'Sem referência', cor: 'neutro' },
}

export interface LinhaPlanilha { numero_item: number | null; lote: string | null; descricao: string; unidade: string | null; quantidade: number; marca_modelo: string | null; preco: number | null }

/** Planilha da proposta em CSV (separador ";" e vírgula decimal, abre direto no Excel em português). */
export function planilhaProposta(cab: { empresa: string; cnpj: string; processo: string; orgao: string | null }, linhas: LinhaPlanilha[]): string {
  const num = (v: number | null | undefined, casas = 2) => (v == null ? '' : v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }))
  const campo = (s: string | null | undefined) => {
    let t = String(s ?? '').replace(/\r?\n/g, ' ')
    if (/^[=+\-@\t]/.test(t)) t = `'${t}` // evita fórmula ao abrir no Excel
    return /[";]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  const cnpj = cab.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  const total = linhas.reduce((s, l) => s + (l.preco ?? 0) * l.quantidade, 0)
  const saida = [
    `PROPOSTA DE PREÇOS;${campo(cab.processo)}`,
    `Empresa;${campo(cab.empresa)}`, `CNPJ;${cnpj}`, ...(cab.orgao ? [`Órgão;${campo(cab.orgao)}`] : []), '',
    'Item;Lote;Descrição;Unidade;Quantidade;Marca/Modelo;Preço unitário (R$);Preço total (R$)',
    ...linhas.map((l) => [l.numero_item ?? '', campo(l.lote), campo(l.descricao), campo(l.unidade), num(l.quantidade, l.quantidade % 1 ? 4 : 0), campo(l.marca_modelo),
      num(l.preco), num(l.preco != null ? l.preco * l.quantidade : null)].join(';')),
    '', `;;;;;;TOTAL GERAL;${num(total)}`,
  ]
  return '﻿' + saida.join('\r\n')
}

// ---------- Cotação personalizada: o preço da proposta a partir do custo da empresa e do mercado ----------

/** Composição do preço do processo (percentuais): impostos sobre a venda, despesas (administração, garantia, comissão), frete sobre o custo e margem desejada. */
export interface ParametrosCotacao { impostos_pct?: number | null; despesas_pct?: number | null; frete_pct?: number | null; margem_pct?: number | null }

const pctValido = (v: number | null | undefined) => (v != null && Number.isFinite(v) && v >= 0 && v < 100 ? v : 0)
export const temParametros = (p?: ParametrosCotacao | null) => !!p && ['impostos_pct', 'despesas_pct', 'frete_pct', 'margem_pct'].some((k) => (p as Record<string, number | null | undefined>)[k] != null)

/**
 * Preço mínimo de venda (piso para os lances): custo com frete ÷ (1 − impostos − despesas − margem).
 * A margem do item vale no lugar da margem padrão do processo. Sem composição, é custo ÷ (1 − margem), como antes.
 */
export function precoMinimo(custo: number | null | undefined, margemItem: number | null | undefined, p?: ParametrosCotacao | null): number | null {
  if (custo == null || !Number.isFinite(custo) || custo < 0) return null
  const margem = margemItem ?? p?.margem_pct ?? null
  if (margem == null && !temParametros(p)) return null
  const divisor = 1 - (pctValido(p?.impostos_pct) + pctValido(p?.despesas_pct) + pctValido(margem)) / 100
  if (divisor <= 0.05) return null
  return Math.round((custo * (1 + pctValido(p?.frete_pct) / 100) / divisor) * 10000) / 10000
}

/** Margem líquida (%) vendendo a `preco`: o que sobra depois de impostos, despesas e custo com frete. */
export function margemLiquida(preco: number | null | undefined, custo: number | null | undefined, p?: ParametrosCotacao | null): number | null {
  if (!preco || preco <= 0 || custo == null) return null
  const sobra = preco * (1 - (pctValido(p?.impostos_pct) + pctValido(p?.despesas_pct)) / 100) - custo * (1 + pctValido(p?.frete_pct) / 100)
  return Math.round((sobra / preco) * 1000) / 10
}

/**
 * Chance de vencer com `preco`: parte (ponderada) das compras comparáveis homologadas a um preço igual ou maior.
 * Empate conta metade. É histórica: não sabe quem vai disputar desta vez.
 */
export function chanceDeVencer(distribuicao: [number, number][] | null | undefined, preco: number | null | undefined): number | null {
  if (!distribuicao?.length || preco == null) return null
  let total = 0, acima = 0
  for (const [v, w] of distribuicao) {
    if (!(w > 0)) continue
    total += w
    if (Math.abs(v - preco) < 0.005) acima += w / 2
    else if (v > preco) acima += w
  }
  return total ? Math.round((acima / total) * 100) / 100 : null
}

export type SituacaoCotacao = 'competitivo' | 'apertado' | 'dificil' | 'acima_teto' | 'sem_custo' | 'sem_dados'
export interface CotacaoItem {
  /** Preço que mais se parece com o que vence compras como esta (referência ponderada, limitada ao valor do órgão). */
  alvo: number | null
  /** Preço para registrar a proposta inicial: o valor do órgão (teto) ou, sem ele, o 3º quartil do mercado. */
  abertura: number | null
  /** Seu preço mínimo (custo + composição): não dê lance abaixo dele. */
  piso: number | null
  /** Lance final sugerido: o alvo, sem descer do piso. */
  lance: number | null
  chance_piso: number | null; chance_alvo: number | null; margem_alvo: number | null
  situacao: SituacaoCotacao; texto: string
}
const NOMES_COTACAO: Record<SituacaoCotacao, { rotulo: string; cor: 'verde' | 'amarelo' | 'vermelho' | 'neutro' | 'azul' }> = {
  competitivo: { rotulo: 'Competitivo', cor: 'verde' }, apertado: { rotulo: 'Apertado', cor: 'amarelo' }, dificil: { rotulo: 'Difícil', cor: 'vermelho' },
  acima_teto: { rotulo: 'Acima do teto do órgão', cor: 'vermelho' }, sem_custo: { rotulo: 'Informe o custo', cor: 'azul' }, sem_dados: { rotulo: 'Sem referência', cor: 'neutro' },
}
export const nomeCotacao = (s: SituacaoCotacao) => NOMES_COTACAO[s]
const pctTexto = (v: number) => `${Math.round(v * 100)}%`

/** Cotação do item para a empresa: abertura, alvo, piso, lance sugerido e a chance de vencer em cada um. */
export function cotarItem({ valorOrgao, mercado, custo, margem, parametros }: { valorOrgao: number | null | undefined; mercado: MercadoItem | null | undefined; custo: number | null | undefined; margem: number | null | undefined; parametros?: ParametrosCotacao | null }): CotacaoItem {
  const r2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100)
  const orgao = valorOrgao != null && valorOrgao > 0 ? valorOrgao : null
  const confiavel = !!mercado && !mercado.outra_unidade && (mercado.amostra ?? mercado.n) >= 3
  const ref = confiavel ? (mercado!.referencia ?? mercado!.mediana) : null
  const alvo = ref != null ? (orgao != null ? Math.min(ref, orgao) : ref) : orgao
  const p75 = confiavel ? (mercado!.p75 ?? mercado!.q3 ?? null) : null
  const piso = precoMinimo(custo, margem, parametros)
  let abertura = orgao ?? (p75 != null && alvo != null ? Math.max(p75, alvo) : alvo)
  if (abertura != null && piso != null && abertura < piso && (orgao == null || piso <= orgao)) abertura = piso
  const dist = confiavel ? mercado!.distribuicao ?? null : null
  const chance_piso = chanceDeVencer(dist, piso), chance_alvo = chanceDeVencer(dist, alvo)
  const margem_alvo = margemLiquida(alvo, custo, parametros)
  // Acima do teto do órgão não há lance possível sem prejuízo.
  const lance = orgao != null && piso != null && piso > orgao ? null : alvo != null ? (piso != null ? Math.max(alvo, piso) : alvo) : piso
  const base = { alvo: r2(alvo), abertura: r2(abertura), piso: r2(piso), lance: r2(lance), chance_piso, chance_alvo, margem_alvo }
  if (alvo == null) return { ...base, situacao: 'sem_dados', texto: 'Sem valor do órgão nem compras comparáveis: pesquise o item no catálogo ou informe o valor de referência.' }
  if (piso == null) {
    return { ...base, situacao: 'sem_custo', texto: ref != null
      ? `Compras como esta saem por volta de ${moeda(alvo)}. Informe o seu custo para saber até onde pode ir nos lances.`
      : 'Só há o valor do órgão. Informe o seu custo e pesquise o mercado para saber até onde ir nos lances.' }
  }
  if (orgao != null && piso > orgao) return { ...base, situacao: 'acima_teto', texto: `Seu preço mínimo (${moeda(piso)}) passa do valor do órgão (${moeda(orgao)}): a proposta seria desclassificada. Negocie o custo com o fornecedor ou revise a composição.` }
  const margemTxt = margem_alvo != null ? ` No preço-alvo, sua margem líquida fica em ${String(margem_alvo).replace('.', ',')}%.` : ''
  if (chance_piso == null) return { ...base, situacao: 'competitivo', texto: `Seu preço mínimo cabe no valor do órgão.${margemTxt}` }
  if (chance_piso >= 0.5) return { ...base, situacao: 'competitivo', texto: `No seu preço mínimo, você teria vencido ${pctTexto(chance_piso)} das compras comparáveis.${margemTxt}` }
  if (chance_piso >= 0.2) return { ...base, situacao: 'apertado', texto: `No seu preço mínimo, você teria vencido só ${pctTexto(chance_piso)} das compras comparáveis: pouco espaço para lances.${margemTxt}` }
  return { ...base, situacao: 'dificil', texto: `Seu preço mínimo fica acima de ${pctTexto(1 - chance_piso)} dos preços que venceram compras comparáveis. Busque custo menor antes de disputar.` }
}
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
