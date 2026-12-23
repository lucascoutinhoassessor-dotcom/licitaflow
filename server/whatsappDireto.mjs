// Canal direto: a Evolution hospedada entrega cada mensagem em /api/push e o próprio site responde.
// Substitui a ponte do PC. As conferências (grupo exato, participantes, autorização, cota) são as mesmas:
// a lógica vem de scripts/consultora-docker.mjs e do roteador da Central, só muda o transporte.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { atender, criarRelayCentral, selecionarEventoConsultora } from '../scripts/consultora-docker.mjs'
import { processarConsultora } from './consultora.js'
import { evo, montarEvolution } from './evolution.js'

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
  pergunta_http: 'Recebi sua mensagem, mas não consegui responder. Pode ser o limite de perguntas de hoje ou uma falha na busca. Tente de novo em alguns minutos.',
  sem_resposta: 'Recebi sua mensagem, mas não consegui responder. Pode ser o limite de perguntas de hoje ou uma falha na busca. Tente de novo em alguns minutos.',
}

export async function receberWhatsappDireto(ev, { senha, chamar, env, servico, fetcher = fetch, pesquisarCatalogo, obterChave, agora = Date.now, registrar = console.info }) {
  const instancia = typeof ev?.instance === 'string' ? ev.instance : ''
  if (!servico || !instanciaOk.test(instancia) || !iguais(senha, senhaWhatsappDireto(servico, instancia)))
    return { status: 403, json: { error: 'Não autorizado' } }
  // Daqui em diante sempre 200: a Evolution repete o aviso quando recebe erro, e repetir geraria respostas dobradas.
  const fim = (resultado) => ({ status: 200, json: { ok: true, resultado } })
  if (ev.event !== 'messages.upsert') return fim('ignorado')
  const sinal = (etapa, http) => registrar('WhatsApp direto:', etapa, http ?? '')
  try {
    const [linha] = (await chamar('/rest/v1/whatsapp_config?select=*&id=eq.true')) ?? []
    const cfg = montarEvolution(linha, env, { exigirAtivo: true })
    if (!cfg || cfg.instancia !== instancia) { sinal('whatsapp_desligado'); return fim('desligado') }
    const inst = encodeURIComponent(instancia)
    const api = (rota, body) => evo(cfg, rota, { fetcher, ...(body ? { method: 'POST', body } : {}) })
    const grupoInfo = (grupo) => api(`group/findGroupInfos/${inst}?groupJid=${encodeURIComponent(grupo)}`)

    let motivo = null
    const chaveInterna = randomBytes(32).toString('hex')
    const relay = env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO !== '1' ? null : criarRelayCentral({
      grupo: env.LF_CENTRAL_GRUPO_PILOTO, servico: env.LF_CENTRAL_WHATSAPP_PILOTO_NUMERO_SERVICO, token: chaveInterna,
      consultar: grupoInfo, enviar: api, conversaLivre: true, proprioNumero: true, agora,
      identidade: async () => {
        const dados = await api(`instance/fetchInstances?instanceName=${inst}`)
        return Array.isArray(dados) && dados.length === 1 && dados[0]?.name === instancia && dados[0].connectionStatus === 'open' ? dados[0].ownerJid : null
      },
      diagnosticar: (etapa, http) => { motivo ??= etapa; sinal(etapa, http) },
      chamar: async (body) => {
        const [{ eventoWhatsAppIndividual }, { criarRoteadorCentral }, { criarCredencialCentral }] = await Promise.all([
          import('./centralWhatsAppIndividual.mjs'), import('./centralPonte.mjs'), import('./centralCredencialGratuita.mjs')])
        const rotear = criarRoteadorCentral({ chamar, segredo: servico, fetcher, pesquisarCatalogo,
          perfilCotaGratuita: criarCredencialCentral({ chamar, env }).obter, grupoPiloto: env.LF_CENTRAL_GRUPO_PILOTO })
        // A origem já foi autenticada acima; a credencial da ponte do PC dá lugar a uma descartável, desta chamada.
        const r = await eventoWhatsAppIndividual(body, { chave: chaveInterna, chamar, rotear, agora,
          env: { ...env, LF_CENTRAL_PILOT_TOKEN_SHA256: createHash('sha256').update(chaveInterna).digest('hex') } })
        if (r.status !== 200) throw new Error('HTTP ' + r.status)
        return r.json
      },
    })
    const evento = selecionarEventoConsultora(ev, relay)
    if (!evento) return fim('ignorado')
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
    sinal('recebida')
    const r = await evento.executar()
    if (r === 'aceito') { sinal('respondida'); return fim('respondida') }
    // Sem silêncio: explica a falha no próprio grupo. Aviso antigo ou repetido não gera explicação.
    const recente = agora() - Number(ev.data?.messageTimestamp) * 1000 < 45000
    if (recente && avisos[motivo]) await api(`message/sendText/${inst}`, { number: evento.grupo, text: avisos[motivo] })
    return fim(motivo ?? 'sem_resposta')
  } catch (e) {
    sinal('falha', e?.name)
    return fim('falha')
  }
}
