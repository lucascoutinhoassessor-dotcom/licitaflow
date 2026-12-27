// Conectores de BLL, BNC, Licitanet e Portal de Compras Públicas (fase de acompanhamento).
// Como o do Compras.gov, não fazem nenhuma chamada própria ao portal: leem as respostas e as mensagens do
// WebSocket que a própria página da sala (logada pelo usuário) já recebeu.
// O formato das salas desses portais ainda não foi visto numa disputa ao vivo. Por isso:
//  - a leitura procura os campos pelos nomes prováveis (a mesma leitura tolerante do Compras.gov);
//  - só lê itens e chat em endereços que parecem da sala (sala, disputa, lance, chat…), para não confundir
//    listas de processos com itens em disputa;
//  - a sessão no LicitaForce só nasce quando aparece algo da sala (não a cada processo aberto);
//  - o modo descoberta guarda amostras no computador do cliente para ajustar o conector depois;
//  - o envio de lance é aprendido em cada item com o primeiro lance que o usuário dá à mão (aprendizLance.cjs);
//    sem isso a máquina só simula.
'use strict'
const crypto = require('node:crypto')
const cg = require('./comprasgov.cjs')
const { lerTabelas, abrirEmbrulho, decodificar } = require('./tabelas.cjs')
const { objetos, pegar, lerMensagem, lerItem, lerRanking, K_TEXTO } = cg.interno

const ESTATICO = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map)(\?|$)/i
const URL_SALA = /sala|disput|lance|lote|item|sess(ao|ion)|room|bid|pregao|chat|mensag|hub|signalr|socket|cronometro|ranking|classifica|batch|auction|message/i
const URL_CHAT = /chat|mensag|message/i
const URL_LOGIN = /login|entrar|acesso|signin|auth|\/realms\//i
// Consultas públicas da BLL/BNC: abertas sem login.
const URL_PUBLICA = /public|\/process\/process(view|information|batches)/i

const host = (url) => { try { return new URL(url).hostname } catch { return '' } }
/** Processo aberto na janela que mandou a resposta: o endereço da página vale mais que um id solto numa chamada. */
const chaveDaPagina = (ctx) => ctx.chavesPagina?.get(ctx.janela) ?? null
function lembrarChave(ctx, chave) {
  ctx.ultimaChave = chave
  if (ctx.janela == null) return
  if (!ctx.chavesVistas) ctx.chavesVistas = new Map()
  ctx.chavesVistas.set(ctx.janela, chave)
}
/** Com janelas identificadas, nunca usa o processo de outra janela. */
const chaveLembrada = (ctx) => (ctx.janela != null ? ctx.chavesVistas?.get(ctx.janela) : ctx.ultimaChave) ?? null
const decodificarUrl = (v) => { try { return decodeURIComponent(v) } catch { return String(v) } }
// BLL e BNC cifram o id do processo ("[gkz]…") com um código novo a cada acesso: não serve para reconhecer o pregão.
const CIFRADO = /^\[gkz\]/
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
      if (m && m[1]) {
        const bruto = decodificarUrl(m[1])
        if (CIFRADO.test(bruto)) return null
        const c = limparChave(bruto); if (c.length >= 3) return c }
    }
    return null
  }

  const interessa = (url) => paginaDoPortal(url) && !ESTATICO.test(url)
  const interessaWs = (url) => paginaDoPortal(url)

  /** Logado: chamadas com cabeçalho de autorização, ou páginas internas (fora do login) do portal. */
  const indicaLogin = (url, cabecalhos) => paginaDoPortal(url) && (
    Object.keys(cabecalhos ?? {}).some((k) => k.toLowerCase() === 'authorization') ||
    (/sala|disput|painel|dashboard|fornecedor|meus|minhas|process\/|processo/i.test(new URL(url).pathname) && !URL_LOGIN.test(new URL(url).pathname) && !URL_PUBLICA.test(new URL(url).pathname)))

  const tituloDaChave = (chave) => `${cfg.nome} · processo ${String(chave).slice(0, 60)}`

  /** "MUNICIPIO DE EXEMPLO 50PR2026 - BLLCOMPRAS" → "MUNICIPIO-DE-EXEMPLO-50PR2026", igual em todo acesso. */
  function chaveDoTitulo(titulo) {
    const m = cfg.titulo && decodificar(titulo).trim().match(cfg.titulo)
    if (!m) return null
    const orgao = m[1].normalize('NFD').replace(/[\u0300-\u036f]/g, ''), numero = limparChave(m[2])
    return `${limparChave(orgao).slice(0, 59 - numero.length)}-${numero}`
  }

  /** Sala sem título reconhecível: chave só desta visita à página (uma recarga vira outra, com a máquina parada). */
  function chaveDaVisita(url, ctx) {
    const cifrado = decodificarUrl((String(url).match(/[?&]param1=([^&#]+)/) ?? [])[1] ?? '')
    if (!CIFRADO.test(cifrado)) return null
    const c = 'sala-' + crypto.createHash('sha1').update(cifrado).digest('hex').slice(0, 16)
    lembrarChave(ctx, c)
    return c
  }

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
    if (daUrl) lembrarChave(ctx, daUrl)
    const embrulho = cfg.titulo ? abrirEmbrulho(corpo) : null
    const pagina = !embrulho && /^\s*<(!doctype|html)/i.test(String(corpo ?? '')) ? String(corpo) : null
    if (pagina && ctx.janela != null) {
      const doTitulo = chaveDoTitulo((pagina.match(/<title>([\s\S]*?)<\/title>/i) ?? [])[1] ?? '')
      if (doTitulo) lembrarChave(ctx, doTitulo)
    }
    const chave = chaveDaPagina(ctx) ?? daUrl ?? chaveLembrada(ctx) ?? (URL_SALA.test(url) ? chaveDaVisita(url, ctx) : null)
    if (!URL_SALA.test(url)) return { chave: null, eventos: [] }
    if (embrulho || pagina) {
      const eventos = lerJson(url, lerTabelas(embrulho?.html ?? pagina), ctx, chave)
      return { chave: eventos.length ? chave : null, eventos }
    }
    let json
    try { json = typeof corpo === 'string' ? JSON.parse(corpo) : corpo } catch { return { chave: null, eventos: [] } }
    if (json == null || typeof json !== 'object') return { chave: null, eventos: [] }
    const eventos = lerJson(url, json, ctx, chave)
    return { chave: eventos.length ? chave : null, eventos }
  }

  /** Quadros do WebSocket: SignalR (registros separados por \x1e), Socket.IO ("42[...]") ou JSON puro. */
  function lerQuadroWs(dados, ctx) {
    const s = String(dados ?? '')
    const chave = chaveDaPagina(ctx) ?? chaveLembrada(ctx)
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
      eventos.push(...lerJson(url, json, ctx, chave))
    }
    return { chave: eventos.length ? chave : null, eventos }
  }

  return {
    id: cfg.id, nome: cfg.nome, entradas: cfg.entradas, disputas: cfg.disputas ?? {},
    // A sessão nasce com o primeiro evento; o envio de lance é aprendido com o primeiro lance manual de cada item.
    sessaoSoComEventos: true, lances: true, lanceAprendido: true,
    paginaDoPortal, chaveDaUrl, chaveDoTitulo, interessa, interessaWs, indicaLogin, tituloDaChave, lerResposta, lerQuadroWs,
    itensDe: cg.itensDe, faseAberta: cg.faseAberta, faseFinal: cg.faseFinal, apiBaseDe: () => null,
    chaveDaJanela: (ctx) => chaveDaPagina(ctx) ?? chaveLembrada(ctx),
    /** null = pode enviar; texto = o que falta para a máquina dar lance de verdade neste item. */
    faltaParaLance: (ctx, chave, item) => (ctx.aprendiz?.modelo(chave, item) ? null
      : ctx.aprendiz?.exigeCaptcha(chave) ? `O ${cfg.nome} pede uma verificação (captcha) em cada lance desta sala: a máquina não pode enviar. Dê os lances à mão; o acompanhamento e os avisos continuam.`
      : ctx.aprendiz?.naoConfirmado(chave) ? `Vi um lance seu, mas a sala do ${cfg.nome} não confirmou de qual item era. Por segurança a máquina não envia: tente outro lance à mão ou siga pela janela do portal.`
      : `Dê o primeiro lance deste item à mão, na janela do ${cfg.nome}. A máquina confere que ele entrou na sala e segue sozinha a partir daí.`),
    codigoEnviarLance({ ctx, chave, item, valor }) {
      if (!ctx?.aprendiz?.modelo(chave, item)) throw new Error(`O envio de lance deste item no ${cfg.nome} ainda não foi aprendido.`)
      return ctx.aprendiz.codigo(chave, item, valor)
    },
    lerRespostaLance: (r, { ctx, chave, item }) => ctx.aprendiz.interpretar(r, chave, item),
  }
}

// Parâmetros comuns de id de processo nos endereços.
const PARAMS = /[?&](?:param1|idProcesso|processoId|processo|idLicitacao|licitacaoId|idPregao|pregaoId|idCertame|certameId|codigo|id)=([^&#]+)/i
const CAMINHO = /\/(?:sala|disputa|processo|process|licitacao|licitacoes|pregao|certame|room|lote)s?\/(?:[a-z-]+\/)?(\d{3,}|[a-f0-9-]{16,})(?:[/?#]|$)/i

// Título das páginas de processo da BLL e da BNC (mesmo sistema): órgão, número do edital e nome do portal.
const TITULO = /^(.*\S)\s+(\S*\d{4})\s+-\s+(?:BLL|BNC)\s*COMPRAS$/i

const bll = criarConectorGenerico({
  id: 'bll', nome: 'BLL Compras', hosts: /(^|\.)(bllcompras\.com|bll\.org\.br)$/, titulo: TITULO,
  entradas: { producao: 'https://bllcompras.com/Home/Login' }, chave: [PARAMS, CAMINHO],
})
const bnc = criarConectorGenerico({
  id: 'bnc', nome: 'BNC', hosts: /(^|\.)(bnccompras\.com|bnc\.org\.br)$/, titulo: TITULO,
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
