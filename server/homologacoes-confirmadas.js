// Agrupa apenas resultados ativos e identificáveis da empresa no recorte já consultado.
// Não confunde cadastro de reserva com vitória nem completa valores desconhecidos com zero.
const controleValido = /^\d{14}-1-\d{1,9}\/\d{4}$/
const canonico = s => s.replace(/-0+(?=\d+\/)/, '-')
const digitos = s => /^\d+$/.test(String(s ?? '').trim()) ? Number(s) : NaN
const dinheiro = s => {
  if (typeof s !== 'number' && (typeof s !== 'string' || !/^\d+(\.\d+)?$/.test(s.trim()))) return null
  const n = Number(s)
  if (!Number.isFinite(n) || n <= 0 || n >= 1e11) return null
  return Math.round(n * 100)
}

export function homologacoesNoPeriodo(resultados, cnpj, de, ate) {
  const compras = new Map()
  for (const r of resultados) {
    if (String(r?.niFornecedor ?? '').replace(/\D/g, '') !== cnpj || digitos(r.situacaoCompraItemResultadoId) !== 1) continue
    if (r.dataCancelamentoPncp || r.dataCancelamento) continue
    if (r.situacaoCompraItemId != null && digitos(r.situacaoCompraItemId) !== 2) continue
    if (r.reservaRemanescenteId != null && digitos(r.reservaRemanescenteId) !== 1) continue
    if (r.ordemClassificacaoSrp != null && ![0, 1].includes(digitos(r.ordemClassificacaoSrp))) continue
    const controles = [r.idContratacaoPNCP, r.numeroControlePNCPCompra].filter(x => typeof x === 'string' && controleValido.test(x))
    const chave = controles.length ? canonico(controles[0]) : null
    if (!chave || controles.some(c => canonico(c) !== chave)) continue
    const data = String(r.dataResultadoPncp ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || data < de || data > ate || !Number.isFinite(Date.parse(data)) || new Date(data).toISOString().slice(0, 10) !== data) continue
    const item = digitos(r.numeroItemPncp)
    if (!Number.isSafeInteger(item) || item < 1 || item > 999999) continue
    const idCompra = String(r.idCompra ?? '')
    const numero = /^\d{17}$/.test(idCompra) ? idCompra.slice(8, 13) + '/' + idCompra.slice(-4) : null
    const grupo = compras.get(chave) ?? { controle: controles[0], numeros: new Set(), itens: new Map() }
    if (numero) grupo.numeros.add(numero)
    const entrada = grupo.itens.get(item) ?? { data, valores: new Set() }
    if (data > entrada.data) entrada.data = data
    const centavos = dinheiro(r.valorTotalHomologado)
    if (centavos != null) entrada.valores.add(centavos)
    grupo.itens.set(item, entrada)
    compras.set(chave, grupo)
  }
  return [...compras.values()].map(({ controle, numeros, itens }) => {
    const lista = [...itens.entries()].sort(([i], [j]) => i - j).map(([item, r]) => ({
      item, data: r.data, valor: r.valores.size === 1 ? [...r.valores][0] / 100 : null,
    }))
    const data = lista.reduce((max, item) => item.data > max ? item.data : max, '')
    return {
      controle, numero: numeros.size === 1 ? [...numeros][0] : null, data, itens: lista,
      valor: lista.some(x => x.valor === null) ? null : lista.reduce((n, x) => n + Math.round(x.valor * 100), 0) / 100,
    }
  }).sort((a, b) => b.data.localeCompare(a.data) || a.controle.localeCompare(b.controle))
}
