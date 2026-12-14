// Envolve apenas a tentativa iniciada pelo painel. Não altera window.fetch, sessão do portal,
// cookies, outras abas ou chamadas que a própria página do Compras.gov.br fez.
export function codigoComPrazo(codigo, ms) {
  const prazo = Math.max(1, Math.min(40_000, Math.trunc(ms) || 40_000))
  return `(async () => {
    const controlador = new AbortController();
    let timer;
    try {
      const expirou = new Promise((resolve) => {
        timer = setTimeout(() => {
          controlador.abort();
          resolve([{ url: null, ok: false, status: 0, erro: 'tempo de leitura excedido' }]);
        }, ${prazo});
      });
      const fetchDaTentativa = (url, opcoes) => {
        if (controlador.signal.aborted) return Promise.reject(new Error('tempo de leitura excedido'));
        return globalThis.fetch(url, { ...opcoes, signal: controlador.signal });
      };
      const leitura = Promise.resolve().then(() => ((fetch) => (${codigo}))(fetchDaTentativa));
      return await Promise.race([expirou, leitura]);
    } finally { clearTimeout(timer); }
  })()`
}

// Um ciclo normal, uma conta, sem agendar requisição adicional. Repetições do mesmo evento
// ficam juntas; a compra ainda precisa respeitar o intervalo mínimo e o máximo do ciclo.
export function criarRetomadaPortal() {
  let contaPendente = null
  return {
    marcar(conta) { if (conta) contaPendente = conta },
    consumir(conta) {
      const retomar = !!conta && contaPendente === conta
      contaPendente = null
      return retomar
    },
    limpar() { contaPendente = null },
  }
}
