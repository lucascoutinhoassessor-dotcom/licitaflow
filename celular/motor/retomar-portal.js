/** Uma transição real de sem sessão para sessão permite tentar a leitura de novo.
 * Reabrir o painel com o mesmo token não apaga uma recusa anterior do portal. */
export function criarRetomadaPortal({ logado, retomar, atualizar }) {
  let anterior = !!logado()
  return (valor = logado()) => {
    const atual = valor === true
    const retomou = atual && !anterior
    anterior = atual
    if (retomou) retomar()
    atualizar()
  }
}
