// Sinal de vida da janela do portal. O Compras.gov.br manda pela conexão ao vivo (WebSocket) a hora de
// Brasília a cada minuto, em qualquer página logada. Se esse "relógio" para, a página parou de receber a
// sala (queda de internet, Windows suspendeu a rede, servidor derrubou a conexão) mesmo que a tela ainda
// mostre o usuário logado. Este módulo só decide; quem recarrega a janela é o main.cjs.

// Erros do Chromium que indicam rede caída (não erro do portal).
const ERRO_DE_REDE = /ERR_(INTERNET_DISCONNECTED|NETWORK_CHANGED|NETWORK_IO_SUSPENDED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|CONNECTION_(RESET|CLOSED|REFUSED|TIMED_OUT|ABORTED|FAILED)|TIMED_OUT|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED|SOCKET_NOT_CONNECTED|NETWORK_ACCESS_DENIED|EMPTY_RESPONSE)/

const SEM_RELOGIO_MS = 150_000 // o relógio chega a cada 60 s: dois perdidos e meio = conexão morta
const SEM_SOCKET_MS = 30_000 // a página costuma reabrir o WebSocket sozinha em poucos segundos
const FALHA_RECENTE_MS = 30_000
const ESPERA_RECARGA_MS = [15_000, 30_000, 60_000, 120_000, 300_000]
const CARREGANDO_MS = 45_000 // depois de recarregar, espera a página montar antes de julgar de novo

/**
 * relogio = o portal manda um sinal pelo WebSocket a cada minuto (só o Compras.gov.br). Nos outros, sala quieta é
 * normal: recarregar por silêncio derrubaria a página no meio da disputa.
 */
function criarVigiaConexao({ relogio = true } = {}) {
  const sockets = new Set()
  let viuSocket = false
  let ultimoSinal = null
  let semSocketDesde = 0
  let ultimaFalha = 0
  let erroFalha = ''
  let suspeito = false // voltou de suspensão: a conexão antiga não vale mais
  let aguardando = false // recarregou: só volta a 'ok' quando chegar sinal de verdade
  let recarregadoEm = 0
  let tentativas = 0
  let estado = 'ok'

  const sinal = (agora) => { ultimoSinal = agora; ultimaFalha = 0; suspeito = false; aguardando = false; tentativas = 0 }

  return {
    get estado() { return estado },
    get tentativas() { return tentativas },
    get erro() { return erroFalha },
    socketAberto(id, agora) { sockets.add(id); viuSocket = true; semSocketDesde = 0; if (ultimoSinal == null) ultimoSinal = agora; if (!relogio) sinal(agora) },
    socketFechado(id, agora) { sockets.delete(id); if (!sockets.size && !semSocketDesde) semSocketDesde = agora },
    /** Mensagem recebida pelo WebSocket (o relógio ou um evento da sala). */
    quadro(agora) { sinal(agora) },
    /** Resposta HTTP do portal que chegou: a rede funciona. */
    respostaOk(agora) { if (!relogio) { ultimaFalha = 0; suspeito = false; if (aguardando) sinal(agora) } else if (!viuSocket) sinal(agora); else { ultimaFalha = 0 } },
    falha(erro, agora) {
      if (!ERRO_DE_REDE.test(String(erro ?? ''))) return false
      ultimaFalha = agora; erroFalha = String(erro)
      return true
    },
    /** O Windows voltou da suspensão (ou a rede voltou): a conexão anterior provavelmente morreu. */
    retomou() { suspeito = true },
    /** A janela foi para outra página: sair da sala fecha o WebSocket dela, e isso não é queda. */
    navegou() { if (relogio) return; sockets.clear(); viuSocket = false; semSocketDesde = 0 },
    /** A janela foi recarregada: os sockets antigos não existem mais. */
    recarregou(agora) { sockets.clear(); semSocketDesde = agora; recarregadoEm = agora; tentativas++ },
    /**
     * Decide o estado. online = o Windows diz que há rede; logado = o programa considera a sessão aberta.
     * Devolve { estado: 'ok' | 'sem_internet' | 'sem_sinal', mudou, recarregar }.
     */
    avaliar(agora, { online, logado }) {
      const anterior = estado
      let problema = false
      if (logado) {
        if (suspeito || aguardando) problema = true
        if (ultimaFalha && agora - ultimaFalha < FALHA_RECENTE_MS) problema = true
        if (viuSocket && !sockets.size && semSocketDesde && agora - semSocketDesde > SEM_SOCKET_MS) problema = true
        if (relogio && viuSocket && ultimoSinal != null && agora - ultimoSinal > SEM_RELOGIO_MS) problema = true
      }
      estado = !problema ? 'ok' : online === false ? 'sem_internet' : 'sem_sinal'
      const espera = ESPERA_RECARGA_MS[Math.min(Math.max(tentativas - 1, 0), ESPERA_RECARGA_MS.length - 1)]
      const recarregar = estado === 'sem_sinal' && agora - recarregadoEm > Math.max(espera, CARREGANDO_MS * (tentativas > 0 ? 1 : 0))
      if (recarregar) { suspeito = false; aguardando = true; ultimaFalha = 0; ultimoSinal = agora }
      return { estado, mudou: estado !== anterior, recarregar }
    },
  }
}

module.exports = { criarVigiaConexao, ERRO_DE_REDE, SEM_RELOGIO_MS }
