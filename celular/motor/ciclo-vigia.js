// Guardas independentes: um ciclo lento do portal não bloqueia os sinais seguintes e não executa
// duas leituras em paralelo. O sinal só confirma que este aparelho respondeu ao LicitaForce.
// Um sinal preso (resposta que nunca chega) não pode calar o aparelho: passado [prazoSinalMs], o ciclo seguinte
// tenta de novo em vez de esperar para sempre.
export function criarCicloVigia({ sinalizar, acompanhar, erroSinal, erroLeitura, concluir, agora = Date.now, prazoSinalMs = 90_000 }) {
  let sinalDesde = 0
  let leituraPendente = false
  return async function ciclo() {
    if (sinalDesde && agora() - sinalDesde < prazoSinalMs) return
    const meu = sinalDesde = agora()
    let contexto
    try { contexto = await sinalizar() }
    catch (e) { erroSinal(e) }
    finally { if (sinalDesde === meu) sinalDesde = 0; concluir() }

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

// Só uma sessão Vigia ainda ativa pode receber o sinal. Escrita com zero linhas também é falha:
// a sala pode ter assumido o pregão entre a leitura no portal e a gravação.
export async function confirmarSinalDeLeitura({ obterSessao, registrarSinal, registrarAparelho, vigente }) {
  const erro = () => new Error('Não foi possível confirmar a leitura no LicitaForce.')
  if (!vigente()) throw erro()
  const sessao = await obterSessao()
  if (!vigente() || !sessao?.id) throw erro()
  if (sessao.situacao === 'acompanhando' && registrarAparelho) {
    // A sala permanece do PC; a leitura do Android é comprovada na própria linha de dispositivo.
    if (!await registrarAparelho() || !vigente()) throw erro()
    return
  }
  if (sessao.situacao !== 'vigia') throw erro()
  const { data, error } = await registrarSinal(sessao.id)
  if (error || data?.id !== sessao.id || !vigente()) throw erro()
}

export const chaveUltimaLeitura = (usuario, org) => 'ultimaLeitura:' + usuario + ':' + org

// A pulsação normal e a prova de leitura compartilham o JSON do aparelho. Serializar evita
// que uma pulsação atrasada apague a prova nova. Só guardamos carimbo após resposta da linha certa.
export function criarPublicacaoDeLeitura(gravar) {
  let fila = Promise.resolve()
  let ultima = null
  return ({ org, usuario, nome, aparelho, lidaEm, vigente }) => {
    const tarefa = fila.then(async () => {
      if (!vigente()) return null
      const anterior = ultima?.org === org && ultima?.usuario === usuario && ultima?.nome === nome ? ultima.lidaEm : null
      const ap = await gravar({ org, usuario, nome, aparelho, lidaEm: lidaEm ?? anterior, leituraConfirmada: !!lidaEm })
      if (!vigente() || (aparelho && ap?.id !== aparelho)) return null
      if (ap?.id && lidaEm) ultima = { org, usuario, nome, lidaEm }
      return ap
    })
    fila = tarefa.catch(() => null)
    return tarefa
  }
}
