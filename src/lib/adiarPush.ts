// "Agora não" no pedido de notificações: vale por dias e cresce a cada recusa, guardado no aparelho (localStorage).
// Antes ficava na sessão, que o Android apaga sempre que fecha o app em segundo plano, e o pedido voltava toda hora.

/** Dias de espera depois de cada "Agora não": 1ª recusa 3 dias, 2ª 7 dias, da 3ª em diante 30 dias. */
export const ESPERAS_DIAS = [3, 7, 30]

export interface Adiamento { ate: number; vezes: number }

const chave = (userId: string) => `lf-push-adiado-v2-${userId}`

export function lerAdiamento(texto: string | null): Adiamento | null {
  try {
    const a = JSON.parse(texto ?? '') as Partial<Adiamento>
    return typeof a?.ate === 'number' && typeof a?.vezes === 'number' ? { ate: a.ate, vezes: a.vezes } : null
  } catch { return null }
}

export function proximoAdiamento(atual: Adiamento | null, agora = Date.now()): Adiamento {
  const vezes = (atual?.vezes ?? 0) + 1
  const dias = ESPERAS_DIAS[Math.min(vezes, ESPERAS_DIAS.length) - 1]
  return { ate: agora + dias * 864e5, vezes }
}

export const adiado = (a: Adiamento | null, agora = Date.now()) => !!a && a.ate > agora

function armazenamento(): Storage | null {
  try { return localStorage } catch { return null }
}

export function adiamentoDoUsuario(userId: string) {
  return lerAdiamento(armazenamento()?.getItem(chave(userId)) ?? null)
}

export function adiarPedido(userId: string, agora = Date.now()) {
  const a = proximoAdiamento(adiamentoDoUsuario(userId), agora)
  try { armazenamento()?.setItem(chave(userId), JSON.stringify(a)) } catch { /* armazenamento indisponível */ }
  return a
}

/** Ativou (ou o aparelho passou a receber): zera a contagem de recusas. */
export function limparAdiamento(userId: string) {
  try { armazenamento()?.removeItem(chave(userId)) } catch { /* armazenamento indisponível */ }
}
