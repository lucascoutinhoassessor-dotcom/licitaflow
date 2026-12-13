// Concorrentes por item sem extensão: quando alguém da empresa abre uma oportunidade do Compras.gov.br no
// LicitaForce, o site deixa um pedido (propostas_pedidos) e este programa abre a página PÚBLICA de
// acompanhamento da compra numa janela escondida, item por item, e lê as propostas que a própria página
// recebeu (mesmo método do monitor: protocolo de depuração do Chromium).
//
// Não faz chamadas por fora nem contorna a verificação do portal: quem carrega é a página oficial, com a
// verificação automática dela. Se o portal pedir que uma pessoa confirme, a janela aparece para o usuário
// e o programa nunca responde por ele. Não usa a sessão logada do portal (partição própria, sem login).

const PAGINA_ITEM = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra/item/{n}?compra={id}'
const RE_PROPOSTAS = /\/compras\/(\d{15,20})\/itens\/(\d{1,5})\/propostas(?:[?#]|$)/
const ESPERA_ITEM = 30_000 // sem resposta nesse tempo, o portal provavelmente pediu a verificação de pessoa
const PAUSA_ITENS = 2_500 // ritmo de uma pessoa abrindo os itens, como a extensão
const MAX_ITENS = 200

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : null }
const texto = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const calc = (vals, k, campo) => (vals?.[k]?.valorCalculado ? num(vals[k].valorCalculado[campo]) : null)

function motivo(p) {
  for (const k of Object.keys(p ?? {})) if (/^(motivo|justificativa)/i.test(k) && typeof p[k] === 'string' && p[k].trim()) return p[k].trim().slice(0, 400)
  return null
}

/** Resposta de propostas do portal → formato curto aceito pelo LicitaForce (server/atas.js, itensDoPortal). */
function reduzir(corpo, numero) {
  if (!corpo || !Array.isArray(corpo.propostasItem)) return null
  return {
    t: corpo.isGrupo === true || corpo.tipo === 'G' ? 'g' : 'i', n: Number(corpo.numero ?? numero), d: texto(corpo.descricao, 120),
    p: corpo.propostasItem.map((p) => {
      const part = p.participante ?? {}
      const vals = p.valores ?? {}
      const final = vals.valorNegociado ? 'valorNegociado' : vals.valorPropostaInicialOuLances ? 'valorPropostaInicialOuLances' : 'valorPropostaInicial'
      return {
        c: String(part.identificacao ?? '').replace(/\D/g, ''), nm: texto(part.nome, 200), uf: texto(part.endereco?.uf, 2),
        me: !!p.declaracaoMeEpp, v: calc(vals, final, 'valorUnitario'), vt: calc(vals, final, 'valorTotal'), vi: calc(vals, 'valorPropostaInicial', 'valorUnitario'),
        // Só a colocação que o portal publica (as desclassificadas vêm sem número).
        cl: Number.isInteger(p.classificacao) ? p.classificacao : null, st: texto(String(p.situacao ?? ''), 4), mo: motivo(p),
        ma: texto(p.marcaFabricante, 80), mod: texto(p.modeloVersao, 120), q: num(p.quantidadeOfertada),
      }
    }),
  }
}

/** Números de item válidos do pedido, sem repetição e no limite. */
function itensDoPedido(itens) {
  const vistos = new Set()
  for (const n of Array.isArray(itens) ? itens : []) if (Number.isInteger(n) && n > 0 && n < 100000) vistos.add(n)
  return [...vistos].sort((a, b) => a - b).slice(0, MAX_ITENS)
}

const urlItem = (id, n) => PAGINA_ITEM.replace('{n}', String(n)).replace('{id}', String(id))
const pausa = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Abre os itens de uma compra numa janela escondida e devolve { itens, faltaram, verificacao }.
 * `criarJanela` devolve uma BrowserWindow do Electron; `mostrar(win, msg)` traz a janela para o usuário.
 */
async function coletarCompra({ idCompra, itens, criarJanela, mostrar, esperaItem = ESPERA_ITEM, pausaItens = PAUSA_ITENS }) {
  const alvos = itensDoPedido(itens)
  const saida = []
  let faltaram = 0
  let verificacao = false
  if (!/^\d{15,20}$/.test(String(idCompra)) || !alvos.length) return { itens: saida, faltaram: alvos.length, verificacao }
  const win = criarJanela()
  const wc = win.webContents
  const dbg = wc.debugger
  const pendentes = new Map() // requestId → número do item
  let aguardando = null // { n, resolver }
  try {
    // Sem uma página carregada, o protocolo de depuração não responde ao Network.enable.
    await wc.loadURL('about:blank')
    dbg.attach('1.3')
    await dbg.sendCommand('Network.enable', { maxResourceBufferSize: 5_000_000, maxTotalBufferSize: 30_000_000 })
    dbg.on('message', async (_e, metodo, p) => {
      try {
        if (metodo === 'Network.responseReceived') {
          const m = RE_PROPOSTAS.exec(p.response.url)
          if (m && m[1] === String(idCompra) && p.response.status < 400 && p.type !== 'Preflight') pendentes.set(p.requestId, Number(m[2]))
        } else if (metodo === 'Network.loadingFinished' && pendentes.has(p.requestId)) {
          const n = pendentes.get(p.requestId)
          pendentes.delete(p.requestId)
          const r = await dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId })
          const corpo = JSON.parse(r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body)
          if (aguardando?.n === n) aguardando.resolver(reduzir(corpo, n))
        }
      } catch { /* corpo descartado ou janela fechada: o item conta como faltante */ }
    })
    for (const n of alvos) {
      const resposta = new Promise((resolver) => { aguardando = { n, resolver } })
      const limite = new Promise((resolver) => setTimeout(() => resolver(undefined), esperaItem))
      wc.loadURL(urlItem(idCompra, n)).catch(() => { /* navegação interrompida pelo próprio portal */ })
      let item = await Promise.race([resposta, limite])
      if (item === undefined && !verificacao) {
        // Sem resposta: o portal pode estar pedindo a verificação de pessoa. Mostra a janela e espera a pessoa.
        verificacao = true
        mostrar?.(win, 'O Compras.gov.br pediu a confirmação de que é uma pessoa. Conclua nesta janela para o LicitaForce trazer os concorrentes.')
        item = await Promise.race([resposta, new Promise((r) => setTimeout(() => r(undefined), 120_000))])
      }
      aguardando = null
      if (item?.p?.length) saida.push(item)
      else if (item === undefined) faltaram++
      if (item === undefined && verificacao) { faltaram += alvos.length - alvos.indexOf(n) - 1; break }
      await pausa(pausaItens)
    }
  } finally {
    try { dbg.detach() } catch { /* já fechada */ }
    if (!win.isDestroyed()) win.destroy()
  }
  return { itens: saida, faltaram, verificacao }
}

/** Envia as propostas ao LicitaForce com o login do usuário no programa (mesma rota que a extensão usa). */
async function enviar({ siteUrl, token, idCompra, itens, fetch: f = fetch }) {
  const r = await f(`${siteUrl.replace(/\/+$/, '')}/api/atas?acao=propostas&idCompra=${encodeURIComponent(idCompra)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ itens }), signal: AbortSignal.timeout(30_000),
  })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? `O LicitaForce recusou as propostas (${r.status}).`)
  return corpo
}

module.exports = { reduzir, itensDoPedido, urlItem, coletarCompra, enviar, RE_PROPOSTAS }
