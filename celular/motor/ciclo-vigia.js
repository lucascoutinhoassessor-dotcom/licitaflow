// Guardas independentes: um ciclo lento do portal não bloqueia os sinais seguintes e não executa
// duas leituras em paralelo. O sinal só confirma que este aparelho respondeu ao LicitaForce.
export function criarCicloVigia({ sinalizar, acompanhar, erroSinal, erroLeitura, concluir }) {
  let sinalPendente = false
  let leituraPendente = false
  return async function ciclo() {
    if (sinalPendente) return
    sinalPendente = true
    let contexto
    try { contexto = await sinalizar() }
    catch (e) { erroSinal(e) }
    finally { sinalPendente = false; concluir() }

    if (!contexto || leituraPendente) return
    leituraPendente = true
    try { await acompanhar(contexto) }
    catch (e) { erroLeitura(e) }
    finally { leituraPendente = false; concluir() }
  }
}

// O servidor atual usa portais_logados também para eleger o aparelho. Não o manter elegível depois
// que o portal recusou a sessão ou após uma rodada sem nenhuma leitura confirmada, mesmo que o
// WebView ainda veja o token. Uma tentativa lenta ainda em andamento, por si só, não é uma queda.
export function estadoPortal(logado, loginRecusado, leituraFalhou) {
  const saude = !logado || loginRecusado ? 'sem_login' : leituraFalhou ? 'sem_leitura' : 'sem_falha_confirmada'
  return { portais_logados: saude === 'sem_falha_confirmada' ? ['comprasgov'] : [], leitura_portal: saude }
}
