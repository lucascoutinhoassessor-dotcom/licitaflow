/**
 * O perfil tem 1,4 s mesmo se o restante veio do cache, e só ganha tempo
 * enquanto o pedido já espera os indicadores públicos. Nunca repete a consulta.
 */
export async function consultarPerfilNaEspera(principal, limite, ler) {
  const teto = Math.min(2300, limite)
  const piso = Math.min(1400, teto)
  const controller = new AbortController()
  let pisoAtingido = false, principalPronto = false, finalizado = false
  const parar = () => {
    if (!finalizado) controller.abort(Object.assign(new Error('Tempo do perfil'), { name: 'TimeoutError' }))
  }
  const principalTerminou = () => {
    principalPronto = true
    if (pisoAtingido) parar()
  }
  void principal.then(principalTerminou, principalTerminou)
  const pisoTimer = setTimeout(() => {
    pisoAtingido = true
    if (principalPronto) parar()
  }, piso)
  const tetoTimer = setTimeout(parar, teto)
  let abortada
  try {
    const interrompida = new Promise((_, rejeitar) => {
      abortada = () => rejeitar(controller.signal.reason)
      controller.signal.addEventListener('abort', abortada, { once: true })
    })
    return await Promise.race([Promise.resolve().then(() => ler(teto, controller.signal)), interrompida])
  } finally {
    finalizado = true
    clearTimeout(pisoTimer)
    clearTimeout(tetoTimer)
    controller.signal.removeEventListener('abort', abortada)
  }
}

/** Consulta independente. O timeout local também encerra a espera por transporte que ignora abort. */
export async function consultarPerfilComPrazo(ms, ler) {
  const controller = new AbortController()
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(() => ler(ms, controller.signal)),
      new Promise((_, rejeitar) => {
        timer = setTimeout(() => {
          const erro = Object.assign(new Error('Tempo do perfil'), { name:'TimeoutError' })
          controller.abort(erro)
          rejeitar(erro)
        }, ms)
      }),
    ])
  } finally { clearTimeout(timer) }
}
