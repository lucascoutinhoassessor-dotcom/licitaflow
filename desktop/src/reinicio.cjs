// Contagem para instalar a atualização baixada: o aviso aparece na tela, conta 60 segundos e o programa
// reinicia já na versão nova. Com a máquina de lances ligada (fora da demonstração), a contagem espera ela parar.
const ESPERA_MS = 60_000
const ADIAR_MS = 10 * 60_000

/**
 * ocupada()  — a máquina de lances está ligada
 * instalar() — fecha, instala e abre de novo
 * aoMudar({ comecou }) — redesenhar a tela; comecou = a contagem acabou de começar (traz a janela para a frente)
 */
function criarReinicio({ ocupada, instalar, aoMudar, agora = Date.now, relogio = { setTimeout, clearTimeout } }) {
  const estado = { reiniciarEm: null, adiadoAte: null, aguardandoMaquina: false }
  let timer = null

  const cancelar = () => { if (timer) relogio.clearTimeout(timer); timer = null; estado.reiniciarEm = null }

  /** Chamada quando a atualização fica pronta e de tempos em tempos enquanto ela espera. */
  function conferir() {
    if (ocupada()) {
      const mudou = !estado.aguardandoMaquina || estado.reiniciarEm != null
      cancelar()
      estado.aguardandoMaquina = true
      if (mudou) aoMudar({ comecou: false })
      return
    }
    const esperava = estado.aguardandoMaquina
    estado.aguardandoMaquina = false
    if (estado.reiniciarEm != null) return
    if (estado.adiadoAte != null && agora() < estado.adiadoAte) { if (esperava) aoMudar({ comecou: false }); return }
    estado.adiadoAte = null
    estado.reiniciarEm = agora() + ESPERA_MS
    timer = relogio.setTimeout(() => {
      timer = null
      if (ocupada()) { estado.reiniciarEm = null; conferir(); return }
      instalar()
    }, ESPERA_MS)
    aoMudar({ comecou: true })
  }

  function adiar() {
    cancelar()
    estado.adiadoAte = agora() + ADIAR_MS
    aoMudar({ comecou: false })
  }

  /** A instalação não abriu: some com a contagem (a tela mostra o aviso do bloqueio). */
  function limpar() { cancelar(); estado.adiadoAte = null; estado.aguardandoMaquina = false; aoMudar({ comecou: false }) }

  return { estado, conferir, adiar, limpar }
}

module.exports = { criarReinicio, ESPERA_MS, ADIAR_MS }
