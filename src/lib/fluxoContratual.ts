import type { Contrato, Empenho, Entrega, Fatura } from '../types/db'

export type FiltroFaturamento = 'abertas' | 'atrasadas' | 'pagas' | 'todas'
export const FILTROS_FATURAMENTO: Record<FiltroFaturamento, string> = {
  abertas: 'A receber', atrasadas: 'Atrasadas', pagas: 'Pagas', todas: 'Todas',
}
export const STATUS_ENTREGA: Record<Entrega['status'], string> = {
  agendada: 'Agendada', entregue: 'Entregue', aceita: 'Aceita pelo órgão', recusada: 'Recusada',
}
export type FaturaVinculada = { fatura: Fatura; contrato: Contrato }
export interface DadosContratuais { contratos: Contrato[]; empenhos: Empenho[]; entregas: Entrega[]; faturas: Fatura[] }

const deduplicar = <T extends { id: string }>(itens: T[]) => [...new Map(itens.map(i => [i.id, i])).values()]
const dataValida = (v: string | null | undefined): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v
export const hojeBrasilia = (agora = new Date()) => agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const dentro = (data: string | null, mes: string) => !mes || (dataValida(data) && data.startsWith(mes + '-'))
const centavos = (v: number | null | undefined) => v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100)
export function somarValores<T>(itens: T[], valor: (item: T) => number | null | undefined): number | null {
  let total = 0, informou = false
  for (const item of itens) {
    const cent = centavos(valor(item))
    if (cent !== null) { total += cent; informou = true }
  }
  return informou ? total / 100 : null
}

/** O vínculo direto, quando existe, é definitivo. Só resgata pelo empenho se faltar contrato direto. */
export function vincularFluxo(dados: DadosContratuais) {
  const contratos = deduplicar(dados.contratos)
  const contratosPorId = new Map(contratos.map(c => [c.id, c]))
  const empenhos = deduplicar(dados.empenhos).filter(e => {
    const c = e.contrato_id ? contratosPorId.get(e.contrato_id) : undefined
    return c?.org_id === e.org_id
  })
  const empenhosPorId = new Map(empenhos.map(e => [e.id, e]))
  const entregas = deduplicar(dados.entregas).filter(e => e.empenho_id && empenhosPorId.get(e.empenho_id)?.org_id === e.org_id)
  const faturas = deduplicar(dados.faturas).flatMap<FaturaVinculada>(fatura => {
    const empenho = fatura.empenho_id ? empenhosPorId.get(fatura.empenho_id) : undefined
    const id = fatura.contrato_id ?? (empenho && empenho.org_id === fatura.org_id ? empenho.contrato_id : null)
    const contrato = id ? contratosPorId.get(id) : undefined
    return contrato && contrato.org_id === fatura.org_id ? [{ fatura, contrato }] : []
  })
  return { contratos, empenhos, entregas, faturas }
}
export type FluxoVinculado = ReturnType<typeof vincularFluxo>

export function faturaAtrasada(f: Fatura, hoje = hojeBrasilia()) {
  return !['paga', 'cancelada'].includes(f.status) && dataValida(f.vencimento) && f.vencimento < hoje
}

export function selecionarFaturas(registros: FaturaVinculada[], filtro: FiltroFaturamento, mes = '', hoje = hojeBrasilia()) {
  return registros.filter(({ fatura: f }) => {
    const data = f.status === 'paga' ? f.data_pagamento : f.status === 'cancelada' ? f.data_emissao : f.vencimento
    if (!dentro(data, mes)) return false
    switch (filtro) {
      case 'abertas': return f.status !== 'paga' && f.status !== 'cancelada'
      case 'atrasadas': return faturaAtrasada(f, hoje)
      case 'pagas': return f.status === 'paga'
      default: return true
    }
  }).sort((a, b) => (a.fatura.vencimento ?? '9999').localeCompare(b.fatura.vencimento ?? '9999') || a.fatura.id.localeCompare(b.fatura.id))
}

/** Etapas não são aditivas. No mês: início de vigência, emissão, entrega, vencimento ou pagamento conforme o indicador. */
export function resumoDoFluxo(dados: FluxoVinculado, mes = '', hoje = hojeBrasilia()) {
  const { contratos, empenhos, entregas, faturas } = dados
  const considerados = empenhos.filter(e => e.status !== 'cancelado')
  const ativos = new Set(considerados.map(e => e.id))
  const documentos = faturas.map(({ fatura }) => fatura).filter(f => f.status !== 'cancelada')
  const aReceber = selecionarFaturas(faturas, 'abertas', mes, hoje)
  const pagas = selecionarFaturas(faturas, 'pagas', mes, hoje)
  const atrasadas = aReceber.filter(({ fatura }) => faturaAtrasada(fatura, hoje))
  const valorNF = (r: FaturaVinculada) => r.fatura.valor
  const contratosPeriodo = contratos.filter(c => dentro(c.inicio_vigencia, mes))
  const empenhosPeriodo = considerados.filter(e => dentro(e.data_emissao, mes))
  const entregasPeriodo = entregas.filter(e => e.empenho_id && ativos.has(e.empenho_id) && ['entregue', 'aceita'].includes(e.status) && dentro(e.data_entrega, mes))
  const faturadas = documentos.filter(f => dentro(f.data_emissao, mes))
  return {
    contratado: somarValores(contratosPeriodo, c => c.valor_total),
    empenhado: somarValores(empenhosPeriodo, e => e.valor),
    entregue: somarValores(entregasPeriodo, e => e.valor),
    faturado: somarValores(faturadas, f => f.valor) ?? 0,
    aberto: somarValores(aReceber, valorNF) ?? 0,
    atraso: somarValores(atrasadas, valorNF) ?? 0,
    recebido: somarValores(pagas, valorNF) ?? 0,
    totalContratos: contratosPeriodo.length,
    totalEmpenhos: empenhosPeriodo.length,
    totalEntregas: entregasPeriodo.length,
    totalFaturadas: faturadas.length,
    totalAReceber: aReceber.length,
    totalAtrasadas: atrasadas.length,
    totalPagas: pagas.length,
  }
}

export function pagamentoPorOrgao(registros: FaturaVinculada[], mes = '') {
  const grupos = new Map<string, { nome: string; totalDias: number; quantidade: number; aberto: number }>()
  for (const { fatura: f, contrato } of selecionarFaturas(registros, 'todas', mes)) {
    if (f.status === 'cancelada') continue
    const nome = contrato.orgao_nome || 'Órgão não informado'
    const chave = contrato.orgao_cnpj || nome
    const g = grupos.get(chave) ?? { nome, totalDias: 0, quantidade: 0, aberto: 0 }
    if (f.status === 'paga') {
      if (dataValida(f.data_emissao) && dataValida(f.data_pagamento) && f.data_pagamento >= f.data_emissao) {
        g.totalDias += (Date.parse(f.data_pagamento) - Date.parse(f.data_emissao)) / 86_400_000
        g.quantidade++
      }
    } else g.aberto += centavos(f.valor) ?? 0
    grupos.set(chave, g)
  }
  return [...grupos.entries()].map(([id, grupo]) => ({
    id, orgao: grupo.nome, n: grupo.quantidade, media: grupo.quantidade ? Math.round(grupo.totalDias / grupo.quantidade) : null, aberto: grupo.aberto / 100,
  })).sort((a, b) => b.aberto - a.aberto || a.orgao.localeCompare(b.orgao))
}
