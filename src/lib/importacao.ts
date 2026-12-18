// Estimativa do custo de importação (mercadoria nacionalizada). É uma ESTIMATIVA: as alíquotas dependem do NCM,
// do enquadramento da operação, de ex-tarifários, de benefícios do estado e do regime tributário da empresa.
// Todas as premissas são editáveis e aparecem junto do resultado. Não considera créditos de tributos.
//
// Cálculo (regime vigente em 2026):
//   Valor aduaneiro (VA) = (mercadoria + frete internacional + seguro) × câmbio [+ despesas até o porto, se informadas]
//   II = VA × II%            IPI = (VA + II) × IPI%
//   PIS-Importação = VA × PIS%      COFINS-Importação = VA × COFINS%   (gerais 2,10% e 9,65%; há NCMs com outras)
//   AFRMM = 8% do frete marítimo (só no marítimo)      Taxa Siscomex por declaração (premissa)
//   ICMS "por dentro" = (VA + II + IPI + PIS + COFINS + AFRMM + Siscomex + despesas aduaneiras) ÷ (1 − ICMS%) × ICMS%
// A partir de 2027 (reforma tributária, LC 214/2025): CBS no lugar de PIS/COFINS e IPI zerado para a maioria dos
// produtos (exceto os com industrialização na Zona Franca de Manaus). No modo "2027", a CBS entra com alíquota editável.

export type Incoterm = 'EXW' | 'FOB' | 'FCA' | 'CFR' | 'CIF' | 'DAP' | 'DDP'
export type Transporte = 'maritimo' | 'aereo' | 'rodoviario'
export type Regime = '2026' | '2027'

export interface ParametrosImportacao {
  precoUnitario: number // na moeda de origem
  moeda: string
  quantidade: number
  cambio: number // R$ por unidade da moeda
  incoterm: Incoterm
  transporte: Transporte
  freteInternacional: number // na moeda de origem (0 se o Incoterm já inclui)
  seguroPct: number // % sobre mercadoria + frete
  despesasOrigem: number // na moeda de origem (ex.: frete até o porto no EXW)
  ncm: string
  regime: Regime
  iiPct: number
  ipiPct: number
  pisPct: number
  cofinsPct: number
  cbsPct: number // só no regime 2027
  icmsPct: number
  ufDestino: string
  taxaSiscomex: number // R$
  despesasAduaneiras: number // R$ (despachante, armazenagem, capatazia)
  freteNacional: number // R$ até o local de entrega
  prazoProducaoDias: number
  prazoTransporteDias: number
  prazoDesembaracoDias: number
  prazoEditalDias: number | null
  precoVendaUnitario: number | null // R$ (ex.: valor estimado do item no edital)
}

export const PRAZO_TRANSPORTE: Record<Transporte, number> = { maritimo: 45, aereo: 7, rodoviario: 15 }
/** Incoterms em que o preço já inclui o frete internacional (e, no CIF, o seguro). */
export const INCLUI_FRETE: Incoterm[] = ['CFR', 'CIF', 'DAP', 'DDP']

export const PADRAO: Omit<ParametrosImportacao, 'precoUnitario' | 'moeda' | 'quantidade' | 'cambio'> = {
  incoterm: 'FOB', transporte: 'maritimo', freteInternacional: 0, seguroPct: 0.5, despesasOrigem: 0,
  ncm: '', regime: '2026', iiPct: 0, ipiPct: 0, pisPct: 2.1, cofinsPct: 9.65, cbsPct: 8.8, icmsPct: 18, ufDestino: '',
  taxaSiscomex: 154.23, despesasAduaneiras: 0, freteNacional: 0,
  prazoProducaoDias: 30, prazoTransporteDias: PRAZO_TRANSPORTE.maritimo, prazoDesembaracoDias: 10, prazoEditalDias: null, precoVendaUnitario: null,
}

const r2 = (v: number) => Math.round(v * 100) / 100
const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)

export interface ResultadoImportacao {
  mercadoriaOrigem: number; mercadoriaBRL: number; freteBRL: number; seguroBRL: number; valorAduaneiro: number
  ii: number; ipi: number; pis: number; cofins: number; cbs: number; afrmm: number; siscomex: number; icms: number
  tributos: number; despesas: number; custoTotal: number; custoUnitario: number
  prazoTotalDias: number; prazoCompativel: boolean | null
  margemPct: number | null; viavel: 'sim' | 'atencao' | 'nao' | 'sem_referencia'
  premissas: string[]; avisos: string[]
}

export function estimarImportacao(p: ParametrosImportacao): ResultadoImportacao {
  const avisos: string[] = []
  const qtd = pos(p.quantidade), cambio = pos(p.cambio)
  if (!qtd) avisos.push('Informe a quantidade.')
  if (!cambio) avisos.push('Informe o câmbio.')
  const mercadoriaOrigem = pos(p.precoUnitario) * qtd
  const incluiFrete = INCLUI_FRETE.includes(p.incoterm)
  const frete = incluiFrete ? 0 : pos(p.freteInternacional)
  const seguroOrigem = p.incoterm === 'CIF' || p.incoterm === 'DAP' || p.incoterm === 'DDP' ? 0 : (mercadoriaOrigem + frete) * pos(p.seguroPct) / 100
  const origemExtra = p.incoterm === 'EXW' ? pos(p.despesasOrigem) : 0
  const mercadoriaBRL = mercadoriaOrigem * cambio, freteBRL = frete * cambio, seguroBRL = seguroOrigem * cambio
  const valorAduaneiro = (mercadoriaOrigem + frete + seguroOrigem + origemExtra) * cambio
  const ii = valorAduaneiro * pos(p.iiPct) / 100
  const ipi = (valorAduaneiro + ii) * pos(p.ipiPct) / 100
  const pis = p.regime === '2026' ? valorAduaneiro * pos(p.pisPct) / 100 : 0
  const cofins = p.regime === '2026' ? valorAduaneiro * pos(p.cofinsPct) / 100 : 0
  const cbs = p.regime === '2027' ? valorAduaneiro * pos(p.cbsPct) / 100 : 0
  const afrmm = p.transporte === 'maritimo' ? freteBRL * 0.08 : 0
  const siscomex = pos(p.taxaSiscomex)
  const icmsPct = Math.min(pos(p.icmsPct), 40) / 100
  const baseIcms = (valorAduaneiro + ii + ipi + pis + cofins + cbs + afrmm + siscomex + pos(p.despesasAduaneiras)) / (1 - icmsPct)
  const icms = baseIcms * icmsPct
  const tributos = ii + ipi + pis + cofins + cbs + afrmm + siscomex + icms
  const despesas = pos(p.despesasAduaneiras) + pos(p.freteNacional)
  const custoTotal = valorAduaneiro + tributos + despesas
  const custoUnitario = qtd ? custoTotal / qtd : 0
  const prazoTotalDias = Math.round(pos(p.prazoProducaoDias) + pos(p.prazoTransporteDias) + pos(p.prazoDesembaracoDias))
  const prazoCompativel = p.prazoEditalDias && p.prazoEditalDias > 0 ? prazoTotalDias <= p.prazoEditalDias : null
  const venda = p.precoVendaUnitario && p.precoVendaUnitario > 0 ? p.precoVendaUnitario : null
  const margemPct = venda && custoUnitario ? Math.round(((venda - custoUnitario) / venda) * 1000) / 10 : null
  const viavel = margemPct == null ? 'sem_referencia' : margemPct >= 20 && prazoCompativel !== false ? 'sim' : margemPct >= 8 && prazoCompativel !== false ? 'atencao' : 'nao'

  if (!p.ncm) avisos.push('Sem NCM: confira II, IPI, PIS/COFINS e licenças (LI, Anvisa, Inmetro, MAPA) na TEC e no Siscomex.')
  if (p.incoterm === 'DDP') avisos.push('DDP: o vendedor diz pagar os tributos no Brasil; confirme por escrito, porque no Brasil o importador é quem recolhe.')
  if (p.regime === '2026') avisos.push('A partir de 01/01/2027 PIS/COFINS-Importação dão lugar à CBS e o IPI é zerado para a maioria dos produtos: use o regime "2027" para entregas a partir de então.')
  if (prazoCompativel === false) avisos.push(`O prazo estimado (${prazoTotalDias} dias) passa do prazo de entrega do edital (${p.prazoEditalDias} dias).`)

  const premissas = [
    `Câmbio ${p.moeda} ${cambio.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}`,
    `Incoterm ${p.incoterm}${incluiFrete ? ' (frete internacional já no preço)' : ''}`,
    `Transporte ${p.transporte === 'maritimo' ? 'marítimo (AFRMM 8% do frete)' : p.transporte === 'aereo' ? 'aéreo' : 'rodoviário'}`,
    `Seguro ${p.incoterm === 'CIF' ? 'incluso no preço' : `${pos(p.seguroPct)}% de mercadoria + frete`}`,
    `NCM ${p.ncm || 'não informado'} · II ${pos(p.iiPct)}% · IPI ${pos(p.ipiPct)}%`,
    p.regime === '2026' ? `PIS-Importação ${pos(p.pisPct)}% · COFINS-Importação ${pos(p.cofinsPct)}% (gerais; confira o NCM)` : `CBS ${pos(p.cbsPct)}% (alíquota de referência ainda a confirmar) · sem PIS/COFINS`,
    `ICMS ${pos(p.icmsPct)}% por dentro${p.ufDestino ? ` (${p.ufDestino})` : ''}: varia por estado, produto e benefício`,
    `Taxa Siscomex R$ ${siscomex.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} por declaração`,
    'Não considera créditos de tributos, antidumping, licenças, ex-tarifário nem variação do câmbio até o pagamento.',
  ]
  return {
    mercadoriaOrigem: r2(mercadoriaOrigem), mercadoriaBRL: r2(mercadoriaBRL), freteBRL: r2(freteBRL), seguroBRL: r2(seguroBRL), valorAduaneiro: r2(valorAduaneiro),
    ii: r2(ii), ipi: r2(ipi), pis: r2(pis), cofins: r2(cofins), cbs: r2(cbs), afrmm: r2(afrmm), siscomex: r2(siscomex), icms: r2(icms),
    tributos: r2(tributos), despesas: r2(despesas), custoTotal: r2(custoTotal), custoUnitario: r2(custoUnitario),
    prazoTotalDias, prazoCompativel, margemPct, viavel, premissas, avisos,
  }
}
