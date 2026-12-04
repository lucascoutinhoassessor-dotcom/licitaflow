// Conectores de BLL, BNC, Licitanet e Portal de Compras Públicas (fase de acompanhamento).
// Como o do Compras.gov, não fazem nenhuma chamada própria ao portal: leem as respostas e as mensagens do
// WebSocket que a própria página da sala (logada pelo usuário) já recebeu.
// O formato das salas desses portais ainda não foi visto numa disputa ao vivo. Por isso:
//  - a leitura procura os campos pelos nomes prováveis (a mesma leitura tolerante do Compras.gov);
//  - só lê itens e chat em endereços que parecem da sala (sala, disputa, lance, chat…), para não confundir
//    listas de processos com itens em disputa;
//  - a sessão no LicitaForce só nasce quando aparece algo da sala (não a cada processo aberto);
//  - o modo descoberta guarda amostras no computador do cliente para ajustar o conector depois;
//  - lances automáticos ficam desligados até conhecermos o envio de lance de cada portal.
'use strict'
const cg = require('./comprasgov.cjs')
const { objetos, pegar, lerMensagem, lerItem, lerRanking, K_TEXTO } = cg.interno

const ESTATICO = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map)(\?|$)/i
const URL_SALA = /sala|disput|lance|lote|item|sess(ao|ion)|room|bid|pregao|chat|mensag|hub|signalr|socket|cronometro|ranking|classifica/i
const URL_CHAT = /chat|mensag/i
const URL_LOGIN = /login|entrar|acesso|signin|auth/i

const host = (url) => { try { return new URL(url).hostname } catch { return '' } }
const limparChave = (v) => String(v ?? '').replace(/[^A-Za-z0-9._/-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

/**
 * Cria o conector de um portal.
 * cfg = { id, nome, hosts: RegExp, entradas: { producao, treinamento? }, chave: [RegExp...] (grupo 1 = id do processo) }
 */
function criarConectorGenerico(cfg) {
  const paginaDoPortal = (url) => cfg.hosts.test(host(url))

  /** Id do processo no endereço (parâmetro ou trecho do caminho), já no formato aceito pelo LicitaForce. */
  function chaveDaUrl(url) {
    if (!paginaDoPortal(url)) return null
    for (const re of cfg.chave) {
      const m = String(url).match(re)
      if (m && m[1]) { const c = limparChave(decodeURIComponent(m[1])); if (c.length >= 3) return c }
    }
    return null
  }

  const interessa = (url) => paginaDoPortal(url) && !ESTATICO.test(url)
  const interessaWs = (url) => paginaDoPortal(url)

  /** Logado: chamadas com cabeçalho de autorização, ou páginas internas (fora do login) do portal. */
  const indicaLogin = (url, cabecalhos) => paginaDoPortal(url) && (
    Object.keys(cabecalhos ?? {}).some((k) => k.toLowerCase() === 'authorization') ||
    (/sala|disput|painel|dashboard|fornecedor|meus|minhas|process\/|processo/i.test(new URL(url).pathname) && !URL_LOGIN.test(new URL(url).pathname)))

  const tituloDaChave = (chave) => `${cfg.nome} · processo ${String(chave).slice(0, 24)}`

  /** Lê um JSON já decodificado vindo de um endereço da sala. */
  function lerJson(url, json, ctx, chave) {
    const eventos = []
    const vistos = new Set()
    const chat = URL_CHAT.test(url)
    const doRanking = chat ? new Set() : lerRanking(json, url, ctx, chave)
    for (const o of objetos(json)) {
      if (doRanking.has(o)) continue
      const ev = chat || pegar(o, K_TEXTO) ? lerMensagem(o, ctx, url) : null
      const lista = ev ? [ev] : chat || !chave ? [] : lerItem(o, ctx, chave, null)
      for (const e of lista) if (!vistos.has(e.impressao)) { vistos.add(e.impressao); eventos.push(e) }
    }
    return eventos
  }

  /** Resposta HTTP de um serviço do portal. */
  function lerResposta(url, corpo, ctx) {
    const daUrl = chaveDaUrl(url)
    if (daUrl) ctx.ultimaChave = daUrl
    const chave = daUrl ?? ctx.ultimaChave ?? null
    if (!URL_SALA.test(url)) return { chave: null, eventos: [] }
    let json
    try { json = typeof corpo === 'string' ? JSON.parse(corpo) : corpo } catch { return { chave: null, eventos: [] } }
    if (json == null || typeof json !== 'object') return { chave: null, eventos: [] }
    const eventos = lerJson(url, json, ctx, chave)
    return { chave: eventos.length ? chave : null, eventos }
  }

  /** Quadros do WebSocket: SignalR (registros separados por \x1e), Socket.IO ("42[...]") ou JSON puro. */
  function lerQuadroWs(dados, ctx) {
    const s = String(dados ?? '')
    const partes = s.includes('\u001e') ? s.split('\u001e') : [s]
    const eventos = []
    for (let p of partes) {
      p = p.trim()
      if (!p) continue
      if (/^\d+[[{]/.test(p)) p = p.replace(/^\d+/, '') // Socket.IO
      if (!/^[[{]/.test(p)) continue
      let json
      try { json = JSON.parse(p) } catch { continue }
      if (json?.type === 6 || json?.type === 7) continue // ping/fechamento do SignalR
      const alvo = String(json?.target ?? (Array.isArray(json) ? json[0] : '') ?? '')
      const url = `ws://${cfg.id}/${URL_CHAT.test(alvo) ? 'chat' : 'sala'}/${alvo}`
      eventos.push(...lerJson(url, json, ctx, ctx.ultimaChave ?? null))
    }
    return { chave: eventos.length ? (ctx.ultimaChave ?? null) : null, eventos }
  }

  return {
    id: cfg.id, nome: cfg.nome, entradas: cfg.entradas, disputas: cfg.disputas ?? {},
    // Acompanhamento só: a sessão nasce com o primeiro evento e não há envio de lance automático ainda.
    sessaoSoComEventos: true, lances: false,
    paginaDoPortal, chaveDaUrl, interessa, interessaWs, indicaLogin, tituloDaChave, lerResposta, lerQuadroWs,
    itensDe: cg.itensDe, faseAberta: cg.faseAberta, faseFinal: cg.faseFinal, apiBaseDe: () => null,
    codigoEnviarLance() { throw new Error(`Lances automáticos no ${cfg.nome} ainda não estão disponíveis: por enquanto o programa acompanha a sala.`) },
  }
}

// Parâmetros comuns de id de processo nos endereços.
const PARAMS = /[?&](?:param1|idProcesso|processoId|processo|idLicitacao|licitacaoId|idPregao|pregaoId|idCertame|certameId|codigo|id)=([^&#]+)/i
const CAMINHO = /\/(?:sala|disputa|processo|process|licitacao|licitacoes|pregao|certame|room|lote)s?\/(?:[a-z-]+\/)?(\d{3,}|[a-f0-9-]{16,})(?:[/?#]|$)/i

const bll = criarConectorGenerico({
  id: 'bll', nome: 'BLL Compras', hosts: /(^|\.)(bllcompras\.com|bll\.org\.br)$/,
  entradas: { producao: 'https://bllcompras.com/Home/Login' }, chave: [PARAMS, CAMINHO],
})
const bnc = criarConectorGenerico({
  id: 'bnc', nome: 'BNC', hosts: /(^|\.)(bnccompras\.com|bnc\.org\.br)$/,
  entradas: { producao: 'https://bnccompras.com/Home/Login' }, chave: [PARAMS, CAMINHO],
})
const licitanet = criarConectorGenerico({
  id: 'licitanet', nome: 'Licitanet', hosts: /(^|\.)licitanet\.com\.br$/,
  entradas: { producao: 'https://licitanet.com.br/' }, chave: [PARAMS, CAMINHO],
})
const pcp = criarConectorGenerico({
  id: 'pcp', nome: 'Portal de Compras Públicas', hosts: /(^|\.)portaldecompraspublicas\.com\.br$/,
  entradas: { producao: 'https://operacao.portaldecompraspublicas.com.br/18/loginext/' }, chave: [PARAMS, CAMINHO],
})

module.exports = { criarConectorGenerico, bll, bnc, licitanet, pcp, limparChave }
