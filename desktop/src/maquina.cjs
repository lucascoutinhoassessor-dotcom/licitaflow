// Ciclo da máquina de lances, separado do Electron para poder ser testado:
// para cada item ligado, pergunta ao motor o que fazer e, se for lance, envia (ou simula).
const { decidir } = require('./motor.cjs')

const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 })

/**
 * deps:
 *  estrategias            — criarEstrategias(...)
 *  executar(idPortal, codigo, { chave, item }) → Promise<{ ok, status, mensagem }>  (roda o código na janela do portal)
 *  registrar({ portal, titulo, item, texto, enviado, valor, chave })        (tela, histórico e LicitaForce)
 *  notificar(titulo, corpo)                                          (aviso do Windows + som)
 *  tituloDe(idPortal, chave)
 *  agora() → ms (opcional)
 *  log({ tipo, nivel, texto, portal, chave, item, duracaoMs, dados })  (registro da conta que o master vê; opcional)
 */
// Resposta do portal acima disto conta como lentidão no registro.
const LENTO_MS = 3000

function criarMaquina({ estrategias, executar, registrar, notificar, tituloDe, agora = () => Date.now(), tempoLimite = 15000, simulado = () => estrategias.simulacao, validarSessao = async () => false, log = () => {} }) {
  const controles = new Map()
  const ultimoLog = new Map()
  const anotar = (r) => { try { log(r) } catch { /* o registro nunca para a máquina */ } }
  /** O mesmo aviso de um item no máximo uma vez por minuto (a máquina reavalia a cada 50 ms). */
  function anotarUmaVez(chaveLog, r) {
    const t = agora()
    if (t - (ultimoLog.get(chaveLog) ?? -Infinity) < 60_000) return
    ultimoLog.set(chaveLog, t)
    anotar(r)
  }

  async function enviar(idPortal, conector, it, valor, k, titulo, ctx) {
    const ctl = controles.get(k)
    ctl.enviando = true
    let temporizador
    const base = { portal: idPortal, chave: it.chave, item: it.item }
    try {
      if (simulado(idPortal)) {
        ctl.ultimoEnvio = agora()
        ctl.ultimoValor = valor
        registrar({ portal: idPortal, titulo, item: it.item, chave: it.chave, valor, enviado: false, texto: `Simulação: daria lance de ${moeda(valor)} no item ${it.item} (não enviado).` })
        if (idPortal !== 'demo') anotar({ ...base, tipo: 'lance_simulado', nivel: 'info', texto: `Simulação: daria lance de ${moeda(valor)} (melhor da sala ${moeda(it.melhor)}).`, dados: { valor, melhor: Number(it.melhor) } })
        return
      }
      if (!await validarSessao(idPortal, it.chave, it.item)) {
        ctl.decisao = { acao: 'esperar', motivo: 'Sessão não confirmada. Abra o portal e confira o login.' }
        anotarUmaVez(`${k}|sessao`, { ...base, tipo: 'sessao_portal', nivel: 'erro', texto: 'Lance não enviado: sessão do portal não confirmada (login expirado, janela fechada ou sala não acompanhada).' })
        return
      }
      // A confirmação é assíncrona: preço, configuração e parada podem ter mudado enquanto aguardávamos.
      const atual = [...ctx.estado.values()].find(x => x.chave === it.chave && x.item === it.item)
      const revisao = decidir(estrategias.de(idPortal, it.chave, it.item), atual, { ...ctl, enviando: false, exigirRecencia: true, relogioMs: ctx.relogioMs }, agora())
      ctl.decisao = revisao
      if (revisao.acao !== 'enviar') return
      it = atual; valor = revisao.valor
      const falta = conector.faltaParaLance?.(ctx, it.chave, it.item)
      if (falta) { ctl.decisao = { acao: 'esperar', motivo: falta }; return }
      const codigo = conector.codigoEnviarLance({ ctx, apiBase: it.apiBase, chave: it.chave, item: it.item, valor, faseBruta: it.faseBruta })
      const inicio = agora()
      // Reação: do lance do concorrente (quando a sala mostrou o novo melhor) até o envio.
      const reacaoMs = Number.isFinite(it.melhorDesde) ? Math.max(0, inicio - it.melhorDesde) : null
      const dados = { valor, melhor: Number(it.melhor), reacaoMs, fase: it.fase ?? null }
      let r = await Promise.race([
        executar(idPortal, codigo, { chave: it.chave, item: it.item }),
        new Promise((res) => { temporizador = setTimeout(() => res({ ok: false, status: 0, mensagem: `O portal não respondeu em ${tempoLimite / 1000} s.` }), tempoLimite) }),
      ])
      clearTimeout(temporizador)
      if (r && conector.lerRespostaLance) r = conector.lerRespostaLance(r, { ctx, chave: it.chave, item: it.item })
      ctl.ultimoEnvio = agora()
      const duracaoMs = ctl.ultimoEnvio - inicio
      const resposta = { ...dados, status: r?.status ?? null, mensagem: r?.mensagem ? String(r.mensagem).slice(0, 300) : null }
      if (!r?.ok && (!r?.status || r.status >= 500 || r.status === 401 || r.status === 403)) {
        anotar({ ...base, tipo: 'lance_incerto', nivel: 'erro', duracaoMs, dados: resposta, texto: `Envio incerto de ${moeda(valor)}: ${r?.mensagem || 'código ' + (r?.status ?? 'sem resposta')}. Item desligado por segurança.` })
        incerto(idPortal, it, titulo, ctl); return
      }
      if (r?.ok) {
        ctl.erros = 0
        ctl.ultimoValor = valor
        registrar({ portal: idPortal, titulo, item: it.item, chave: it.chave, valor, enviado: true, texto: `Lance enviado: ${moeda(valor)} no item ${it.item}.` })
        anotar({ ...base, tipo: 'lance_enviado', nivel: duracaoMs > LENTO_MS ? 'lento' : 'info', duracaoMs, dados: resposta,
          texto: `Lance enviado: ${moeda(valor)} (melhor da sala ${moeda(it.melhor)}). Portal respondeu em ${duracaoMs} ms.` })
        return
      }
      falhou(idPortal, it, titulo, ctl, `Lance de ${moeda(valor)} recusado no item ${it.item}: ${r?.mensagem || 'código ' + (r?.status ?? '?')}.`, valor, { ...base, duracaoMs, dados: resposta })
    } catch (e) {
      ctl.ultimoEnvio = agora()
      anotar({ ...base, tipo: 'lance_incerto', nivel: 'erro', dados: { valor, erro: String(e?.message ?? e).slice(0, 300) }, texto: `Erro ao enviar ${moeda(valor)}: ${String(e?.message ?? e).slice(0, 200)}. Item desligado por segurança.` })
      incerto(idPortal, it, titulo, ctl)
    } finally {
      clearTimeout(temporizador)
      ctl.enviando = false
    }
  }

  function incerto(idPortal, it, titulo, ctl) {
    ctl.incerto = true
    estrategias.mudar(idPortal, it.chave, it.item, { ligado: false })
    registrar({ portal: idPortal, titulo, item: it.item, chave: it.chave, enviado: false, incerto: true, texto: 'Resposta incerta: o lance pode ter sido recebido. Confira o portal; não será reenviado automaticamente.' })
    notificar('Envio incerto: máquina interrompida', `${titulo} · Item ${it.item}. Confira a sala antes de reiniciar o programa.`)
  }

  function falhou(idPortal, it, titulo, ctl, texto, valor, reg = { portal: idPortal, chave: it.chave, item: it.item }) {
    // Recusa por intervalo (o portal pede para aguardar): espera o tempo pedido e tenta de novo, sem contar como falha.
    if (/interval|aguard|muito r[aá]pid|frequ[eê]ncia/i.test(texto)) {
      const seg = Number((texto.match(/(\d{1,3})\s*s(?:eg|\b)/i) ?? [])[1])
      ctl.esperaAte = agora() + (seg > 0 && seg <= 120 ? seg : 20) * 1000
      registrar({ portal: idPortal, titulo, item: it.item, chave: it.chave, valor, enviado: false, recusado: true, texto: texto + ' A máquina tenta de novo assim que o portal permitir.' })
      anotar({ ...reg, tipo: 'recusa_intervalo', nivel: 'info', texto: texto + ' (o portal pediu para aguardar; nova tentativa automática)' })
      return
    }
    ctl.erros = (ctl.erros ?? 0) + 1
    registrar({ portal: idPortal, titulo, item: it.item, chave: it.chave, valor, enviado: false, recusado: true, texto })
    anotar({ ...reg, tipo: 'lance_recusado', nivel: 'erro', texto: `${texto} (${ctl.erros}ª recusa seguida)` })
    // Três falhas seguidas: desliga o item por segurança e avisa.
    if (ctl.erros >= 3) {
      anotar({ portal: idPortal, chave: it.chave, item: it.item, tipo: 'item_desligado', nivel: 'erro', texto: 'Item desligado pela máquina: o portal recusou 3 lances seguidos.' })
      estrategias.mudar(idPortal, it.chave, it.item, { ligado: false })
      notificar('Máquina de lances parou um item', `${titulo}\nItem ${it.item}: o portal recusou 3 lances seguidos. Confira a sala.`)
    }
  }

  /** Avalia os itens de um portal. Devolve as promessas de envio (para quem quiser esperar) e se algo mudou. */
  function avaliar(idPortal, conector, ctx) {
    let mudou = false
    const envios = []
    for (const it of ctx.estado.values()) {
      if (!it.chave) continue
      const k = `${idPortal}:${it.chave}:${it.item}`
      const ctl = controles.get(k) ?? {}
      controles.set(k, ctl)
      const cfg = estrategias.de(idPortal, it.chave, it.item)
      if (!cfg.ligado) {
        if (ctl.decisao && ctl.decisao.acao !== 'parado') { ctl.decisao = { acao: 'parado', motivo: 'Parado' }; mudou = true }
        ctl.erros = 0
        continue
      }
      let d = decidir(cfg, it, { ...ctl, exigirRecencia: !simulado(idPortal), relogioMs: ctx.relogioMs }, agora())
      // Portal em que o envio é aprendido: sem o primeiro lance manual do item, avisa o que falta em vez de tentar.
      const falta = !simulado(idPortal) && d.acao !== 'erro' && d.acao !== 'limite' ? conector.faltaParaLance?.(ctx, it.chave, it.item) : null
      if (falta) d = { acao: 'esperar', motivo: falta }
      if (ctl.decisao?.motivo !== d.motivo) mudou = true
      ctl.decisao = d
      const titulo = tituloDe(idPortal, it.chave)
      if (idPortal !== 'demo') {
        if (d.acao === 'erro') anotarUmaVez(`${k}|erro|${d.motivo}`, { portal: idPortal, chave: it.chave, item: it.item, tipo: 'configuracao', nivel: 'erro', texto: `Item ligado sem lance: ${d.motivo}` })
        // Sala sem novidade recente com o item ligado: lentidão do portal ou da leitura da sala.
        if (/informação recente da sala/.test(d.motivo)) {
          const em = Date.parse(it.atualizadoEm)
          anotarUmaVez(`${k}|sala`, { portal: idPortal, chave: it.chave, item: it.item, tipo: 'sala_atrasada', nivel: 'lento', duracaoMs: Number.isFinite(em) ? Math.max(0, agora() - em) : undefined,
            texto: Number.isFinite(em) ? `Sala sem atualização há ${Math.round((agora() - em) / 1000)} s com o item ligado: a máquina esperou.` : 'Sala ainda sem informação com o item ligado: a máquina esperou.' })
        }
      }
      if (d.acao === 'limite' && !ctl.avisouLimite) {
        anotar({ portal: idPortal, chave: it.chave, item: it.item, tipo: 'limite', nivel: 'info', texto: `Chegou ao lance mínimo (${moeda(cfg.minimo)}): a máquina parou de descer.`, dados: { minimo: cfg.minimo, melhor: Number(it.melhor) } })
        ctl.avisouLimite = true
        notificar('Lance mínimo alcançado', `${titulo}\nItem ${it.item}: a máquina parou no seu mínimo (${moeda(cfg.minimo)}).`)
      }
      if (d.acao !== 'limite') ctl.avisouLimite = false
      if (d.acao === 'enviar') { mudou = true; envios.push(enviar(idPortal, conector, it, d.valor, k, titulo, ctx)) }
    }
    return { mudou, envios }
  }

  return { avaliar, decisaoDe: (k) => controles.get(k)?.decisao ?? null }
}

module.exports = { criarMaquina, moeda }
