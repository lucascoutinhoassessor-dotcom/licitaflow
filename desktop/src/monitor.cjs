// Observa a janela do portal pelo protocolo de depuração do Chromium (o mesmo das ferramentas do
// desenvolvedor): lê as respostas dos serviços da sala e as mensagens do WebSocket que a própria página
// recebeu. Não faz chamadas ao portal, não lê senha nem guarda o token de acesso.
const fs = require('node:fs')
const path = require('node:path')

const LIMITE_CORPO = 2_000_000
const LIMITE_AMOSTRA_DIA = 20 * 1024 * 1024
// A janela (ou o popup do portal) fechou ou trocou de processo no meio de um comando: não é erro do usuário.
const alvoSumiu = (e) => /target closed|No resource with given identifier|No data found|not attached|detached/i.test(String(e?.message ?? e))

function criarAmostrador(pasta) {
  // Modo descoberta: guarda no computador do cliente amostras do que o portal mandou, para ajustar o conector.
  return (registro) => {
    try {
      fs.mkdirSync(pasta, { recursive: true })
      const arq = path.join(pasta, new Date().toISOString().slice(0, 10) + '.jsonl')
      if (fs.existsSync(arq) && fs.statSync(arq).size > LIMITE_AMOSTRA_DIA) return
      fs.appendFileSync(arq, JSON.stringify({ em: new Date().toISOString(), ...registro, corpo: String(registro.corpo ?? '').slice(0, 20000) }) + '\n')
    } catch { /* amostra é opcional */ }
  }
}

/**
 * Liga o monitor numa janela. Callbacks:
 *  aoLogin()                        — o portal aceitou uma requisição autenticada
 *  sessaoAtiva()                    — estado atual da sessão no aplicativo
 *  aoChave(chave, url)              — a página abriu uma compra
 *  aoEventos(chave, eventos)        — novidades lidas pelo conector
 *  aoErro(mensagem)
 *  aoResposta(url)                  — resposta de um serviço da sala (o vigia do chat aprende o endereço)
 *  habilitado()                    — licença do portal válida (não ler o conteúdo se não estiver)
 *  ignorar(url)                     — true para respostas pedidas pelo vigia do chat
 *  aoEnvio(pedido)                  — a página enviou dados (POST/PUT); true = quer a resposta
 *  aoRespostaEnvio(id, status, corpo) — resposta do envio pedido em aoEnvio (corpo null = falhou)
 *  aoRede(tipo, id, erro)           — sinal de vida da conexão: 'ws_aberto', 'ws_fechado', 'ws_quadro', 'ok', 'falha'
 */
function monitorar(wc, conector, { contexto, aoLogin, sessaoAtiva, aoChave, aoEventos, aoErro, aoLido, amostrar, aoResposta, ignorar, aoRede, aoEnvio, aoRespostaEnvio, habilitado = () => true }) {
  const dbg = wc.debugger
  const respostas = new Map()
  const sockets = new Map()
  const pedidosAutenticados = new Set()
  const envios = new Map() // envio observado → status da resposta
  let logado = false
  let ultimaChave = null

  try { dbg.attach('1.3') } catch (e) { aoErro?.('Não foi possível acompanhar a janela: ' + e.message); return () => {} }
  dbg.sendCommand('Network.enable', { maxResourceBufferSize: 5_000_000, maxTotalBufferSize: 50_000_000 }).catch((e) => { if (!alvoSumiu(e)) aoErro?.(e.message) })

  const chaveVista = (url) => {
    const c = conector.chaveDaUrl(url)
    if (c && c !== ultimaChave) { ultimaChave = c; aoChave?.(c, url) }
    return c
  }

  // aoLido: depois de cada resposta lida (o espelho das propostas não gera eventos, mas muda a tela).
  const tratar = (chave, r) => { const c = r.chave ?? chave ?? ultimaChave; if (c && r.eventos.length) aoEventos?.(c, r.eventos); aoLido?.() }

  dbg.on('message', async (_ev, metodo, p) => {
    try {
      if (!habilitado()) { respostas.clear(); sockets.clear(); pedidosAutenticados.clear(); envios.clear(); return }
      if (metodo === 'Network.requestWillBeSent') {
        chaveVista(p.request.url)
        // O mesmo requestId pode ser reutilizado num redirecionamento para o login.
        pedidosAutenticados.delete(p.requestId)
        if (conector.indicaLogin(p.request.url, p.request.headers)) pedidosAutenticados.add(p.requestId)
        // Navegação de página inteira (formulário comum) não é observada: não dá para repetir sem sair da sala.
        if (aoEnvio && /^(POST|PUT|PATCH)$/.test(p.request.method ?? '') && p.type !== 'Document' && conector.paginaDoPortal(p.request.url)) {
          const pedido = { id: p.requestId, url: p.request.url, metodo: p.request.method, cabecalhos: p.request.headers, corpo: p.request.postData }
          if (aoEnvio(pedido)) envios.set(p.requestId, 0)
        }
      } else if (metodo === 'Network.responseReceived') {
        if (envios.has(p.requestId)) envios.set(p.requestId, p.response.status)
        if (pedidosAutenticados.delete(p.requestId)) {
          if (p.response.status === 401) logado = false
          // Reentrar numa SPA não recarrega a janela. O vigia pode ter recusado a sessão
          // desde o primeiro login; uma resposta aceita permite reconhecer o novo login.
          if ((p.response.status >= 200 && p.response.status < 300 || p.response.status === 304) && (!logado || sessaoAtiva?.() === false)) {
            logado = true
            aoLogin?.()
          }
        }
        if (conector.interessa(p.response.url) && p.type !== 'Preflight' && p.response.status < 400) {
          aoRede?.('ok')
          aoResposta?.(p.response.url)
          // Leituras do vigia do chat são tratadas por ele (não abrem sessão de sala).
          if (!ignorar?.(p.response.url)) respostas.set(p.requestId, p.response.url)
        }
      } else if (metodo === 'Network.loadingFinished') {
        pedidosAutenticados.delete(p.requestId)
        const url = respostas.get(p.requestId)
        const envio = envios.get(p.requestId)
        envios.delete(p.requestId)
        if (envio != null) {
          let corpo = null
          try { const r = await dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId }); corpo = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body } catch (e) { if (envio !== 204) throw e; corpo = '' } finally { aoRespostaEnvio?.(p.requestId, corpo == null ? 0 : envio, corpo) }
        }
        if (!url) return
        respostas.delete(p.requestId)
        if (p.encodedDataLength > LIMITE_CORPO) return
        const r = await dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId })
        if (!habilitado()) return
        const corpo = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body
        amostrar?.({ tipo: 'http', url, corpo })
        tratar(conector.chaveDaUrl(url), conector.lerResposta(url, corpo, contexto()))
      } else if (metodo === 'Network.loadingFailed') {
        if (!p.canceled) aoRede?.('falha', p.requestId, p.errorText)
        if (envios.delete(p.requestId)) aoRespostaEnvio?.(p.requestId, 0, null)
        respostas.delete(p.requestId)
        pedidosAutenticados.delete(p.requestId)
      } else if (metodo === 'Network.webSocketCreated') {
        if (conector.interessaWs(p.url)) { sockets.set(p.requestId, p.url); aoRede?.('ws_aberto', wc.id + ':' + p.requestId) }
      } else if (metodo === 'Network.webSocketFrameReceived') {
        const url = sockets.get(p.requestId)
        if (!url) return
        aoRede?.('ws_quadro')
        if (p.response.opcode !== 1) return
        amostrar?.({ tipo: 'ws', url, corpo: p.response.payloadData })
        tratar(null, conector.lerQuadroWs(p.response.payloadData, contexto()))
      } else if (metodo === 'Network.webSocketFrameSent') {
        // Só para a amostra local: mostra se o portal manda lances pelo canal ao vivo. Nada com cara de segredo.
        const url = sockets.get(p.requestId), dado = String(p.response?.payloadData ?? '')
        if (url && aoEnvio && /lance|bid|ofert/i.test(dado) && !/token|senha|password|authorization/i.test(dado)) amostrar?.({ tipo: 'ws_envio', url, corpo: dado })
      } else if (metodo === 'Network.webSocketClosed') {
        if (sockets.delete(p.requestId)) aoRede?.('ws_fechado', wc.id + ':' + p.requestId)
      }
    } catch (e) {
      // Corpo já descartado pela página ou janela fechada: segue sem esse pedaço.
      if (!alvoSumiu(e)) aoErro?.(e.message)
    }
  })

  dbg.on('detach', (_ev, motivo) => {
    if (motivo !== 'target closed') aoErro?.('O acompanhamento da janela foi interrompido (' + motivo + '). Feche e abra a janela do portal de novo.')
  })

  return () => { try { dbg.detach() } catch { /* já fechada */ } }
}

module.exports = { monitorar, criarAmostrador, alvoSumiu }
