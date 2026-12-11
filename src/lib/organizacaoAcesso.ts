interface Vinculo {
  id: string
  suspensa: boolean
}

/** Seleciona somente entre vínculos retornados para o usuário autenticado. */
export function selecionarOrganizacao<T extends Vinculo>(
  organizacoes: readonly T[],
  selecionada: string | null,
  entrada = false,
  solicitada: string | null = null,
) {
  const anterior = organizacoes.find(o => o.id === selecionada) ?? organizacoes[0] ?? null
  const explicita = entrada && solicitada
    ? organizacoes.find(o => o.id === solicitada && o.suspensa === false)
    : undefined
  const ativa = entrada && anterior?.suspensa ? organizacoes.find(o => o.suspensa === false) : undefined
  return {
    org: explicita ?? ativa ?? anterior,
    explicita: Boolean(explicita),
    // A preferência de entrada não altera silenciosamente a organização usada fora do app (ex.: cobrança).
    preservarSelecao: !explicita && Boolean(ativa),
  }
}
