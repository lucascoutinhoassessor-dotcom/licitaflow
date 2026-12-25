// Canal direto: a Evolution hospedada entrega cada mensagem em /api/push e o próprio site responde.
// Substitui a ponte do PC. As conferências (grupo exato, participantes, autorização, cota) são as mesmas:
// a lógica vem de scripts/consultora-docker.mjs e do roteador da Central, só muda o transporte.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { atender, criarRelayCentral, selecionarEventoConsultora } from '../scripts/consultora-docker.mjs'
import { processarConsultora } from './consultora.js'
import { MARCA_SISTEMA, evo, montarEvolution } from './evolution.js'
import { envDoGrupo } from './centralWhatsAppIndividual.mjs'
import { sinalDeVida } from './whatsappVigia.mjs'

const DESTINO = 'https://licitaforce.com.br/api/push'
const PONTE_DO_PC = /^http:\/\/consultora:8787\//
const instanciaOk = /^[A-Za-z0-9_-]{3,60}$/

/** Senha do aviso, derivada da chave do servidor: não precisa de variável nem de tabela nova. */
export const senhaWhatsappDireto = (servico, instancia) =>
  createHmac('sha256', servico).update(JSON.stringify(['whatsapp-direto-v1', instancia])).digest('hex')

function iguais(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** 'ligada' | 'pc' (túnel do computador, quem responde é a ponte) | 'outra' (webhook de outro sistema, não mexe). */
export async function garantirWebhookDireto(cfg, { servico, fetcher = fetch }) {
  if (new URL(cfg.url).hostname.endsWith('.trycloudflare.com')) return 'pc'
  if (!servico || !instanciaOk.test(cfg.instancia)) throw new Error('Configuração incompleta')
  const inst = encodeURIComponent(cfg.instancia)
  const senha = senhaWhatsappDireto(servico, cfg.instancia)
  const atual = await evo(cfg, `webhook/find/${inst}`, { fetcher })
  if (atual?.enabled && atual.url && atual.url !== DESTINO && !PONTE_DO_PC.test(atual.url)) return 'outra'
  if (atual?.url !== DESTINO || !atual.enabled || atual.webhookByEvents || atual.headers?.['x-lf-whatsapp'] !== senha ||
      !atual.events?.includes('MESSAGES_UPSERT')) {
    await evo(cfg, `webhook/set/${inst}`, { method: 'POST', fetcher, body: { webhook: {
      enabled: true, url: DESTINO, headers: { 'x-lf-whatsapp': senha }, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } } })
  }
  // A instância nasce ignorando grupos; sem isto nenhuma mensagem de grupo chega.
  const ajustes = await evo(cfg, `settings/find/${inst}`, { fetcher })
  if (ajustes?.groupsIgnore) await evo(cfg, `settings/set/${inst}`, { method: 'POST', body: { ...ajustes, groupsIgnore: false }, fetcher })
  return 'ligada'
}

// Falhas que a pessoa do grupo piloto consegue resolver. Nunca citam conteúdo, números ou dados da empresa.
const avisos = {
  audiencia_inicial: 'Só converso aqui com duas pessoas no grupo: você e o meu número. Confira os participantes.',
  acesso_http: 'Recebi sua mensagem, mas minha autorização neste grupo não está ativa. Confira em Master → WhatsApp e grupos.',
  acesso_nao_confirmado: 'Recebi sua mensagem, mas minha autorização neste grupo não está ativa. Confira em Master → WhatsApp e grupos.',
  // O banco recusa sem dizer o motivo; o aviso não pode afirmar que foi o limite.
  limite: 'Não pude responder: ou o limite de perguntas de hoje acabou, ou falta um ajuste no assistente. Veja o motivo em Master → WhatsApp e grupos, no quadro Assistente deste grupo.',
  midia: 'Por aqui eu ainda leio só mensagens de texto. Pode me escrever o que você precisa?',
  analisando: 'Só um instante, estou analisando para te responder. 🔎',
  falha: 'Recebi sua mensagem, mas a consulta falhou. Tente de novo em alguns minutos.',
}

// Falhas depois de reservar a pergunta: a pessoa também precisa saber que não haverá resposta.
const internas = ['audiencia_final', 'audiencia_alterada', 'validar_envio_http', 'envio_nao_autorizado', 'envio_rejeitado']

/** Mensagens temporárias e de visualização única chegam embrulhadas; o texto fica dentro. */
export function abrirMensagem(m) {
  for (let i = 0; i < 4 && m && typeof m === 'object'; i++) {
    const dentro = (m.ephemeralMessage ?? m.viewOnceMessage ?? m.viewOnceMessageV2 ?? m.deviceSentMessage ?? m.documentWithCaptionMessage)?.message
    if (!dentro) break
    m = dentro
  }
  return m
}
/** Texto da mensagem que a pessoa citou ao responder. */
export function textoCitado(data) {
  const c = [data?.message?.extendedTextMessage?.contextInfo, data?.contextInfo].find((x) => x?.quotedMessage)
  const m = abrirMensagem(c?.quotedMessage)
  const t = m?.conversation ?? m?.extendedTextMessage?.text
  return typeof t === 'string' && t.trim() ? t.replaceAll(MARCA_SISTEMA, '').trim().slice(0, 1500) : null
}
const midia = (m) => ['audioMessage', 'imageMessage', 'videoMessage', 'documentMessage', 'stickerMessage'].find((k) => m?.[k])

// A mesma mensagem pode ser entregue mais de uma vez, inclusive a instâncias diferentes do site.
// Aqui cai a repetição na mesma instância; nas demais, quem decide é a reserva única do banco.
const vistos = new Map()
function repetida(id, t) {
  for (const [k, expira] of vistos) if (expira <= t) vistos.delete(k)
  if (vistos.has(id)) return true
  if (vistos.size < 500) vistos.set(id, t + 600000)
  return false
}

export async function receberWhatsappDireto(ev, { senha, chamar, env, servico, fetcher = fetch, pesquisarCatalogo, obterChave, avisarApos = 7000, agora = Date.now, registrar = console.info }) {
  const instancia = typeof ev?.instance === 'string' ? ev.instance : ''
  if (!servico || !instanciaOk.test(instancia) || !iguais(senha, senhaWhatsappDireto(servico, instancia)))
    return { status: 403, json: { error: 'Não autorizado' } }
  // Daqui em diante sempre 200: a Evolution repete o aviso quando recebe erro, e repetir geraria respostas dobradas.
  // A credencial gratuita continua restrita à conta definida nas variáveis.
  const envOriginal = env
  if (ev.event === 'messages.upsert' && env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO === '1') {
    const localizar = () => envDoGrupo(envOriginal, chamar, ev.data?.key?.remoteJid)
    env = await localizar().catch(localizar).catch((e) => { registrar('WhatsApp direto:', 'grupo_nao_localizado', e?.name ?? ''); return envOriginal })
  }
  const doAssistente = env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO === '1' && !!env.LF_CENTRAL_GRUPO_PILOTO && ev.data?.key?.remoteJid === env.LF_CENTRAL_GRUPO_PILOTO
  // O Master vê o que aconteceu com a última mensagem; só a etapa, nunca o conteúdo.
  const anotar = (etapa) => doAssistente ? chamar('/rest/v1/rpc/central_whatsapp_evento', { method: 'POST', body: JSON.stringify({ p_grupo: env.LF_CENTRAL_GRUPO_PILOTO, p_etapa: etapa }) }).catch(() => null) : null
  const fim = async (resultado) => { await anotar(resultado); return { status: 200, json: { ok: true, resultado } } }
  if (ev.event !== 'messages.upsert') return { status: 200, json: { ok: true, resultado: 'ignorado' } }
  if (ev.data?.message) ev = { ...ev, data: { ...ev.data, message: abrirMensagem(ev.data.message) } }
  const textoRecebido = ev.data?.message?.conversation ?? ev.data?.message?.extendedTextMessage?.text
  // Eco dos próprios envios não é mensagem de ninguém.
  if (doAssistente && ev.data.key.fromMe === true && String(textoRecebido ?? '').includes(MARCA_SISTEMA)) return { status: 200, json: { ok: true, resultado: 'ignorado' } }
  const sinal = (etapa, http) => registrar('WhatsApp direto:', etapa, http ?? '')
  try {
    const [linha] = (await chamar('/rest/v1/whatsapp_config?select=*&id=eq.true')) ?? []
    const cfg = montarEvolution(linha, env, { exigirAtivo: true })
    if (!cfg || cfg.instancia !== instancia) { sinal('whatsapp_desligado'); return fim('desligado') }
    // Mensagem chegando é a prova de que a conexão está viva (server/whatsappVigia.mjs).
    if (agora() - (Date.parse(linha.verificado_em ?? '') || 0) > 300000) await sinalDeVida(chamar, agora()).catch(() => null)
    const inst = encodeURIComponent(instancia)
    const api = (rota, body) => evo(cfg, rota, { fetcher, ...(body ? { method: 'POST', body } : {}) })
    const grupoInfo = (grupo) => api(`group/findGroupInfos/${inst}?groupJid=${encodeURIComponent(grupo)}`)

    let motivo = null, pergunta = null, reservada = false
    // Saber se foi esta entrega que reservou a pergunta separa falha de verdade de mensagem repetida.
    const chamarCentral = async (rota, op) => {
      const r = await chamar(rota, op)
      if (rota.endsWith('/rpc/central_abrir_turno') && r?.interacao) reservada = true
      return r
    }
    const chaveInterna = randomBytes(32).toString('hex')
    const relay = env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO !== '1' ? null : criarRelayCentral({
      grupo: env.LF_CENTRAL_GRUPO_PILOTO, servico: env.LF_CENTRAL_WHATSAPP_PILOTO_NUMERO_SERVICO, token: chaveInterna,
      consultar: grupoInfo, enviar: api, conversaLivre: true, proprioNumero: true, marca: MARCA_SISTEMA, atrasoMaximo: 3600_000, agora,
      identidade: async () => {
        const dados = await api(`instance/fetchInstances?instanceName=${inst}`)
        return Array.isArray(dados) && dados.length === 1 && dados[0]?.name === instancia && dados[0].connectionStatus === 'open' ? dados[0].ownerJid : null
      },
      diagnosticar: (etapa, http) => { motivo ??= etapa; sinal(etapa, http) },
      chamar: async (body) => {
        if (body.tipo !== 'pergunta') return central(body)
        const citada = textoCitado(ev.data)
        pergunta = citada ? { ...body, citada } : body
        // Demorou: avisa uma vez que a pergunta aceita está em andamento. A resposta só sai depois deste aviso.
        let aviso = null, relogio
        const avisar = async () => {
          for (let i = 0; i < 2; i++) {
            const ok = await api(`message/sendText/${inst}`, { number: body.grupo, text: avisos.analisando }).then(() => true, (e) => { sinal('aviso_falhou', e?.status ?? e?.name); return false })
            if (ok) return anotar('aviso_enviado')
          }
          return anotar('aviso_falhou')
        }
        // A pergunta pode levar alguns segundos para ser aceita: sem isso, espera mais um pouco.
        const conferir = () => { if (reservada) aviso = avisar(); else relogio = setTimeout(conferir, 1000) }
        relogio = setTimeout(conferir, avisarApos)
        try { return await central(pergunta) } finally { clearTimeout(relogio); await aviso }
      },
    })
    async function central(body) {
        const [{ eventoWhatsAppIndividual }, { criarRoteadorCentral }, { criarCredencialCentral }] = await Promise.all([
          import('./centralWhatsAppIndividual.mjs'), import('./centralPonte.mjs'), import('./centralCredencialGratuita.mjs')])
        const rotear = criarRoteadorCentral({ chamar: chamarCentral, segredo: servico, fetcher, pesquisarCatalogo,
          perfilCotaGratuita: criarCredencialCentral({ chamar, env: envOriginal }).obter, grupoPiloto: env.LF_CENTRAL_GRUPO_PILOTO })
        // A origem já foi autenticada acima; a credencial da ponte do PC dá lugar a uma descartável, desta chamada.
        const r = await eventoWhatsAppIndividual(body, { chave: chaveInterna, chamar, rotear, agora,
          env: { ...env, LF_CENTRAL_PILOT_TOKEN_SHA256: createHash('sha256').update(chaveInterna).digest('hex') } })
        if (r.status !== 200) throw new Error('HTTP ' + r.status)
        return r.json
    }
    const evento = selecionarEventoConsultora(ev, relay)
    if (!evento) {
      if (doAssistente && ev.data.key.fromMe === false && midia(ev.data.message) && !repetida(instancia + ':' + ev.data.key.id, agora())) {
        if (agora() - Number(ev.data.messageTimestamp) * 1000 < 600_000) await api(`message/sendText/${inst}`, { number: ev.data.key.remoteJid, text: avisos.midia })
        return fim('midia')
      }
      return fim('ignorado')
    }
    if (!evento.central) {
      await atender(evento.dados, async (b) => {
        const r = await processarConsultora({ instancia, ...b }, { chamar, obterChave, fetcher })
        if (r.status !== 200) throw new Error('HTTP ' + r.status)
        return r.json
      }, async (grupo) => {
        const r = await grupoInfo(grupo)
        if (r?.id !== grupo || !Array.isArray(r.participants)) throw new Error('Grupo indisponível')
        return r.participants
      }, api)
      return fim('consultora')
    }
    if (repetida(instancia + ':' + ev.data.key.id, agora())) return fim('repetida')
    sinal('recebida')
    const r = await evento.executar()
    if (r === 'aceito') { sinal('respondida'); return fim('respondida') }
    if (['pergunta_http', 'sem_resposta'].includes(motivo)) {
      // Já reservada por outra entrega da mesma mensagem: a resposta sai por lá e aqui não há o que avisar.
      if (!reservada && pergunta && (await central({ ...pergunta, tipo: 'validar_envio' }).catch(() => null))?.ok === true) return fim('repetida')
      motivo = reservada ? 'falha' : 'limite'
    }
    if (internas.includes(motivo)) motivo = 'falha'
    // Sem silêncio: explica a falha no próprio grupo. Aviso antigo ou repetido não gera explicação.
    const recente = agora() - Number(ev.data?.messageTimestamp) * 1000 < 45000
    if (recente && avisos[motivo]) await api(`message/sendText/${inst}`, { number: evento.grupo, text: avisos[motivo] })
    return fim(motivo ?? 'sem_resposta')
  } catch (e) {
    sinal('falha', e?.name)
    return fim('falha')
  }
}
