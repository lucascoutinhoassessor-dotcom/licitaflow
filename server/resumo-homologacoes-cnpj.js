import { homologacoesNoPeriodo } from './homologacoes-confirmadas.js'

export const UF_ORGAO_RESUMO = new Set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' '))
export const RESUMO_EMPRESA_RECURSO = 'recurso-analise-detalhes-empresa'

/** Compras e itens oficiais deduplicados, sem atribuir valor a um resultado conflitante. */
export function resumoHomologacoesCnpj(todos, cnpj, de, ate, uf = '') {
  const selecionados = uf ? todos.filter(r=>r?.unidadeOrgaoUfSigla===uf) : todos
  const compras = homologacoesNoPeriodo(selecionados, cnpj, de, ate)
  let itens = 0, valores = 0, emCentavos = 0, valido = true
  for (const compra of compras) for (const item of compra.itens) {
    itens++
    if (item.valor == null) continue
    valores++
    emCentavos += Math.round(item.valor*100)
    if (!Number.isSafeInteger(emCentavos)) valido = false
  }
  return { compras:compras.length, itens, itensComValor:valores, valor:valores && valido ? emCentavos/100 : null }
}

export function validarIntervaloResumo(de, ate) {
  const dia=s=>typeof s==='string' && /^20\d{2}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0,10)===s
  if (!dia(de)||!dia(ate)||de>ate) return false
  return (Date.parse(ate)-Date.parse(de))/86_400_000<=366
}
