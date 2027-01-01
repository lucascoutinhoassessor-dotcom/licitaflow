// Notificações push (Web Push) dos avisos do LicitaForce.
// GET                      → chave pública VAPID (o aparelho precisa dela para se inscrever)
// POST {acao:'inscrever'}  → grava a inscrição deste aparelho para o usuário logado
// POST {acao:'cancelar'}   → remove a inscrição deste aparelho
// POST {acao:'testar'}     → manda uma notificação de teste para os aparelhos do usuário logado
// POST {acao:'enviar'}     → (só master) manda o push de um aviso recém-publicado, uma vez só
// POST {acao:'agendados'}  → (pg_cron, sem login) manda os pushes agendados que já venceram
// POST {acao:'ia_previa'}  → (só master) a IA redige, para cada cliente escolhido, a mensagem pedida na instrução
// POST {acao:'mensagens-ia'} → (agendador, token) a IA personaliza e publica as mensagens da rotina do horário
// POST {acao:'engajamento'} → (agendador, token) a IA reescreve e publica as mensagens de engajamento do turno
// POST {acao:'engajamento_previa'} → (só master) prévia com a IA do que cada turno mandaria hoje a um cliente
// As chaves VAPID são geradas no primeiro uso e guardadas em push_vapid (só a chave de serviço lê).
import webpushPadrao, { PREFIXO_APP, tokenAppValido } from './pushNativo.js'
import { entregarNotificacoes, enviarWhatsapp, telefoneWhatsapp } from './notificacoes.js'
import { cifrar, decifrar } from './asaas.js'
import { enviarResumoAgentes } from './pushAgentes.js'
import { vigiarCargas } from './vigiaCargas.js'
import { vigiarSaude } from './saude.js'
import { vigiarWhatsapp } from './whatsappVigia.mjs'
import { previaMensagens, publicarMensagensIA } from './mensagensIA.js'
import { previaEngajamentoIA, publicarEngajamento, redigirComChave } from './engajamentoIA.js'
import { chaveDosAgentes } from './iaPlataforma.js'
import { publicarRascunhos } from './mentoriaAgente.js'
import { entregarFilaWhatsapp, enviarTexto, montarZapi, nomeGrupo, statusZapi, zapi } from './zapi.js'
import { atualizarEnderecoEvolution, executarWhatsappMaster } from './whatsappMaster.js'
import { processarWhatsapp } from './evolution.js'
import { eventoConsultora, administrarConsultora } from './consultora.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONTATO = 'https://licitaforce.com.br'
/** Endereços da marca antiga (LicitaFlow): não recebem inscrições novas. */
const ENDERECOS_ANTIGOS = /^https:\/\/(?:licitaflow-(?:prod|master)|licitaforce-app)\.vercel\.app$/

/** Texto curto para caber na notificação do celular. */
export function resumo(texto, max = 180) {
  const t = String(texto ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

/** Confere o formato da inscrição que o navegador devolveu (PushSubscription.toJSON()). */
export function inscricaoValida(s) {
  return !!s && typeof s.endpoint === 'string' && /^https:\/\/\S+$/.test(s.endpoint) && s.endpoint.length <= 1000
    && typeof s.keys?.p256dh === 'string' && s.keys.p256dh.length > 0 && s.keys.p256dh.length <= 200
    && typeof s.keys?.auth === 'string' && s.keys.auth.length > 0 && s.keys.auth.length <= 100
}

export function criarHandler({ webpush = webpushPadrao, fetcher = fetch, pesquisarCatalogo, redigir = null, redigirMentoria = undefined, redigirRotina = undefined, redigirEngajamento = undefined, fixtureCentralSemCota = false } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    const env = process.env
    const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
    const servico = env.SUPABASE_SERVICE_ROLE_KEY
    if (!base || !anon || !servico) return res.status(503).json({ error: 'Configuração Supabase ausente no servidor' })
    const garantirEntrega = async (cfg) => (await import('./whatsappDireto.mjs')).garantirWebhookDireto(cfg, { servico, fetcher })
    const token = req.headers.authorization

    async function chamar(path, options = {}, comServico = true) {
      const h = comServico ? { apikey: servico, Authorization: `Bearer ${servico}` } : { apikey: anon, Authorization: token }
      const r = await fetcher(base + path, { ...options, headers: { 'Content-Type': 'application/json', ...h, ...options.headers }, signal: AbortSignal.timeout(15000) })
      let json = null
      try { json = await r.json() } catch { /* resposta sem corpo */ }
      if (!r.ok) { const e = new Error(json?.message || json?.msg || 'Falha no banco'); e.status = r.status; throw e }
      return json
    }

    // IA cadastrada em Master → IA dos agentes, para o cliente `org` (o Gemini só para os clientes liberados ali).
    async function iaDosAgentes(org) {
      const banco = async (caminho, { metodo = 'GET', corpo } = {}) => {
        const r = await fetcher(`${base}/rest/v1/${caminho}`, { method: metodo, headers: { apikey: servico, Authorization: `Bearer ${servico}`, 'Content-Type': 'application/json' },
          body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(15000) })
        if (!r.ok) throw Object.assign(new Error('Falha no banco'), { status: 502 })
        return r
      }
      return chaveDosAgentes({ banco, org, segredo: servico })
    }

    async function chaves() {
      const [linha] = await chamar('/rest/v1/push_vapid?select=publica,privada&id=eq.true')
      if (linha) return linha
      const k = webpush.generateVAPIDKeys()
      // Se duas chamadas gerarem ao mesmo tempo, vale a que gravou primeiro.
      await chamar('/rest/v1/push_vapid?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ id: true, publica: k.publicKey, privada: k.privateKey }) })
      const [gravada] = await chamar('/rest/v1/push_vapid?select=publica,privada&id=eq.true')
      return gravada
    }

    /** Envia o push de um aviso que já está na hora. Devolve null se já foi enviado, está agendado ou foi arquivado. */
    async function enviarAviso(id, folgaMs = 0, eu = null) {
      // Reserva o envio: só uma chamada consegue marcar push_enviado_em.
      const agora = new Date().toISOString()
      // folgaMs: o "Publicar agora" grava publicar_em com o relógio do banco; um relógio do servidor um pouco
      // atrasado não pode deixar o aviso recém-publicado como "Push pendente".
      const limite = new Date(Date.now() + folgaMs).toISOString()
      const reservados = await chamar(`/rest/v1/plataforma_avisos?id=eq.${id}&ativo=is.true&enviar_push=is.true&push_enviado_em=is.null&publicar_em=lte.${limite}&select=id,titulo,texto,org_id,org_ids,som`,
        { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ push_enviado_em: agora }) })
      const aviso = reservados?.[0]
      if (!aviso) return null

      // Destinatários: membros das organizações do aviso (ou de qualquer organização ativa, se for para todos).
      // Em páginas de 1000: o banco devolve no máximo isso por consulta e "todos" passa disso.
      const orgs = aviso.org_ids?.length ? aviso.org_ids : aviso.org_id ? [aviso.org_id] : []
      const membros = []
      for (let pagina = 0; ; pagina++) {
        const lote = (await chamar(`/rest/v1/memberships?select=user_id,organizations!inner(suspensa)&organizations.suspensa=eq.false${orgs.length ? `&org_id=in.(${orgs.join(',')})` : ''}&order=user_id,org_id&limit=1000&offset=${pagina * 1000}`)) ?? []
        membros.push(...lote)
        if (lote.length < 1000) break
      }
      const usuarios = [...new Set(membros.map(m => m.user_id))]
      let inscricoes = []
      for (let i = 0; i < usuarios.length; i += 100) {
        const lote = usuarios.slice(i, i + 100).join(',')
        inscricoes = inscricoes.concat((await chamar(`/rest/v1/push_inscricoes?select=id,user_id,endpoint,p256dh,auth&user_id=in.(${lote})`)) ?? [])
      }
      // Para o master entender o resultado: quantas pessoas recebem o aviso, quantas têm aparelho com push e
      // se a conta dele (quando é destinatária) tem algum aparelho inscrito.
      const comAparelho = new Set(inscricoes.map(s => s.user_id))
      const resumoEnvio = { pessoas: usuarios.length, comAparelho: comAparelho.size,
        ...(eu ? { voce: !usuarios.includes(eu) ? 'fora' : comAparelho.has(eu) ? 'com-aparelho' : 'sem-aparelho' } : {}) }
      if (!inscricoes.length) return { enviados: 0, falhas: 0, ...resumoEnvio }
      const r = await disparar(inscricoes, { id: aviso.id, titulo: aviso.titulo, texto: resumo(aviso.texto), url: '/app/avisos', tag: aviso.id, som: aviso.som || 'principal' })
      return { enviados: r.enviados, falhas: r.falhas, ...resumoEnvio, ...(r.falhas ? { erros: r.erros.slice(0, 5) } : {}) }
    }

    /** Manda o push para cada aparelho e devolve o resultado de cada um (o motivo vem do serviço de push do navegador). */
    async function disparar(inscricoes, dados) {
      const k = await chaves()
      webpush.setVapidDetails(CONTATO, k.publica, k.privada)
      const payload = JSON.stringify(dados)
      let enviados = 0, falhas = 0
      const mortas = [], chaveAntiga = [], erros = [], resultados = []
      for (let i = 0; i < inscricoes.length; i += 25) {
        await Promise.all(inscricoes.slice(i, i + 25).map(async s => {
          try {
            // urgency high: o Android/Chrome entrega na hora, sem esperar o aparelho "acordar" (modo soneca).
            const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: 'high', timeout: 10000 })
            enviados++
            resultados.push({ aparelho: s.aparelho ?? '', ok: true, status: r?.statusCode ?? 201 })
          } catch (e) {
            falhas++
            const status = e?.statusCode ?? 0
            const motivo = resumo(e?.body || e?.message || 'sem resposta', 160)
            erros.push({ status, motivo })
            resultados.push({ aparelho: s.aparelho ?? '', ok: false, status, motivo })
            if (status === 404 || status === 410) mortas.push(s.id)
            else if (status === 403) chaveAntiga.push(s.id)
          }
        }))
      }
      // 403 = inscrição feita com outra chave do servidor: nunca mais vai aceitar. Só sai quando outro aparelho
      // aceitou no mesmo envio (prova de que a chave atual vale); o aparelho se inscreve de novo ao abrir o app.
      if (enviados) mortas.push(...chaveAntiga)
      // Aparelhos que desinstalaram ou revogaram a permissão: some da lista.
      if (mortas.length) await chamar(`/rest/v1/push_inscricoes?id=in.(${mortas.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => undefined)
      return { enviados, falhas, erros, resultados, removidos: mortas.length }
    }

    try {
      if (req.method === 'GET') return res.status(200).json({ chave: (await chaves()).publica })
      if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
      const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
      // Evolution hospedada fora do PC: ela mesma entrega a mensagem aqui, sem ponte (server/whatsappDireto.mjs).
      if (req.headers['x-lf-whatsapp'] !== undefined) {
        const { receberWhatsappDireto } = await import('./whatsappDireto.mjs')
        const r = await receberWhatsappDireto(corpo, { senha: req.headers['x-lf-whatsapp'], chamar, env, servico, fetcher, pesquisarCatalogo, obterChave: iaDosAgentes })
        return res.status(r.status).json(r.json)
      }
      // Dispatch opt-in para ações novas exatas; não interceptar nenhum callback comercial.
      if (['whatsapp-central-piloto','central-chat','central_credencial_gratuita','wpp_central_canal','wpp_central_piloto_individual'].includes(corpo?.acao)) {
        const fixture=fixtureCentralSemCota===true&&fetcher!==fetch&&base==='https://teste.invalid'&&env.VERCEL_ENV!=='production'
        const pilotoIndividual = env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO === '1' && ['whatsapp-central-piloto','wpp_central_piloto_individual'].includes(corpo.acao)
        if (!fixture && !pilotoIndividual && (env.VERCEL_ENV !== 'production' || env.LF_CENTRAL_ATIVA !== '1')) {
          return res.status(corpo.acao === 'whatsapp-central-piloto' ? 404 : 409).json({ error: 'Central não habilitada neste ambiente.' })
        }
        const { despacharCentral } = await import('./centralPush.mjs')
        return await despacharCentral(corpo, {req,res,chamar,env,servico,token,fetcher,pesquisarCatalogo,fixture})
      }
      // Service worker de um endereço antigo largando a própria inscrição (public/sw.js). Sem login: o endpoint
      // é uma URL secreta do serviço de push, e quem a conhece só consegue apagar aquela inscrição.
      if (corpo.acao === 'cancelar-antigo') {
        const endpoint = String(corpo.endpoint ?? '')
        if (!/^https:\/\/\S+$/.test(endpoint) || endpoint.length > 1000) return res.status(400).json({ error: 'Aparelho inválido' })
        await chamar(`/rest/v1/push_inscricoes?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
        return res.status(200).json({ ok: true })
      }
      if (corpo.acao === 'lembretes') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await entregarNotificacoes({ token: coleta, chamar, webpush, fetcher }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível entregar os lembretes' })
        }
      }
      // Agente da mentoria com "IA redige": o agendador manda os rascunhos para a IA e publica cada um.
      if (corpo.acao === 'mentoria-agente') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await publicarRascunhos({ token: coleta, chamar, ...(redigirMentoria ? { redigir: redigirMentoria } : {}) }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível publicar as mensagens do agente' })
        }
      }
      // Rotina das mensagens da IA com "IA redige": o agendador manda os rascunhos para a IA personalizar e publica.
      if (corpo.acao === 'mensagens-ia') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await publicarMensagensIA({ token: coleta, chamar, ...(redigirRotina ? { redigir: redigirRotina } : {}) }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível publicar as mensagens da IA' })
        }
      }
      // IA de engajamento: o agendador manda os rascunhos do turno para a IA reescrever e publica cada um.
      if (corpo.acao === 'engajamento') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await publicarEngajamento({ token: coleta, chamar, obterChave: iaDosAgentes, ...(redigirEngajamento ? { redigir: redigirEngajamento } : {}) }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível publicar as mensagens de engajamento' })
        }
      }
      // Fila dos grupos de WhatsApp da mentoria (Z-API): o banco chama quando entra mensagem nova.
      if (corpo.acao === 'mentoria-whatsapp') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await entregarFilaWhatsapp({ token: coleta, chamar, fetcher }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível entregar as mensagens nos grupos' })
        }
      }
      // WhatsApp com grupos automáticos (Evolution na Oracle): o banco chama quando há grupo a criar ou mensagem na fila.
      if (corpo.acao === 'whatsapp-grupos') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await processarWhatsapp({ token: coleta, chamar, fetcher }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível processar o WhatsApp dos grupos' })
        }
      }
      // Evolution no PC do master: o túnel muda de endereço a cada reinício e o próprio PC avisa o novo (chave da Evolution como prova).
      if (corpo.acao === 'whatsapp-consultora') {
        const r = await eventoConsultora(corpo, { chave: req.headers['x-consultora'], chamar, obterChave: iaDosAgentes, fetcher })
        return res.status(r.status).json(r.json)
      }
      if (corpo.acao === 'whatsapp-endereco') {
        const r = await atualizarEnderecoEvolution({ url: corpo.url, chave: req.headers.apikey, chamar, fetcher })
        return res.status(r.status).json(r.json)
      }
      // Conexão do WhatsApp: prova de verdade, reconecta sozinho e avisa os masters se não voltar.
      if (corpo.acao === 'whatsapp-vigia') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await vigiarWhatsapp({ token: coleta, chamar, env, fetcher, garantirEntrega }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível conferir o WhatsApp' })
        }
      }
      // Vigia das cargas do GitHub (pg_cron de hora em hora): dispara a carga atrasada e avisa os masters.
      // Na mesma ronda: conexão do WhatsApp e saúde do banco (com correção, se o master ligou).
      if (corpo.acao === 'vigia-cargas') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          const [cargas] = await Promise.all([vigiarCargas({ token: coleta, chamar, env, fetcher }),
            vigiarWhatsapp({ token: coleta, chamar, env, fetcher, garantirEntrega }).catch((e) => console.warn('WhatsApp vigia:', e.name)),
            vigiarSaude({ token: coleta, chamar, env, fetcher }).catch((e) => console.warn('Saúde vigia:', e.name, e.status ?? ''))])
          return res.status(200).json(cargas)
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível conferir as cargas' })
        }
      }
      if (corpo.acao === 'resumo-agentes') {
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,128}$/.test(coleta)) return res.status(401).json({ error: 'Não autorizado' })
        try {
          return res.status(200).json(await enviarResumoAgentes({ token: coleta, chamar, webpush }))
        } catch (e) {
          return res.status(/token/i.test(e.message) ? 401 : 502).json({ error: 'Não foi possível enviar o resumo dos agentes' })
        }
      }
      // Chamado pelo pg_cron a cada minuto quando há push vencido. Não precisa de login: só dispara o que
      // já está na hora e ainda não saiu (cada aviso é reservado antes de enviar, então nunca sai duas vezes).
      if (corpo.acao === 'agendados') {
        const agora = new Date().toISOString(), ontem = new Date(Date.now() - 86400000).toISOString()
        const vencidos = await chamar(`/rest/v1/plataforma_avisos?select=id&enviar_push=is.true&ativo=is.true&push_enviado_em=is.null&publicar_em=lte.${agora}&publicar_em=gt.${ontem}&order=publicar_em&limit=10`)
        let avisos = 0, enviados = 0, falhas = 0
        for (const { id } of vencidos ?? []) {
          const r = await enviarAviso(id)
          if (r) { avisos++; enviados += r.enviados; falhas += r.falhas }
        }
        return res.status(200).json({ avisos, enviados, falhas })
      }
      if (!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({ error: 'Entre na sua conta' })
      const eu = await chamar('/auth/v1/user', {}, false)
      if (!eu?.id) return res.status(401).json({ error: 'Entre na sua conta' })
      const body = corpo

      if (body.acao === 'inscrever') {
        const s = body.inscricao
        if (!inscricaoValida(s)) return res.status(400).json({ error: 'Inscrição inválida' })
        // O Chrome mostra o endereço dono da inscrição em cada notificação: só o endereço novo inscreve.
        if (ENDERECOS_ANTIGOS.test(String(req.headers.origin ?? ''))) return res.status(409).json({ error: 'Ative as notificações pelo endereço novo: licitaforce.com.br' })
        // O mesmo aparelho pode trocar de conta: a inscrição passa a ser de quem está logado agora.
        await chamar('/rest/v1/push_inscricoes?on_conflict=endpoint', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ user_id: eu.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, aparelho: String(req.headers['user-agent'] ?? '').slice(0, 300) }) })
        return res.status(200).json({ ok: true })
      }

      // App LicitaForce para Android: o token do Firebase vira uma inscrição como as do navegador (server/pushNativo.js).
      if (body.acao === 'inscrever-app' || body.acao === 'cancelar-app') {
        if (!tokenAppValido(body.token)) return res.status(400).json({ error: 'Aparelho inválido' })
        const endpoint = PREFIXO_APP + body.token
        if (body.acao === 'cancelar-app') {
          await chamar(`/rest/v1/push_inscricoes?user_id=eq.${eu.id}&endpoint=eq.${encodeURIComponent(endpoint)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
          return res.status(200).json({ ok: true })
        }
        await chamar('/rest/v1/push_inscricoes?on_conflict=endpoint', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ user_id: eu.id, endpoint, p256dh: 'app', auth: 'app', aparelho: String(req.headers['user-agent'] ?? '').slice(0, 300) }) })
        return res.status(200).json({ ok: true })
      }

      // Compatibilidade com páginas antigas: uma contagem de uma organização não identifica
      // quais avisos podem ser removidos da bandeja nativa (que recebe avisos de toda a conta).
      if (body.acao === 'sincronizar-app') {
        const n = Number(body.naoLidas)
        if (!Number.isSafeInteger(n) || n < 0 || n > 9999) return res.status(400).json({ error: 'Número inválido' })
        return res.status(200).json({ ok: true, enviados: 0 })
      }

      if (body.acao === 'cancelar') {
        if (typeof body.endpoint !== 'string' || body.endpoint.length > 1000) return res.status(400).json({ error: 'Aparelho inválido' })
        await chamar(`/rest/v1/push_inscricoes?user_id=eq.${eu.id}&endpoint=eq.${encodeURIComponent(body.endpoint)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
        return res.status(200).json({ ok: true })
      }

      // Teste: manda uma notificação só para os aparelhos de quem pediu e devolve o resultado de cada um.
      if (body.acao === 'testar') {
        // Diagnóstico técnico (aparelhos, códigos do serviço de push): só o master usa, pelo painel master.
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        const inscricoes = await chamar(`/rest/v1/push_inscricoes?select=id,endpoint,p256dh,auth,aparelho&user_id=eq.${eu.id}`)
        if (!inscricoes?.length) return res.status(200).json({ enviados: 0, falhas: 0, resultados: [], removidos: 0 })
        const r = await disparar(inscricoes, { titulo: 'Teste de notificação', texto: 'Se você está vendo isto, o push chegou neste aparelho.', url: '/app/avisos', tag: `licitaforce-teste-${Date.now()}` })
        return res.status(200).json({ enviados: r.enviados, falhas: r.falhas, resultados: r.resultados, removidos: r.removidos })
      }

      if (body.acao === 'enviar') {
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        if (!UUID.test(String(body.aviso ?? ''))) return res.status(400).json({ error: 'Aviso inválido' })
        const r = await enviarAviso(body.aviso, 120000, eu.id)
        return res.status(200).json(r ?? { enviados: 0, falhas: 0, motivo: 'já enviado, agendado ou arquivado' })
      }

      // Aviso de mentoria recém-enviado: push para os aparelhos das empresas do grupo, uma vez só.
      if (body.acao === 'mentoria') {
        if (!UUID.test(String(body.aviso ?? ''))) return res.status(400).json({ error: 'Aviso inválido' })
        // Com o login do mentor: as políticas só mostram o aviso a quem administra ou participa do grupo.
        const [visto] = await chamar(`/rest/v1/mentoria_avisos?select=id,grupo_id&id=eq.${body.aviso}`, {}, false)
        if (!visto) return res.status(404).json({ error: 'Aviso não encontrado' })
        const gere = await chamar('/rest/v1/rpc/mentoria_pode_gerir', { method: 'POST', body: JSON.stringify({ p_grupo: visto.grupo_id }) }, false)
        if (gere !== true) return res.status(403).json({ error: 'Acesso restrito ao mentor' })
        const limite = new Date(Date.now() - 3600_000).toISOString()
        const [aviso] = await chamar(`/rest/v1/mentoria_avisos?id=eq.${body.aviso}&push_enviado_em=is.null&created_at=gt.${limite}&select=id,titulo,texto`,
          { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ push_enviado_em: new Date().toISOString() }) })
        if (!aviso) return res.status(200).json({ enviados: 0, falhas: 0, motivo: 'já enviado' })
        const entregas = await chamar(`/rest/v1/mentoria_entregas?select=org_id&aviso_id=eq.${aviso.id}`)
        const orgs = (entregas ?? []).map((e) => e.org_id)
        if (!orgs.length) return res.status(200).json({ enviados: 0, falhas: 0 })
        const membros = await chamar(`/rest/v1/memberships?select=user_id&org_id=in.(${orgs.join(',')})`)
        const usuarios = [...new Set((membros ?? []).map((m) => m.user_id))]
        let inscricoes = []
        for (let i = 0; i < usuarios.length; i += 100) inscricoes = inscricoes.concat(await chamar(`/rest/v1/push_inscricoes?select=id,endpoint,p256dh,auth&user_id=in.(${usuarios.slice(i, i + 100).join(',')})`))
        if (!inscricoes.length) return res.status(200).json({ enviados: 0, falhas: 0 })
        const r = await disparar(inscricoes, { id: aviso.id, titulo: aviso.titulo, texto: resumo(aviso.texto || 'Novo aviso do seu mentor'), url: `/app/mentoria#${aviso.id}`, tag: `mentoria-${aviso.id}` })
        return res.status(200).json({ enviados: r.enviados, falhas: r.falhas })
      }

      // Mensagens da IA pedidas na hora: devolve a prévia redigida para cada cliente; o envio é feito pelo
      // painel (admin_mensagens_ia_enviar) depois que o master revisa.
      if (body.acao === 'ia_previa') {
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        const instrucao = String(body.instrucao ?? '').trim()
        if (instrucao.length < 5 || instrucao.length > 1000) return res.status(400).json({ error: 'Escreva a instrução para a IA (até 1.000 caracteres).' })
        const orgs = body.orgs == null ? null : Array.isArray(body.orgs) && body.orgs.length <= 40 && body.orgs.every((x) => UUID.test(String(x))) ? body.orgs : undefined
        if (orgs === undefined) return res.status(400).json({ error: 'Clientes inválidos (até 40 por vez).' })
        if (!process.env.ANTHROPIC_API_KEY && !redigir) return res.status(503).json({ error: 'A IA ainda não foi ativada no servidor (chave ANTHROPIC_API_KEY ausente). As mensagens automáticas continuam saindo com os modelos prontos.' })
        const analises = await chamar('/rest/v1/rpc/admin_mensagens_ia_analises', { method: 'POST', body: JSON.stringify({ p_orgs: orgs }) }, false)
        try {
          return res.status(200).json(await (redigir ?? previaMensagens)({ instrucao, analises: analises ?? [] }))
        } catch (e) {
          return res.status(e?.status === 503 ? 503 : 500).json({ error: e?.status === 503 ? e.message : 'Não foi possível gerar a prévia agora' })
        }
      }

      // IA de engajamento: prévia com a IA do que cada turno mandaria hoje a um cliente (nada é gravado nem enviado).
      if (body.acao === 'engajamento_previa') {
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        if (!UUID.test(String(body.org ?? ''))) return res.status(400).json({ error: 'Cliente inválido' })
        try {
          // Haiku com a chave da Vercel; senão, a IA de Master → IA dos agentes (o Gemini só para clientes liberados ali).
          let redigir = redigirEngajamento ?? (process.env.ANTHROPIC_API_KEY ? undefined : null)
          if (redigir === null) {
            const ia = await iaDosAgentes(body.org).catch(() => null)
            if (!ia) return res.status(503).json({ error: 'Nenhuma IA disponível para este cliente: cadastre uma em Master → IA dos agentes (o Gemini precisa estar liberado para o cliente). Sem IA, as mensagens saem com o texto dos modelos.' })
            redigir = (m) => redigirComChave(m, ia, { fetcher })
          }
          const previa = await chamar('/rest/v1/rpc/admin_engajamento_previa', { method: 'POST', body: JSON.stringify({ p_org: body.org }) }, false)
          const [config] = await chamar('/rest/v1/engajamento_config?select=tom,orientacao&id=eq.true', {}, false)
          const [regra] = await chamar(`/rest/v1/engajamento_clientes?select=orientacao&org_id=eq.${body.org}`, {}, false)
          const [org] = await chamar(`/rest/v1/organizations?select=nome&id=eq.${body.org}`)
          return res.status(200).json(await previaEngajamentoIA({ previa, cliente: org?.nome ?? '', config: { ...config, orientacao_cliente: regra?.orientacao ?? null },
            ...(redigir ? { redigir } : {}) }))
        } catch (e) {
          return res.status(e?.status === 503 ? 503 : 500).json({ error: e?.status === 503 ? e.message : 'Não foi possível gerar a prévia agora' })
        }
      }

      // WhatsApp (API oficial da Meta) do canal de reserva: o token é cifrado aqui e nunca volta ao navegador.
      if (body.acao === 'whatsapp_salvar' || body.acao === 'whatsapp_testar') {
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        const [linha] = await chamar('/rest/v1/notificacoes_config?select=*&id=eq.true')
        if (body.acao === 'whatsapp_salvar') {
          const dados = { updated_at: new Date().toISOString() }
          const phone = String(body.phone_id ?? '').trim(), tk = String(body.token ?? '').trim()
          const template = String(body.template ?? '').trim(), idioma = String(body.idioma ?? '').trim()
          if (phone) { if (!/^[0-9]{5,30}$/.test(phone)) return res.status(400).json({ error: 'ID do número inválido (só dígitos)' }); dados.whatsapp_phone_id = phone }
          if (tk) { if (tk.length < 20 || tk.length > 1000) return res.status(400).json({ error: 'Token do WhatsApp inválido' }); dados.whatsapp_token_cifrado = cifrar(tk, process.env); dados.whatsapp_testado_em = null }
          if (template) { if (!/^[a-z0-9_]{1,250}$/.test(template)) return res.status(400).json({ error: 'Nome do modelo: só letras minúsculas, números e _' }); dados.whatsapp_template = template }
          if (idioma) { if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(idioma)) return res.status(400).json({ error: 'Idioma inválido (ex.: pt_BR)' }); dados.whatsapp_idioma = idioma }
          if (typeof body.ativo === 'boolean') dados.whatsapp_ativo = body.ativo
          const completo = (dados.whatsapp_phone_id || linha?.whatsapp_phone_id) && (dados.whatsapp_token_cifrado || linha?.whatsapp_token_cifrado)
          if (dados.whatsapp_ativo && !completo) return res.status(400).json({ error: 'Informe o ID do número e o token antes de ativar' })
          await chamar('/rest/v1/notificacoes_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(dados) })
          return res.status(200).json({ ok: true })
        }
        const para = telefoneWhatsapp(body.telefone)
        if (!para) return res.status(400).json({ error: 'Informe um celular com DDD' })
        if (!linha?.whatsapp_phone_id || !linha?.whatsapp_token_cifrado) return res.status(400).json({ error: 'Salve o ID do número e o token primeiro' })
        try {
          await enviarWhatsapp({ phoneId: linha.whatsapp_phone_id, token: decifrar(linha.whatsapp_token_cifrado, process.env), template: linha.whatsapp_template, idioma: linha.whatsapp_idioma },
            { para, titulo: 'Teste do LicitaForce', texto: 'Se você recebeu esta mensagem, o WhatsApp dos lembretes está funcionando.' }, fetcher)
        } catch (e) { return res.status(400).json({ error: e.message }) }
        await chamar('/rest/v1/notificacoes_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ whatsapp_testado_em: new Date().toISOString() }) })
        return res.status(200).json({ ok: true })
      }

      // Z-API (WhatsApp dos grupos da mentoria): credenciais cifradas aqui; o navegador nunca recebe os tokens.
      if (body.acao === 'zapi_salvar' || body.acao === 'zapi_status' || body.acao === 'zapi_testar') {
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        const [linha] = await chamar('/rest/v1/notificacoes_config?select=*&id=eq.true')
        if (body.acao === 'zapi_salvar') {
          const dados = { updated_at: new Date().toISOString() }
          const inst = String(body.instancia ?? '').trim(), tk = String(body.token ?? '').trim(), ct = String(body.client_token ?? '').trim()
          if (inst) { if (!/^[A-Za-z0-9_-]{6,80}$/.test(inst)) return res.status(400).json({ error: 'ID da instância inválido' }); dados.zapi_instancia = inst; dados.zapi_testado_em = null }
          if (tk) { if (!/^[A-Za-z0-9_-]{6,200}$/.test(tk)) return res.status(400).json({ error: 'Token da instância inválido' }); dados.zapi_token_cifrado = cifrar(tk, process.env); dados.zapi_testado_em = null }
          if (ct) { if (!/^[A-Za-z0-9_-]{6,200}$/.test(ct)) return res.status(400).json({ error: 'Token de segurança inválido' }); dados.zapi_client_token_cifrado = cifrar(ct, process.env) }
          if (body.client_token === null) dados.zapi_client_token_cifrado = null
          if (body.telefone_mentor !== undefined) {
            const t = String(body.telefone_mentor ?? '').trim()
            if (t) { const n = telefoneWhatsapp(t); if (!n) return res.status(400).json({ error: 'Seu celular: informe com DDD' }); dados.zapi_telefone_mentor = n } else dados.zapi_telefone_mentor = null
          }
          if (typeof body.ativo === 'boolean') dados.zapi_ativo = body.ativo
          const completo = (dados.zapi_instancia || linha?.zapi_instancia) && (dados.zapi_token_cifrado || linha?.zapi_token_cifrado)
          if (dados.zapi_ativo && !completo) return res.status(400).json({ error: 'Informe a instância e o token antes de ativar' })
          await chamar('/rest/v1/notificacoes_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(dados) })
          return res.status(200).json({ ok: true })
        }
        let cfg = null
        try { cfg = montarZapi(linha, process.env) } catch { cfg = null }
        if (!cfg) return res.status(400).json({ error: 'Salve a instância e o token da Z-API primeiro' })
        if (body.acao === 'zapi_status') {
          try { return res.status(200).json(await statusZapi(cfg, fetcher)) } catch (e) { return res.status(400).json({ error: e.message }) }
        }
        const para = telefoneWhatsapp(body.telefone)
        if (!para) return res.status(400).json({ error: 'Informe um celular com DDD' })
        try {
          await enviarTexto(cfg, para, '*Teste do LicitaForce*\nSe você recebeu esta mensagem, o WhatsApp dos grupos da mentoria está funcionando.', fetcher)
        } catch (e) { return res.status(400).json({ error: e.message }) }
        await chamar('/rest/v1/notificacoes_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ zapi_testado_em: new Date().toISOString() }) })
        return res.status(200).json({ ok: true })
      }

      // Grupo de WhatsApp de uma empresa mentorada: criar (ou incluir quem faltou) e mandar mensagem de teste.
      if (body.acao === 'zapi_grupo') {
        const grupoId = String(body.grupo ?? ''), orgId = String(body.org ?? '')
        if (!UUID.test(grupoId) || !UUID.test(orgId)) return res.status(400).json({ error: 'Grupo inválido' })
        const gere = await chamar('/rest/v1/rpc/mentoria_pode_gerir', { method: 'POST', body: JSON.stringify({ p_grupo: grupoId }) }, false)
        if (gere !== true) return res.status(403).json({ error: 'Acesso restrito ao mentor' })
        const [[linha], [membro], [grupo], [org]] = await Promise.all([
          chamar('/rest/v1/notificacoes_config?select=*&id=eq.true'),
          chamar(`/rest/v1/mentoria_membros?select=whatsapp_grupo_id,whatsapp_convite&grupo_id=eq.${grupoId}&org_id=eq.${orgId}`),
          chamar(`/rest/v1/mentoria_grupos?select=nome&id=eq.${grupoId}`),
          chamar(`/rest/v1/organizations?select=nome&id=eq.${orgId}`),
        ].map((p) => p.then((x) => x ?? [])))
        if (!membro || !grupo || !org) return res.status(404).json({ error: 'Empresa não está neste grupo' })
        let cfg = null
        try { cfg = montarZapi(linha, process.env) } catch { cfg = null }
        if (!cfg) return res.status(400).json({ error: 'Configure a Z-API primeiro (Mentoria → WhatsApp dos grupos)' })
        try {
          if (body.operacao === 'testar') {
            if (!membro.whatsapp_grupo_id) return res.status(400).json({ error: 'Crie o grupo desta empresa primeiro' })
            await enviarTexto(cfg, membro.whatsapp_grupo_id, `*Teste do LicitaForce*\nEste é o grupo de mentoria da ${org.nome}. As cobranças do assistente e os avisos do mentor chegam aqui.`, fetcher)
            return res.status(200).json({ ok: true })
          }
          // Celulares de quem é da empresa (perfil) e o do mentor.
          const membros = (await chamar(`/rest/v1/memberships?select=user_id&org_id=eq.${orgId}`)) ?? []
          const ids = membros.map((m) => m.user_id).filter((x) => UUID.test(String(x)))
          const perfis = ids.length ? (await chamar(`/rest/v1/profiles?select=telefone&id=in.(${ids.join(',')})`)) ?? [] : []
          const daEmpresa = [...new Set(perfis.map((p) => telefoneWhatsapp(p.telefone)).filter(Boolean))]
          const fones = [...new Set([...daEmpresa, linha.zapi_telefone_mentor].filter(Boolean))]
          if (!fones.length) return res.status(400).json({ error: 'Ninguém da empresa tem celular no perfil e o seu celular não está na configuração da Z-API' })
          if (membro.whatsapp_grupo_id) {
            await zapi(cfg, 'add-participant', { method: 'POST', body: { autoInvite: true, groupId: membro.whatsapp_grupo_id, phones: fones }, fetcher })
            return res.status(200).json({ ok: true, grupo: membro.whatsapp_grupo_id, convite: membro.whatsapp_convite, participantes: fones.length, sem_celular: ids.length - daEmpresa.length })
          }
          const r = await zapi(cfg, 'create-group', { method: 'POST', body: { autoInvite: true, groupName: nomeGrupo(grupo.nome, org.nome), phones: fones }, fetcher })
          const idGrupo = /^[0-9]{6,40}-group$/.test(String(r?.phone ?? '')) ? r.phone : null
          if (!idGrupo) return res.status(502).json({ error: 'A Z-API não devolveu o grupo criado' })
          let convite = String(r?.invitationLink ?? '').split('?')[0]
          if (!/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(convite)) convite = null
          await chamar(`/rest/v1/mentoria_membros?grupo_id=eq.${grupoId}&org_id=eq.${orgId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ whatsapp_grupo_id: idGrupo, whatsapp_convite: convite, whatsapp_criado_em: new Date().toISOString() }) })
          await enviarTexto(cfg, idGrupo, `*Bem-vindos ao grupo de mentoria*\nAqui chegam os avisos do mentor e as cobranças do assistente da ${org.nome}: oportunidades, metas, prazos e disputas.`, fetcher).catch(() => undefined)
          const fora = Array.isArray(r?.phonesNotAdded) ? r.phonesNotAdded.length : 0
          return res.status(200).json({ ok: true, grupo: idGrupo, convite, participantes: fones.length - fora, nao_adicionados: fora, sem_celular: ids.length - daEmpresa.length })
        } catch (e) { return res.status(400).json({ error: e.message }) }
      }

      // Master → WhatsApp e grupos: conexão por QR Code, configuração e controle de cada grupo.
      if (typeof body.acao === 'string' && body.acao.startsWith('wpp_')) {
        const admin = await chamar('/rest/v1/rpc/is_platform_admin', { method: 'POST', body: '{}' }, false)
        if (admin !== true) return res.status(403).json({ error: 'Acesso restrito ao master' })
        const r = body.acao === 'wpp_consultora'
          ? await administrarConsultora(body, { chamar, obterChave: iaDosAgentes, fetcher })
          : await executarWhatsappMaster(body, { chamar, fetcher, env, servico })
        return res.status(r.status).json(r.json)
      }

      return res.status(400).json({ error: 'Ação inválida' })
    } catch (e) {
      return res.status(e?.status === 401 ? 401 : 500).json({ error: e?.status === 401 ? 'Entre na sua conta' : 'Não foi possível concluir agora' })
    }
  }
}

export default criarHandler()

