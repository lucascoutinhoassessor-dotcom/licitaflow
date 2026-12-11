export type HipoteseDisputas = {
  capital: number; reserva: number; custoInicial: number; valorContrato: number; custoFinal: number; prazo: number; meta: number
}

/** Entrada em moeda BRL; trabalha em centavos, nunca em ponto flutuante. */
export function centavosSimulacao(v: string) {
  const limpo = v.trim()
  const partes = /^(\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})(?:,(\d{1,2}))?$/.exec(limpo)
  return partes ? Number(partes[1].replace(/\./g,'')) * 100 + Number((partes[2] ?? '').padEnd(2,'0')) : null
}

/** Um único ciclo, contratos de mesmo tamanho e iniciados juntos; nenhum dinheiro entra antes do prazo. */
export function simularDisputas({capital,reserva,custoInicial,valorContrato,custoFinal,prazo,meta}:HipoteseDisputas) {
  if (![capital,reserva,custoInicial,valorContrato,custoFinal].every(v => Number.isSafeInteger(v) && v >= 0 && v < 100_000_000_000)
    || custoInicial <= 0 || valorContrato <= 0 || !Number.isSafeInteger(meta) || meta < 1 || meta > 10_000
    || !Number.isSafeInteger(prazo) || prazo < 1 || prazo > 730) return null
  const verbaOperacional = Math.max(0, capital-reserva)
  const limiteSimultaneo = Math.floor(verbaOperacional/custoInicial)
  const quantidadeViavel = Math.min(limiteSimultaneo,meta)
  const caixaNecessario = reserva + meta*custoInicial
  const falta = Math.max(0,caixaNecessario-capital)
  const resultadoUnitario = valorContrato-custoInicial-custoFinal
  return {
    limiteSimultaneo, quantidadeViavel, caixaNecessario, falta, prazo,
    desembolsoViavel: quantidadeViavel*custoInicial,
    resultadoProjetado: resultadoUnitario*quantidadeViavel,
    margem: resultadoUnitario/valorContrato,
    resultadoUnitario,
  }
}
