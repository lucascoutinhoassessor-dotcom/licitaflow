// Vigia do chat: lê, em rodízio, o chat do pregoeiro de TODAS as compras em que a empresa participa no
// Compras.gov.br, com a sessão que o próprio usuário abriu na janela do portal (que pode ficar escondida).
// Não depende da sala aberta. O token nunca sai da página: só o corpo do chat volta para o programa.
//
// O endereço do chat é aprendido do tráfego real da página (a primeira vez que o portal mostra um chat) e,
// até lá, o programa testa os endereços conhecidos do serviço comprasnet-mensagem.
const fs = require('node:fs')

const HOST_PORTAL = /^https:\/\/[a-z0-9.-]+\.(serpro\.gov\.br|compras\.gov\.br|comprasnet\.gov\.br)$/
const CANDIDATOS = ['{origem}/comprasnet-mensagem/v2/chat/{chave}', '{origem}/comprasnet-mensagem/api/v2/chat/{chave}']
const MODELO_OK = /^\{origem\}\/comprasnet-mensagem\/[A-Za-z0-9/_.{}-]+$/
const MIN = 60_000
const VISTOS_POR_COMPRA = 600
const ENCERRADA = /homolog|revog|anulad|desert|fracass|cancel/i

/** Data do portal (Brasília sem fuso) ou ISO em milissegundos. */
function msBrasilia(s) {
  if (!s) return NaN
  const t = String(s)
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(t) ? t : `${t}-03:00`)
}

/**
 * Modelo de endereço a partir de um pedido real da página ao serviço de mensagens.
 * Ex.: https://cnetmobile.../comprasnet-mensagem/v2/chat/15841905900122026/itens/3?x=1 → {origem}/comprasnet-mensagem/v2/chat/{chave}/itens/{item}
 */
function aprenderModelo(url, chave) {
  let u
  try { u = new URL(url) } catch { return null }
  if (!HOST_PORTAL.test(u.origin) || !/^\d{17}$/.test(String(chave ?? ''))) return null
  if (!/\/comprasnet-mensagem\//.test(u.pathname) || !u.pathname.includes(chave)) return null
  const modelo = `{origem}${u.pathname.replace(/\/+$/, '')}`.replace(chave, '{chave}').replace(/\/itens\/\d{1,5}(?=\/|$)/, '/itens/{item}')
  // Endereços com outros números (ids de mensagem, páginas) não servem de modelo para outras compras.
  if (!MODELO_OK.test(modelo) || /\d{6,}/.test(modelo.replace('{chave}', ''))) return null
  return modelo
}

/** Endereços de uma compra a partir do modelo (um por item quando o chat do portal é por item). */
function urlsDe(modelo, origem, chave, itens = []) {
  if (!MODELO_OK.test(String(modelo)) || !HOST_PORTAL.test(String(origem)) || !/^\d{17}$/.test(String(chave))) return []
  const base = modelo.replace('{origem}', origem).replace('{chave}', chave)
  if (!base.includes('{item}')) return [base]
  return [...new Set(itens.map(String).filter((i) => /^\d{1,5}$/.test(i)))].slice(0, 60).map((i) => base.replace('{item}', i))
}

/**
 * De quanto em quanto tempo ler o chat desta participação (null = não precisa ler).
 * Perto e depois da abertura da sessão: a cada 2 minutos; julgamento recente/diligência: 5; resto: 15; antigas: 60.
 * Paradas há mais de 180 dias (sem diligência) saem do vigia: o portal deixa compras antigas para sempre em
 * "seleção de fornecedores" sem homologar (ex.: dispensas de 2022), e o chat delas não responde como chat.
 */
const DIA = 24 * 3600e3
const MAX_IDADE = 180 * DIA
function intervaloDe(p, agora = new Date()) {
  if (!p || p.homologada || ENCERRADA.test(p.situacao ?? '')) return null
  const t = agora.getTime()
  const abertura = msBrasilia(p.abertura ?? p.fimPropostas)
  if (Number.isNaN(abertura)) return 15 * MIN
  if (t < abertura - 30 * MIN) return null // a sala ainda não abriu: não há chat
  const fim = msBrasilia(p.fimDisputa)
  const idade = t - (Number.isNaN(fim) ? abertura : Math.max(abertura, fim))
  if (p.diligencia) return t <= abertura + 12 * 3600e3 ? 2 * MIN : 5 * MIN
  if (idade > MAX_IDADE) return null
  if (t <= abertura + 12 * 3600e3) return 2 * MIN
  if (p.julgamentoIniciado && idade <= 90 * DIA) return 5 * MIN
  if (idade <= 30 * DIA) return 15 * MIN
  return 60 * MIN
}

/** Participações cuja leitura venceu, as mais atrasadas primeiro. */
function devidas(participacoes, estado, agora = new Date(), max = 3) {
  const t = agora.getTime()
  return participacoes
    .map((p) => {
      const iv = intervaloDe(p, agora)
      if (iv == null || !p.origem || !HOST_PORTAL.test(p.origem)) return null
      const e = estado[p.chave] ?? {}
      // Falhas seguidas espaçam a leitura (até 1 hora) para não insistir num endereço que não responde.
      const espera = e.falhas ? Math.min(60 * MIN, iv * 2 ** Math.min(e.falhas, 5)) : iv
      const vence = (e.lidoEm ?? 0) + espera
      return t >= vence ? { p, atraso: t - vence } : null
    })
    .filter(Boolean)
    .sort((a, b) => b.atraso - a.atraso)
    .slice(0, max)
    .map((x) => x.p)
}

/**
 * Código executado DENTRO da página logada: pede o chat com o token da própria página.
 * Só endereços do serviço de mensagens; devolve status e corpo, nunca o token.
 */
function codigoLerChat(urls) {
  const lista = urls.filter((u) => /^https:\/\/[a-z0-9.-]+\.(serpro\.gov\.br|compras\.gov\.br|comprasnet\.gov\.br)\/comprasnet-mensagem\/[A-Za-z0-9/_.-]+$/.test(u)).slice(0, 60)
  if (!lista.length) throw new Error('Endereço do chat inválido')
  return `(async () => {
    const t = sessionStorage.getItem('accessToken');
    if (!t) return [{ url: null, ok: false, status: 0, sessao: false }];
    const saida = [];
    for (const url of ${JSON.stringify(lista)}) {
      try {
        const r = await fetch(url, { headers: { Authorization: 'Bearer ' + t, Accept: 'application/json' }, cache: 'no-store' });
        const corpo = r.ok ? await r.text() : '';
        saida.push({ url, ok: r.ok, status: r.status, grande: corpo.length > 1500000, corpo: corpo.length > 1500000 ? '' : corpo });
      } catch (e) { saida.push({ url, ok: false, status: 0, erro: String((e && e.message) || e).slice(0, 200) }); }
    }
    return saida;
  })()`
}

/** Só uma negativa inequívoca encerra o estado autenticado; um item proibido não é um logout. */
function sessaoRecusada(respostas) {
  if (!Array.isArray(respostas) || !respostas.length) return false
  return respostas.some((r) => r?.sessao === false) || respostas.every((r) => r?.status === 401)
}

/** A resposta parece um chat (lista de mensagens ou objeto com lista)? Página HTML ou erro não serve. */
function pareceChat(corpo) {
  try {
    const j = JSON.parse(corpo)
    if (Array.isArray(j)) return true
    return !!j && typeof j === 'object' && Object.values(j).some(Array.isArray)
  } catch { return false }
}

/**
 * Resposta 2xx sem conteúdo (corpo vazio, "null" ou "{}"): chat sem mensagens. Só vale para o endereço aprendido
 * do próprio portal; com um endereço de teste seria impossível distinguir de um endereço errado.
 */
function chatVazio(corpo) {
  const t = String(corpo ?? '').trim()
  return t === '' || t === 'null' || t === '{}'
}

/** Formato de um corpo que não parece chat, sem o conteúdo (só tipo, tamanho e nomes de campos). */
function formatoDe(corpo) {
  const t = String(corpo ?? '')
  if (!t.trim()) return 'corpo vazio'
  if (/^\s*</.test(t)) return `HTML (${t.length} caracteres)`
  let j
  try { j = JSON.parse(t) } catch { return `texto (${t.length} caracteres)` }
  if (j === null) return 'null'
  if (typeof j !== 'object') return typeof j
  const chaves = Object.keys(j).slice(0, 8).map((k) => k.replace(/[^\w.-]/g, '').slice(0, 30))
  return chaves.length ? `objeto {${chaves.join(', ')}}` : 'objeto vazio'
}

/**
 * Separa as mensagens novas. Primeira leitura de uma compra: guarda a referência; só as das últimas 24 h vão para
 * o histórico e só as dos últimos 30 minutos avisam (nada de enxurrada de mensagens antigas).
 */
function separarNovos(eventos, anterior, agora = new Date()) {
  const t = agora.getTime()
  const primeira = !anterior?.vistos
  const vistos = new Set(anterior?.vistos ?? [])
  const novos = eventos.filter((e) => !vistos.has(e.impressao) && (!primeira || Date.parse(e.quando) >= t - 24 * 3600e3))
  const avisar = novos.filter((e) => Date.parse(e.quando) >= t - (primeira ? 30 * MIN : 2 * 3600e3))
  for (const e of eventos) vistos.add(e.impressao)
  return { novos, avisar, vistos: [...vistos].slice(-VISTOS_POR_COMPRA) }
}

/** Estado guardado no computador (modelo do endereço e o que já foi visto em cada compra). */
function criarVigia(arquivo) {
  let dados = { modelo: null, fonteModelo: null, compras: {} }
  try { dados = { ...dados, ...JSON.parse(fs.readFileSync(arquivo, 'utf8')) } } catch { /* primeira vez */ }
  let sujo = false
  return {
    get modelo() { return dados.modelo },
    get fonteModelo() { return dados.fonteModelo },
    get compras() { return dados.compras },
    /** Modelos para tentar nesta compra: o aprendido primeiro, depois os conhecidos. */
    modelos() { return dados.modelo ? [dados.modelo] : CANDIDATOS },
    aprender(url, chave) {
      const m = aprenderModelo(url, chave)
      if (!m || (dados.modelo === m && dados.fonteModelo === 'portal')) return false
      dados.modelo = m; dados.fonteModelo = 'portal'; sujo = true
      return true
    },
    confirmar(modelo) { if (dados.modelo !== modelo) { dados.modelo = modelo; dados.fonteModelo = 'teste'; sujo = true } },
    esquecerModelo() { if (dados.fonteModelo === 'teste') { dados.modelo = null; dados.fonteModelo = null; sujo = true } },
    comprasDaConta(conta) {
      return Object.fromEntries(Object.entries(dados.compras).filter(([k]) => k.startsWith(conta + ':'))
        .map(([k, v]) => [k.slice(conta.length + 1), v]))
    },
    registrar(chave, parcial) { dados.compras[chave] = { ...(dados.compras[chave] ?? {}), ...parcial }; sujo = true },
    salvar() {
      if (!sujo) return
      // Compras sem leitura há mais de 90 dias saem do arquivo.
      const limite = Date.now() - 90 * 24 * 3600e3
      for (const [k, v] of Object.entries(dados.compras)) if ((v.lidoEm ?? 0) < limite) delete dados.compras[k]
      try { fs.writeFileSync(arquivo, JSON.stringify(dados)); sujo = false } catch { /* tenta de novo no próximo ciclo */ }
    },
  }
}

/** O cursor só muda quando o lote confirmado (inclusive vazio) pertence à leitura atual. */
async function confirmarLeitura({ novos, confirmar, registrar }) {
  await confirmar(novos)
  registrar()
}

/**
 * Motivo legível de uma leitura do chat que não trouxe mensagens (vai para o registro da conta no Master).
 * Só status e quantidade: nunca o token nem o corpo da resposta.
 */
function motivoFalha(respostas) {
  const lista = Array.isArray(respostas) ? respostas.filter(Boolean) : []
  if (!lista.length) return 'nenhum endereço do chat foi tentado'
  const ok = lista.filter((r) => r.ok)
  if (ok.length) return `o portal respondeu, mas não no formato de chat (${ok.length} resposta(s): ${[...new Set(ok.map((r) => formatoDe(r.corpo)))].join('; ')})`
  if (ok.length) return `o portal respondeu, mas não no formato de chat (${ok.length} resposta(s))`
  const porStatus = {}
  for (const r of lista) { const k = r.status ? 'HTTP ' + r.status : 'sem resposta (rede)'; porStatus[k] = (porStatus[k] ?? 0) + 1 }
  return Object.entries(porStatus).map(([k, n]) => `${k} em ${n} endereço(s)`).join(', ')
}

module.exports = { motivoFalha, chatVazio, formatoDe, confirmarLeitura, CANDIDATOS, msBrasilia, aprenderModelo, urlsDe, intervaloDe, devidas, codigoLerChat, pareceChat, sessaoRecusada, separarNovos, criarVigia }
