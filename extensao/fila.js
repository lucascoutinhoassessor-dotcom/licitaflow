// Coordenação das buscas de propostas, sem depender do Chrome (os efeitos vêm de fora; ver coordenador.js).
// Uma compra por vez, um item por vez, com intervalo entre os itens: o mesmo ritmo de uma pessoa navegando.

export const PORTAL = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra'
export const INTERVALO_MS = 2500 // entre um item e o próximo
export const ESPERA_MS = 12000 // sem resposta do item: deixa a página oficial visível
export const ESPERA_AJUDA_MS = 180000 // tempo para concluir a verificação apresentada pelo portal
export const MAX_ITENS = 80
export const MAX_FILA = 5

export const enderecoItem = (idCompra, n) => `${PORTAL}/item/${n}?compra=${idCompra}`

/**
 * efeitos: { abrirAba(url) → Promise<tabId>, irPara(tabId, url), mostrarAba(tabId), fecharAba(tabId),
 *            avisar(tabOrigem, dados), agendar(ms, fn) → id, cancelar(id) }
 */
export function criarFila(efeitos) {
  let atual = null
  const espera = []

  const avisar = (job, dados) => efeitos.avisar(job.origem, { idCompra: job.idCompra, pedido: job.pedido, ...dados })
  const progresso = (job) => avisar(job, { tipo: 'progresso', feitos: job.pos, total: job.itens.length, guardados: Object.keys(job.dados).length })
  const localizar = (origem, pedido) => [atual, ...espera].find((job) => job && job.origem === origem && job.pedido === pedido)

  function vigiar(job) {
    efeitos.cancelar(job.relogio)
    job.relogio = efeitos.agendar(ESPERA_MS, () => {
      efeitos.mostrarAba(job.aba)
      avisar(job, { tipo: 'ajuda', mensagem: 'Aguardando as propostas na aba do Compras.gov.br. Se aparecer uma verificação, conclua-a na própria página.' })
      job.relogio = efeitos.agendar(ESPERA_AJUDA_MS, () => { job.falhas++; avancar(job) })
    })
  }

  function avancar(job) {
    if (job !== atual) return
    efeitos.cancelar(job.relogio)
    job.pos++
    progresso(job)
    if (job.pos >= job.itens.length || job.falhas >= 3) return terminar(job)
    job.relogio = efeitos.agendar(INTERVALO_MS, () => { efeitos.irPara(job.aba, enderecoItem(job.idCompra, job.itens[job.pos])); vigiar(job) })
  }

  function terminar(job, erro = null) {
    efeitos.cancelar(job.relogio)
    if (job.aba != null) efeitos.fecharAba(job.aba)
    const itens = Object.values(job.dados).filter(i => i.p.length > 0)
    if (erro) avisar(job, { tipo: 'erro', mensagem: erro, itens })
    else if (!itens.length) avisar(job, { tipo: 'erro', mensagem: 'O Compras.gov.br não retornou propostas de empresas para esta busca. Você pode tentar novamente ou importar o termo de julgamento em PDF.' })
    else avisar(job, { tipo: 'concluido', itens, faltaram: job.itens.length - itens.length })
    atual = null
    const proximo = espera.shift()
    if (proximo) iniciar(proximo)
  }

  async function iniciar(job) {
    atual = job
    progresso(job)
    try {
      const aba = await efeitos.abrirAba(enderecoItem(job.idCompra, job.itens[0]), job.visivel)
      if (job !== atual) { efeitos.fecharAba(aba); return }
      job.aba = aba
      vigiar(job)
    } catch {
      if (job === atual) terminar(job, 'Não foi possível abrir o Compras.gov.br.')
    }
  }

  return {
    /** Pedido da página do LicitaForce (aba de origem) para buscar as propostas de uma compra. */
    buscar(idCompra, itens, origem, { pedido = null, visivel = false } = {}) {
      const lista = [...new Set(itens)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b).slice(0, MAX_ITENS)
      if (!/^\d{15,20}$/.test(idCompra) || !lista.length) return false
      const igual = [atual, ...espera].find((j) => j && j.idCompra === idCompra && j.origem === origem && j.pedido === pedido && j.itens.join(',') === lista.join(','))
      if (igual) { progresso(igual); return true }
      const job = { idCompra, itens: lista, pos: 0, origem, pedido, visivel, aba: null, dados: {}, falhas: 0, relogio: null }
      if (atual) {
        if (espera.length >= MAX_FILA) { avisar(job, { tipo: 'erro', mensagem: 'Muitas compras na fila. Tente daqui a pouco.' }); return true }
        espera.push(job)
        avisar(job, { tipo: 'fila', posicao: espera.length })
      } else {
        iniciar(job)
      }
      return true
    },
    emAndamento(origem, pedido) { return !!localizar(origem, pedido) },
    cancelarBusca(origem, pedido) {
      const job = localizar(origem, pedido)
      if (!job) return false
      if (job === atual) terminar(job, 'Busca encerrada.')
      else espera.splice(espera.indexOf(job), 1)
      return true
    },
    mostrarAba(origem, pedido) {
      const job = localizar(origem, pedido)
      if (!job || job.aba == null) return false
      efeitos.mostrarAba(job.aba)
      return true
    },
    /** Propostas de um item, vindas da aba do Compras.gov.br. */
    propostas(aba, idCompra, item) {
      const job = atual
      if (!job || job.aba !== aba || job.idCompra !== idCompra || !item || item.n !== job.itens[job.pos] || !Array.isArray(item.p)) return
      job.dados[`${item.t}${item.n}`] = item
      avancar(job)
    },
    /** A pessoa fechou a aba do Compras.gov.br ou a do LicitaForce. */
    abaFechada(aba) {
      if (atual && atual.aba === aba) { atual.aba = null; terminar(atual, 'A aba do Compras.gov.br foi fechada antes do fim.') }
      else if (atual && atual.origem === aba) terminar(atual, 'A página do LicitaForce foi fechada.')
      else {
        const i = espera.findIndex((job) => job.origem === aba)
        if (i >= 0) espera.splice(i, 1)
      }
    },
    estado: () => (atual ? { idCompra: atual.idCompra, pos: atual.pos, total: atual.itens.length, fila: espera.length } : null),
  }
}
