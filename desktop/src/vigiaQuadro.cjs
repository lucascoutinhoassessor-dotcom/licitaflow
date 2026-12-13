// Vigia do quadro informativo: avisos, esclarecimentos e impugnações de cada compra em que a empresa participa no
// Compras.gov.br, lidos com a sessão que o próprio usuário abriu na janela do portal (logado, o portal não pede a
// verificação da página pública). O token nunca sai da página: só o corpo das respostas volta para o programa.
//
// Endereços do serviço comprasnet-fase-externa (os mesmos que a tela "Quadro informativo" do portal usa):
//   /v1/compras/{chave}/quadro-informativo/avisos | /esclarecimentos | /impugnacoes  → { informativos: [...], pagination }
// Cada informativo traz dataHoraInclusao, mensagem e (esclarecimentos e impugnações) a resposta do órgão.
const crypto = require('node:crypto')
const { limpar, lerData, citaCliente } = require('./conectores/comum.cjs')

const HOST_PORTAL = /^https:\/\/[a-z0-9.-]+\.(serpro\.gov\.br|compras\.gov\.br|comprasnet\.gov\.br)$/
const URL_QUADRO = /^https:\/\/[a-z0-9.-]+\.(serpro\.gov\.br|compras\.gov\.br|comprasnet\.gov\.br)\/comprasnet-fase-externa\/api\/v1\/compras\/\d{17}\/quadro-informativo\/(avisos|esclarecimentos|impugnacoes)$/
const CATEGORIAS = { avisos: 'aviso', esclarecimentos: 'esclarecimento', impugnacoes: 'impugnacao' }
const NOME = { aviso: 'Aviso', esclarecimento: 'Esclarecimento', impugnacao: 'Impugnação' }
const MIN = 60_000
/** O quadro muda pouco: no máximo uma leitura a cada 10 minutos por compra, junto com a do chat. */
const INTERVALO_MIN = 10 * MIN
const VISTOS = 600

/** Endereços do quadro de uma compra. */
function urlsQuadro(origem, chave) {
  if (!HOST_PORTAL.test(String(origem)) || !/^\d{17}$/.test(String(chave ?? ''))) return []
  return Object.keys(CATEGORIAS).map((c) => `${origem}/comprasnet-fase-externa/api/v1/compras/${chave}/quadro-informativo/${c}`)
}

/** É hora de ler o quadro desta compra? (a leitura do chat já decide se a compra está ativa) */
function quadroDevido(anterior, agora = new Date()) {
  return !anterior?.quadroLidoEm || agora.getTime() - anterior.quadroLidoEm >= INTERVALO_MIN
}

/** Código executado DENTRO da página logada: pede o quadro com o token da própria página. */
function codigoLerQuadro(urls) {
  const lista = urls.filter((u) => URL_QUADRO.test(u)).slice(0, 3)
  if (!lista.length) throw new Error('Endereço do quadro inválido')
  return `(async () => {
    const t = sessionStorage.getItem('accessToken');
    if (!t) return [{ url: null, ok: false, status: 0, sessao: false }];
    const saida = [];
    for (const url of ${JSON.stringify(lista)}) {
      try {
        const r = await fetch(url, { headers: { Authorization: 'Bearer ' + t, Accept: 'application/json' }, cache: 'no-store' });
        const corpo = r.ok ? await r.text() : '';
        saida.push({ url, ok: r.ok, status: r.status, corpo: corpo.length > 1500000 ? '' : corpo });
      } catch (e) { saida.push({ url, ok: false, status: 0, erro: String((e && e.message) || e).slice(0, 200) }); }
    }
    return saida;
  })()`
}

const impressao = (...partes) => crypto.createHash('sha1').update(partes.map((p) => String(p ?? '')).join('|')).digest('hex')

/** Informativos de uma resposta do portal. Resposta que não é do quadro devolve null (não conta como leitura). */
function lerInformativos(url, corpo) {
  const m = URL_QUADRO.exec(String(url ?? ''))
  if (!m) return null
  let j
  try { j = typeof corpo === 'string' ? JSON.parse(corpo) : corpo } catch { return null }
  const lista = Array.isArray(j) ? j : Array.isArray(j?.informativos) ? j.informativos : null
  if (!lista) return null
  const categoria = CATEGORIAS[m[2]]
  return lista.slice(0, 200).map((x) => {
    const mensagem = limpar(x?.mensagem ?? x?.texto ?? x?.descricao, 3000)
    if (mensagem.length < 2) return null
    const resposta = limpar(x?.resposta ?? '', 3000) || null
    const data = lerData(x?.dataHoraInclusao ?? x?.dataInclusao ?? x?.dataHora)
    const dataResposta = lerData(x?.dataHoraResposta ?? x?.dataResposta)
    return { categoria, mensagem, resposta, data: data ? data.toISOString() : null, dataResposta: dataResposta ? dataResposta.toISOString() : null }
  }).filter(Boolean)
}

/**
 * Eventos novos do quadro (pav_eventos, tipo 'aviso', dados.fonte = 'quadro').
 * Primeira leitura de uma compra: tudo vai para o histórico marcado como `historico` (não avisa).
 * Depois, cada informativo novo avisa, e a resposta do órgão a um esclarecimento ou impugnação já conhecido
 * também (a impressão inclui a resposta).
 */
function eventosQuadro(informativos, anterior, { agora = new Date(), empresas = [] } = {}) {
  const primeira = !anterior?.quadroVistos
  const vistos = new Set(anterior?.quadroVistos ?? [])
  const perguntas = new Set(anterior?.quadroPerguntas ?? [])
  const eventos = []
  for (const x of informativos) {
    const id = impressao('quadro', x.categoria, x.data, x.mensagem, x.resposta)
    const pergunta = impressao('quadro', x.categoria, x.data, x.mensagem)
    if (vistos.has(id)) continue
    vistos.add(id)
    const respondida = !!x.resposta && perguntas.has(pergunta)
    perguntas.add(pergunta)
    const texto = limpar(`${NOME[x.categoria]}: ${x.mensagem}${x.resposta ? `\nResposta do órgão: ${x.resposta}` : ''}`, 4000)
    eventos.push({
      tipo: 'aviso', item: null, autor: 'Quadro informativo', texto, prazo: null,
      quando: (respondida ? x.dataResposta ?? agora.toISOString() : x.data) ?? agora.toISOString(),
      cita_cliente: citaCliente(texto, empresas), impressao: id,
      dados: { fonte: 'quadro', categoria: x.categoria, resposta: respondida ? 'nova' : x.resposta ? 'publicada' : 'pendente', ...(primeira ? { historico: true } : {}) },
    })
  }
  return { eventos, primeira, quadroVistos: [...vistos].slice(-VISTOS), quadroPerguntas: [...perguntas].slice(-VISTOS) }
}

module.exports = { urlsQuadro, quadroDevido, codigoLerQuadro, lerInformativos, eventosQuadro, INTERVALO_MIN }
