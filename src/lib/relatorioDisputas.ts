import type { AnaliseEmpresa, HomologacaoEmpresa } from './analiseEmpresa'

export type PeriodoDisputas = { de: string; ate: string }
type EmpresaRelatorio = { id: string; org_id: string; cnpj: string; ativa: boolean }

export function cnpjDoRelatorio(empresa: EmpresaRelatorio | undefined, org: string, empresaId: string) {
  if (!empresa?.ativa || empresa.org_id !== org || empresa.id !== empresaId) return null
  const cnpj = empresa.cnpj.trim().replace(/[./-]/g, '')
  return /^\d{14}$/.test(cnpj) && !/^(\d)\1{13}$/.test(cnpj) ? cnpj : null
}

function dataValida(data: unknown): data is string {
  return typeof data === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(data) && Number.isFinite(Date.parse(data)) && new Date(data).toISOString().slice(0,10) === data
}

export function periodoDisputasValido(periodo: PeriodoDisputas, ateHoje: string) {
  const { de, ate } = periodo
  return dataValida(de) && dataValida(ate) && de <= ate && ate <= ateHoje &&
    Date.parse(ate) - Date.parse(de) <= (6 * 366 + 2) * 86_400_000
}

export function chaveRelatorioDisputas(tipo: 'homologacoes' | 'participacoes', user: string, org: string, empresa: string, cnpj: string, periodo: PeriodoDisputas, modalidades: string) {
  return ['relatorio-disputas-v1', tipo, user, org, empresa, cnpj, periodo.de, periodo.ate, modalidades] as const
}

type Escopo = { cnpj: string; periodo: PeriodoDisputas; modalidades: number[] }
export function homologacoesRelatorio(dados: AnaliseEmpresa, escopo: Escopo) {
  const permitidas = new Set(escopo.modalidades)
  const fonte = dados.escopoModalidades
  if (dados.cnpj !== escopo.cnpj || dados.de !== escopo.periodo.de || dados.ate !== escopo.periodo.ate ||
    !fonte || fonte.liberadas.length !== permitidas.size || new Set(fonte.liberadas).size !== permitidas.size ||
    !fonte.liberadas.every(m => permitidas.has(m)) || fonte.restrito !== (permitidas.size !== 13) ||
    !Array.isArray(dados.homologacoes)) throw new Error('Não foi possível confirmar o recorte da consulta.')

  let parcial = dados.incompleto || fonte.parcial
  const grupos = new Map<string, { numeros: Set<string>; itens: Map<number, { data: string; valores: Set<number>; desconhecido: boolean }> }>()
  for (const compra of dados.homologacoes) {
    const id = /^(\d{14})-1-0*([1-9]\d*)\/(20\d{2})$/.exec(compra?.controle)
    if (!id || !Array.isArray(compra.itens) || (compra.modalidade == null ? fonte.restrito : !permitidas.has(compra.modalidade))) { parcial = true; continue }
    const controle = `${id[1]}-1-${id[2].padStart(6,'0')}/${id[3]}`
    const grupo = grupos.get(controle) ?? { numeros: new Set<string>(), itens: new Map<number, { data: string; valores: Set<number>; desconhecido: boolean }>() }
    if (compra.numero && /^\d{5}\/20\d{2}$/.test(compra.numero)) grupo.numeros.add(compra.numero)
    for (const item of compra.itens) {
      if (!Number.isSafeInteger(item?.item) || item.item < 1 || item.item > 999999 || !dataValida(item.data) ||
        item.data < escopo.periodo.de || item.data > escopo.periodo.ate) { parcial = true; continue }
      const linha = grupo.itens.get(item.item) ?? { data: item.data, valores: new Set<number>(), desconhecido: false }
      if (item.data > linha.data) linha.data = item.data
      if (typeof item.valor === 'number' && Number.isSafeInteger(Math.round(item.valor * 100)) && item.valor > 0) linha.valores.add(Math.round(item.valor * 100))
      else linha.desconhecido = true
      grupo.itens.set(item.item, linha)
    }
    if (grupo.itens.size) grupos.set(controle, grupo)
  }

  const compras: HomologacaoEmpresa[] = [...grupos].map(([controle, { numeros, itens }]) => {
    const lista = [...itens].sort(([a],[b]) => a-b).map(([item,r]) => ({
      item, data: r.data,
      valor: !r.desconhecido && r.valores.size === 1 ? [...r.valores][0] / 100 : null,
    }))
    const centavos = lista.reduce((n,x) => n + Math.round((x.valor ?? 0) * 100), 0)
    return { controle, numero: numeros.size === 1 ? [...numeros][0] : null,
      data: lista.reduce((d,i) => i.data > d ? i.data : d, ''), itens: lista,
      valor: lista.some(x => x.valor === null) || !Number.isSafeInteger(centavos) ? null : centavos / 100 }
  }).sort((a,b) => b.data.localeCompare(a.data) || a.controle.localeCompare(b.controle))

  return { compras, itens: compras.reduce((n,c) => n + c.itens.length, 0), parcial }
}
