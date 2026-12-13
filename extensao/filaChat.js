// Leitura do chat público de uma compra do Compras.gov.br, sem depender do Chrome (os efeitos vêm de fora; ver
// coordenador.js). Abre a página pública da compra, clica no ícone de carta e passa as páginas da lista de
// mensagens no ritmo de uma pessoa. As mensagens chegam pelas respostas que a própria página baixa, depois da
// verificação (captcha) dela; quando o portal pede a verificação, a aba aparece para a pessoa concluir.

import { PORTAL } from './fila.js'

export const TENTAR_ABRIR_MS = 2000 // procura o ícone de carta enquanto a página carrega
export const INTERVALO_PAGINA_MS = 2500 // entre uma página de mensagens e a próxima
export const ESPERA_MS = 15000 // sem resposta: deixa a página oficial visível
export const ESPERA_AJUDA_MS = 180000 // tempo para concluir a verificação apresentada pelo portal
export const MAX_PAGINAS = 40
export const MAX_MENSAGENS = 2000
export const MAX_FILA = 5

export const enderecoCompra = (idCompra) => `${PORTAL}?compra=${idCompra}`

const chaveMensagem = (m) => JSON.stringify([m.item ?? null, m.data ?? null, m.autor ?? null, m.texto])

/**
 * efeitos: { abrirAba(url, visivel) → Promise<tabId>, mostrarAba(tabId), fecharAba(tabId), avisar(tabOrigem, dados),
 *            pedirAba(tabId, msg) → Promise<resposta>, agendar(ms, fn) → id, cancelar(id) }
 */
export function criarFilaChat(efeitos) {
  let atual = null
  const espera = []

  const avisar = (job, dados) => efeitos.avisar(job.origem, { idCompra: job.idCompra, pedido: job.pedido, ...dados })
  const progresso = (job) => avisar(job, { tipo: 'progresso-chat', paginas: job.paginas, mensagens: job.mensagens.size })
  const localizar = (origem, pedido) => [atual, ...espera].find((job) => job && job.origem === origem && job.pedido === pedido)
  const pedir = async (job, acaoChat) => { try { return !!(await efeitos.pedirAba(job.aba, { acaoChat }))?.ok } catch { return false } }

  /** Sem resposta da página: mostra a aba (verificação do portal) e, se nada vier, encerra com o que tiver. */
  function vigiar(job) {
    efeitos.cancelar(job.relogio)
    job.relogio = efeitos.agendar(ESPERA_MS, () => {
      efeitos.mostrarAba(job.aba)
      avisar(job, { tipo: 'ajuda', mensagem: 'Aguardando o chat na aba do Compras.gov.br. Se aparecer uma verificação, conclua-a na própria página.' })
      job.relogio = efeitos.agendar(ESPERA_AJUDA_MS, () => terminar(job, job.paginas ? null : 'O Compras.gov.br não mostrou o chat desta compra. Confira a compra na própria página e tente de novo.'))
    })
  }

  /** Procura o ícone de carta até a página (e a verificação dela) terminar de carregar. */
  async function tentarAbrir(job) {
    if (job !== atual || job.aberto) return
    if (await pedir(job, 'abrir')) {
      if (job !== atual) return
      job.aberto = true
      vigiar(job)
      return
    }
    if (job !== atual) return
    job.tentativas++
    if (!job.ajuda && job.tentativas * TENTAR_ABRIR_MS >= ESPERA_MS) {
      job.ajuda = true
      efeitos.mostrarAba(job.aba)
      avisar(job, { tipo: 'ajuda', mensagem: 'Abrindo a compra no Compras.gov.br. Se aparecer uma verificação, conclua-a na própria página.' })
    }
    if (job.tentativas * TENTAR_ABRIR_MS >= ESPERA_MS + ESPERA_AJUDA_MS) return terminar(job, 'Não foi possível abrir o chat no Compras.gov.br. Confira se a compra abre na página oficial.')
    job.relogio = efeitos.agendar(TENTAR_ABRIR_MS, () => tentarAbrir(job))
  }

  async function avancar(job) {
    if (job !== atual) return
    if (job.paginas >= MAX_PAGINAS || job.mensagens.size >= MAX_MENSAGENS) return terminar(job, null, true)
    if (!(await pedir(job, 'proxima'))) return terminar(job)
    if (job !== atual) return
    job.esperando = true
    vigiar(job)
  }

  function terminar(job, erro = null, parcial = false) {
    if (job !== atual) return
    efeitos.cancelar(job.relogio)
    if (job.aba != null) efeitos.fecharAba(job.aba)
    const mensagens = [...job.mensagens.values()]
    if (erro) avisar(job, { tipo: 'erro', mensagem: erro })
    else avisar(job, { tipo: 'concluido', mensagens, paginas: job.paginas, parcial })
    atual = null
    const proximo = espera.shift()
    if (proximo) iniciar(proximo)
  }

  async function iniciar(job) {
    atual = job
    progresso(job)
    try {
      const aba = await efeitos.abrirAba(enderecoCompra(job.idCompra), job.visivel)
      if (job !== atual) { efeitos.fecharAba(aba); return }
      job.aba = aba
      job.relogio = efeitos.agendar(TENTAR_ABRIR_MS, () => tentarAbrir(job))
    } catch {
      terminar(job, 'Não foi possível abrir o Compras.gov.br.')
    }
  }

  return {
    /** Pedido da página do LicitaForce (aba de origem) para ler o chat público de uma compra. */
    ler(idCompra, origem, { pedido = null, visivel = false } = {}) {
      if (!/^\d{17}$/.test(idCompra)) return false
      const igual = [atual, ...espera].find((j) => j && j.idCompra === idCompra && j.origem === origem && j.pedido === pedido)
      if (igual) { progresso(igual); return true }
      const job = { idCompra, origem, pedido, visivel, aba: null, aberto: false, ajuda: false, esperando: true, tentativas: 0, paginas: 0, mensagens: new Map(), relogio: null }
      if (atual) {
        if (espera.length >= MAX_FILA) { avisar(job, { tipo: 'erro', mensagem: 'Muitas leituras na fila. Tente daqui a pouco.' }); return true }
        espera.push(job)
        avisar(job, { tipo: 'fila', posicao: espera.length })
      } else {
        iniciar(job)
      }
      return true
    },
    emAndamento(origem, pedido) { return !!localizar(origem, pedido) },
    cancelarLeitura(origem, pedido) {
      const job = localizar(origem, pedido)
      if (!job) return false
      if (job === atual) terminar(job, 'Leitura encerrada.')
      else espera.splice(espera.indexOf(job), 1)
      return true
    },
    mostrarAba(origem, pedido) {
      const job = localizar(origem, pedido)
      if (!job || job.aba == null) return false
      efeitos.mostrarAba(job.aba)
      return true
    },
    /** Uma página de mensagens, vinda da aba do Compras.gov.br. Respostas repetidas da mesma página são ignoradas. */
    chat(aba, idCompra, mensagens) {
      const job = atual
      if (!job || job.aba !== aba || job.idCompra !== idCompra || !job.aberto || !job.esperando || !Array.isArray(mensagens)) return
      efeitos.cancelar(job.relogio)
      job.esperando = false
      job.paginas++
      let novas = 0
      for (const m of mensagens) {
        if (!m || typeof m.texto !== 'string') continue
        const k = chaveMensagem(m)
        if (!job.mensagens.has(k)) { job.mensagens.set(k, m); novas++ }
      }
      progresso(job)
      // Página vazia ou só com mensagens já vistas: o chat acabou (ou o portal repetiu a última página).
      if (!novas) return terminar(job)
      job.relogio = efeitos.agendar(INTERVALO_PAGINA_MS, () => avancar(job))
    },
    /** A pessoa fechou a aba do Compras.gov.br ou a do LicitaForce. */
    abaFechada(aba) {
      if (atual && atual.aba === aba) { atual.aba = null; terminar(atual, atual.paginas ? null : 'A aba do Compras.gov.br foi fechada antes do fim.') }
      else if (atual && atual.origem === aba) terminar(atual, 'A página do LicitaForce foi fechada.')
      else {
        const i = espera.findIndex((job) => job.origem === aba)
        if (i >= 0) espera.splice(i, 1)
      }
    },
    estado: () => (atual ? { idCompra: atual.idCompra, paginas: atual.paginas, mensagens: atual.mensagens.size, fila: espera.length } : null),
  }
}
