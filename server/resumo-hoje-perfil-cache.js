/** Cache privado e local à instância; não persiste termos de pesquisa no Turso. */
export function criarCachePerfilHoje({ capacidade = 200, agoraMs = Date.now } = {}) {
  const respostas = new Map()
  const emAndamento = new Map()
  return async function consultar({ base, usuario, org, dia, recorte, termos }, ler) {
    const chave = JSON.stringify([base, usuario, org, dia, recorte.mods, recorte.portais, recorte.excluirOrgaoCaixa, termos])
    const atual = respostas.get(chave)
    if (atual?.expira > agoraMs()) return atual.valor
    if (emAndamento.has(chave)) return emAndamento.get(chave)
    const trabalho = Promise.resolve().then(ler).then(valor => {
      // Não memorize falhas: um clique manual pode recuperar assim que o Turso voltar.
      if (valor === null) return null
      respostas.delete(chave)
      respostas.set(chave, { valor, expira: agoraMs() + 10 * 60_000 })
      if (respostas.size > capacidade) respostas.delete(respostas.keys().next().value)
      return valor
    })
    emAndamento.set(chave, trabalho)
    try { return await trabalho } finally { emAndamento.delete(chave) }
  }
}
