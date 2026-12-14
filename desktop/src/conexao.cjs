// Limita chamadas ao LicitaForce, inclusive a renovação de sessão. Não repete
// escritas: a fila de eventos é quem confirma e tenta novamente no próximo ciclo.
function criarFetchComLimite(fetcher = globalThis.fetch, prazoMs = 15000) {
  return async (input, init = {}) => {
    const controller = new AbortController()
    const sinal = init.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined)
    let timer, cancelar
    const limite = new Promise((_, reject) => {
      cancelar = () => {
        const erro = sinal?.aborted ? sinal.reason : Object.assign(new Error('O LicitaForce demorou para responder. Tentaremos novamente.'), { name: 'TimeoutError' })
        controller.abort(erro)
        reject(erro)
      }
      timer = setTimeout(cancelar, prazoMs)
      sinal?.addEventListener('abort', cancelar, { once: true })
    })
    try {
      if (sinal?.aborted) { cancelar(); return await limite }
      return await Promise.race([limite, Promise.resolve().then(() => fetcher(input, { ...init, signal: controller.signal }))])
    } finally {
      clearTimeout(timer)
      sinal?.removeEventListener('abort', cancelar)
    }
  }
}

function mensagemErroDeConexao(erro) {
  const m = String(erro?.message ?? erro ?? '')
  if (erro?.name === 'TimeoutError' || erro?.status >= 500 || /^PGRST00[012]$/.test(erro?.code ?? '') || /upstream|timeout|timed? ?out|schema cache|servidor.*demor|LicitaForce demorou/i.test(m))
    return 'O servidor do LicitaForce está demorando para responder. A conexão será tentada novamente.'
  if (/fetch failed|failed to fetch|network|ENOTFOUND|ECONN|conex[aã]o|internet/i.test(m))
    return 'A conexão com o LicitaForce foi interrompida. Tentaremos novamente.'
  return null
}

module.exports = { criarFetchComLimite, mensagemErroDeConexao }
