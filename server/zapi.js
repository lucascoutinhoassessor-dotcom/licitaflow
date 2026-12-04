// Z-API (API não oficial do WhatsApp): um número comum conectado por QR Code cria os grupos de cada empresa
// mentorada e manda nelas as mensagens do assistente e os avisos do mentor. Credenciais cifradas em
// notificacoes_config (zapi_*); a fila fica em public.mentoria_whatsapp_envios.
import { decifrar } from './asaas.js'

const BASE = 'https://api.z-api.io/instances'

/** Configuração da Z-API a partir da linha de notificacoes_config (tokens decifrados). null se incompleta. */
export function montarZapi(linha, env, { exigirAtivo = false } = {}) {
  if (!linha?.zapi_instancia || !linha.zapi_token_cifrado) return null
  if (exigirAtivo && !linha.zapi_ativo) return null
  return {
    instancia: linha.zapi_instancia,
    token: decifrar(linha.zapi_token_cifrado, env),
    clientToken: linha.zapi_client_token_cifrado ? decifrar(linha.zapi_client_token_cifrado, env) : null,
  }
}

/** Chama uma rota da Z-API. Lança erro com a mensagem da Z-API quando ela recusa. */
export async function zapi(cfg, rota, { method = 'GET', body, fetcher = fetch, timeoutMs = 20000 } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (cfg.clientToken) headers['Client-Token'] = cfg.clientToken
  const r = await fetcher(`${BASE}/${encodeURIComponent(cfg.instancia)}/token/${encodeURIComponent(cfg.token)}/${rota}`, {
    method, headers, signal: AbortSignal.timeout(timeoutMs), ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let json = null
  try { json = await r.json() } catch { /* sem corpo */ }
  if (!r.ok || json?.error) {
    const motivo = typeof json?.error === 'string' ? json.error : typeof json?.message === 'string' ? json.message : `HTTP ${r.status}`
    const e = new Error(`Z-API: ${String(motivo).slice(0, 200)}`); e.status = r.status || 502; throw e
  }
  return json
}

/** Situação da conexão e, se desconectado, o QR Code para ler no celular (data URL). */
export async function statusZapi(cfg, fetcher = fetch) {
  const s = await zapi(cfg, 'status', { fetcher })
  const conectado = !!s?.connected
  let qr = null
  if (!conectado) {
    try {
      const q = await zapi(cfg, 'qr-code/image', { fetcher })
      const img = typeof q === 'string' ? q : q?.value ?? q?.image ?? q?.base64 ?? null
      if (typeof img === 'string' && img.length > 100) qr = img.startsWith('data:') ? img : `data:image/png;base64,${img}`
    } catch { qr = null }
  }
  return { conectado, celular: !!s?.smartphoneConnected, erro: conectado ? null : s?.error ?? null, qr }
}

export const enviarTexto = (cfg, para, mensagem, fetcher = fetch) => zapi(cfg, 'send-text', { method: 'POST', body: { phone: para, message: mensagem }, fetcher })

/** Nome do grupo no WhatsApp (limite de 100 caracteres). */
export function nomeGrupo(grupo, empresa) {
  const n = `${String(grupo ?? '').trim()} · ${String(empresa ?? '').trim()}`.replace(/\s+/g, ' ')
  return n.length > 100 ? n.slice(0, 99).trimEnd() + '…' : n
}

/** Entrega a fila dos grupos (chamada pelo banco com o token do agendador). */
export async function entregarFilaWhatsapp({ token, chamar, env = process.env, fetcher = fetch, limiteMs = 45000 }) {
  const rpc = (nome, corpo) => chamar(`/rest/v1/rpc/${nome}`, { method: 'POST', body: JSON.stringify(corpo) })
  await rpc('lembretes_autorizar', { p_token: token })
  const [linha] = (await chamar('/rest/v1/notificacoes_config?select=*&id=eq.true')) ?? []
  let cfg = null
  try { cfg = montarZapi(linha, env, { exigirAtivo: true }) } catch { cfg = null }
  if (!cfg) return { enviadas: 0, falhas: 0, motivo: 'Z-API desligada' }
  const inicio = Date.now()
  let enviadas = 0, falhas = 0
  while (Date.now() - inicio < limiteMs) {
    const lote = (await rpc('mentoria_whatsapp_lote', { p_token: token })) ?? []
    if (!lote.length) break
    // Um por vez: a Z-API e o WhatsApp não gostam de rajadas (risco de bloqueio do número).
    for (const m of lote) {
      let ok = false, erro = null
      if (!m.grupo) erro = 'Grupo do WhatsApp removido'
      else {
        try { await enviarTexto(cfg, m.grupo, m.texto, fetcher); ok = true } catch (e) { erro = e.message }
      }
      await rpc('mentoria_whatsapp_concluir', { p_token: token, p_id: m.id, p_ok: ok, p_erro: erro })
      if (ok) enviadas++; else falhas++
      await new Promise((r) => setTimeout(r, ok ? 1200 : 200))
    }
  }
  return { enviadas, falhas }
}
