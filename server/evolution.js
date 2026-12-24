// Evolution API (WhatsApp por QR Code, servidor próprio na Oracle Cloud grátis — docs/whatsapp-grupos.md).
// Esquema trazido do Onix Burger (instância, QR Code, status, envio) e completado com grupos: um grupo por empresa
// cliente com as pessoas da empresa e o celular do master como administrador. Configuração e chave cifrada em
// public.whatsapp_config; grupos em public.whatsapp_grupos; fila em public.whatsapp_envios.
import { decifrar } from './asaas.js'

export const JID_GRUPO = /^[0-9-]{10,60}@g\.us$/
const CONVITE = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/

/** Configuração a partir da linha de whatsapp_config (chave decifrada). null se incompleta. */
export function montarEvolution(linha, env, { exigirAtivo = false } = {}) {
  if (!linha?.url || !linha.chave_cifrada) return null
  if (exigirAtivo && !linha.ativo) return null
  return { url: String(linha.url).replace(/\/+$/, ''), instancia: linha.instancia || 'licitaforce', chave: decifrar(linha.chave_cifrada, env) }
}

/** Chama uma rota da Evolution. Lança erro com a mensagem dela quando recusa. */
/** Sinal invisível no fim de todo texto enviado pelo sistema: separa o que ele mandou do que a pessoa digita no mesmo número. */
export const MARCA_SISTEMA = '\u2060'

export async function evo(cfg, rota, { method = 'GET', body, fetcher = fetch, timeoutMs = 25000 } = {}) {
  if (rota.startsWith('message/sendText/') && typeof body?.text === 'string' && !body.text.endsWith(MARCA_SISTEMA)) body = { ...body, text: body.text + MARCA_SISTEMA }
  const r = await fetcher(`${cfg.url}/${rota}`, {
    method, redirect: 'error', headers: { 'Content-Type': 'application/json', apikey: cfg.chave }, signal: AbortSignal.timeout(timeoutMs),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let json = null
  try { json = await r.json() } catch { /* sem corpo */ }
  if (!r.ok) {
    const m = json?.response?.message ?? json?.message ?? json?.error
    const motivo = Array.isArray(m) ? m.flat().join('; ') : typeof m === 'string' ? m : `HTTP ${r.status}`
    const e = new Error(`WhatsApp: ${String(motivo).slice(0, 200)}`); e.status = r.status || 502; throw e
  }
  return json
}

const inst = (cfg) => encodeURIComponent(cfg.instancia)
const doGrupo = (jid) => `groupJid=${encodeURIComponent(jid)}`

/** Situação da instância: existe? conectada? número e nome do WhatsApp conectado. Aceita as respostas da v1 e da v2. */
export async function estadoEvolution(cfg, fetcher = fetch) {
  // A v2 devolve 404 quando a instância ainda não existe. Confirme na lista antes de criar.
  const lista = await evo(cfg, `instance/fetchInstances?instanceName=${inst(cfg)}`, { fetcher }).catch((e) => {
    if (e.status === 404) return evo(cfg, 'instance/fetchInstances', { fetcher })
    throw e
  })
  if (!lista || (!Array.isArray(lista) && !lista.name && !lista.instance)) throw new Error('O endereço configurado não respondeu como um servidor da Evolution.')
  const item = (Array.isArray(lista) ? lista : [lista]).find((i) => (i?.name ?? i?.instance?.instanceName) === cfg.instancia)
  if (!item) return { existe: false, conectado: false, numero: null, nome: null }
  const estado = item.connectionStatus ?? item.instance?.status ?? item.instance?.state
  const dono = String(item.ownerJid ?? item.instance?.owner ?? item.owner ?? '')
  const numero = dono.split('@')[0].replace(/\D/g, '') || null
  return { existe: true, conectado: estado === 'open', numero, nome: item.profileName ?? item.instance?.profileName ?? null }
}

/** QR Code para ler no celular (cria a instância se não existir). Já conectado: { conectado: true }. */
export async function conectarEvolution(cfg, fetcher = fetch, esperar = pausa) {
  const atual = await estadoEvolution(cfg, fetcher)
  if (atual.conectado) return { conectado: true, numero: atual.numero, qr: null, codigo: null }
  let c
  if (!atual.existe) {
    c = await evo(cfg, 'instance/create', { method: 'POST', body: { instanceName: cfg.instancia, qrcode: true, integration: 'WHATSAPP-BAILEYS', groupsIgnore: true, alwaysOnline: false, readMessages: false }, fetcher })
  }
  // Às vezes o Baileys ainda está iniciando e /connect devolve apenas count.
  for (let tentativa = 0; tentativa <= 4; tentativa++) {
    if (tentativa > 0) {
      if (tentativa > 1) await esperar(2000)
      c = await evo(cfg, `instance/connect/${inst(cfg)}`, { fetcher })
    }
    if (c?.instance?.state === 'open') return { conectado: true, numero: atual.numero, qr: null, codigo: null }
    const b64 = c?.base64 ?? c?.qrcode?.base64
    if (typeof b64 === 'string' && b64.length > 100) {
      const qr = b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`
      return { conectado: false, numero: null, qr, codigo: typeof c?.pairingCode === 'string' ? c.pairingCode : null }
    }
  }
  throw new Error('A Evolution ainda não gerou o QR Code. Aguarde alguns segundos e tente novamente.')
}

export const desconectarEvolution = (cfg, fetcher = fetch) => evo(cfg, `instance/logout/${inst(cfg)}`, { method: 'DELETE', fetcher })

export const enviarTexto = (cfg, para, texto, fetcher = fetch) =>
  evo(cfg, `message/sendText/${inst(cfg)}`, { method: 'POST', body: { number: para, text: texto }, fetcher })

/** Cria o grupo e devolve o JID (formato da v2 e da v1). */
export async function criarGrupo(cfg, { nome, participantes, descricao }, fetcher = fetch) {
  const r = await evo(cfg, `group/create/${inst(cfg)}`, { method: 'POST', body: { subject: nome, description: descricao ?? '', participants: participantes }, fetcher, timeoutMs: 45000 })
  const jid = [r?.id, r?.groupMetadata?.id, r?.gid, r?.groupJid].find((x) => JID_GRUPO.test(String(x ?? '')))
  if (!jid) throw Object.assign(new Error('WhatsApp: a Evolution não devolveu o grupo criado'), { status: 502 })
  return jid
}

/** Link de convite do grupo (ou null). */
export async function conviteGrupo(cfg, jid, fetcher = fetch) {
  try {
    const r = await evo(cfg, `group/inviteCode/${inst(cfg)}?${doGrupo(jid)}`, { fetcher })
    const url = String(r?.inviteUrl ?? (r?.inviteCode ? `https://chat.whatsapp.com/${r.inviteCode}` : '')).split('?')[0]
    return CONVITE.test(url) ? url : null
  } catch { return null }
}

export const participantes = (cfg, jid, acao, fones, fetcher = fetch) =>
  evo(cfg, `group/updateParticipant/${inst(cfg)}?${doGrupo(jid)}`, { method: 'POST', body: { action: acao, participants: fones }, fetcher })

export const sairDoGrupo = (cfg, jid, fetcher = fetch) => evo(cfg, `group/leaveGroup/${inst(cfg)}?${doGrupo(jid)}`, { method: 'DELETE', fetcher })

// Todo grupo nasce com a mesma apresentação. A Evolution baixa a imagem deste endereço público.
const IMAGEM_GRUPO = 'https://licitaforce.com.br/icons/icone-512.png'
export const descricaoGrupo = (empresa) => preencher(`Canal da {empresa} com a Consultora do LicitaForce.

Pergunte do seu jeito, por exemplo:
• Tem oportunidades para amanhã?
• Quais documentos esse edital pede?
• Inclui essa licitação no meu funil
• Quais certidões estão vencendo?

As respostas aparecem para todos do grupo. Não envie senhas por aqui.
https://licitaforce.com.br`, empresa, 500)

/** Descrição e imagem padrão. Nenhuma falha impede o grupo de funcionar; devolve o que o WhatsApp aceitou. */
export async function aplicarVisualGrupo(cfg, jid, empresa, fetcher = fetch, { descricao = true } = {}) {
  const tentar = (rota, body) => evo(cfg, `group/${rota}/${inst(cfg)}?${doGrupo(jid)}`, { method: 'POST', body, fetcher, timeoutMs: 15000 }).then(() => true, () => false)
  return {
    descricao: descricao ? await tentar('updateGroupDescription', { description: descricaoGrupo(empresa) }) : true,
    imagem: await tentar('updateGroupPicture', { image: IMAGEM_GRUPO }),
  }
}

/** Troca {empresa} e limita o nome do grupo a 100 caracteres (limite do WhatsApp). */
export function preencher(modelo, empresa, max = 4000) {
  const t = String(modelo ?? '').replaceAll('{empresa}', String(empresa ?? '').trim()).replace(/[ \t]+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

/**
 * Cria o grupo de uma empresa: pessoas da empresa + celular do master (promovido a administrador),
 * busca o convite e manda as boas-vindas. Devolve { jid, convite, nome, participantes }.
 */
export async function montarGrupoEmpresa(cfg, linha, { empresa, telefones }, fetcher = fetch) {
  const master = linha?.telefone_master || null
  const fones = [...new Set([...(telefones ?? []), master].filter(Boolean))]
  if (!(telefones ?? []).length) throw new Error('Ninguém da empresa tem celular no perfil')
  const nome = preencher(linha?.nome_grupo || 'LicitaForce · {empresa}', empresa, 100)
  const jid = await criarGrupo(cfg, { nome, participantes: fones, descricao: descricaoGrupo(empresa) }, fetcher)
  await aplicarVisualGrupo(cfg, jid, empresa, fetcher, { descricao: false })
  if (master) await participantes(cfg, jid, 'promote', [master], fetcher).catch(() => undefined)
  const convite = await conviteGrupo(cfg, jid, fetcher)
  if (linha?.boas_vindas) await enviarTexto(cfg, jid, preencher(linha.boas_vindas, empresa), fetcher).catch(() => undefined)
  return { jid, convite, nome, participantes: fones }
}

const pausa = (ms) => new Promise((r) => setTimeout(r, ms))

/** Rodada do agendador: cria grupos (no limite por hora), põe gente nova nos grupos e entrega a fila. */
export async function processarWhatsapp({ token, chamar, env = process.env, fetcher = fetch, limiteMs = 50000, esperar = pausa }) {
  const rpc = (nome, corpo) => chamar(`/rest/v1/rpc/${nome}`, { method: 'POST', body: JSON.stringify({ p_token: token, ...corpo }) })
  const [linha] = (await chamar('/rest/v1/whatsapp_config?select=*&id=eq.true')) ?? []
  let cfg = null
  try { cfg = montarEvolution(linha, env, { exigirAtivo: true }) } catch { cfg = null }
  if (!cfg) { await rpc('lembretes_autorizar', {}); return { grupos: 0, enviadas: 0, falhas: 0, motivo: 'WhatsApp desligado' } }

  const inicio = Date.now()
  // Não reserve grupos ou envios durante a espera pelo QR ou com o túnel fora do ar.
  await rpc('lembretes_autorizar', {})
  const estado = await estadoEvolution(cfg, fetcher).catch(() => null)
  if (!estado?.conectado) return { grupos: 0, enviadas: 0, falhas: 0, motivo: estado ? 'WhatsApp desconectado' : 'Evolution indisponível' }
  const resultado = { grupos: 0, erros_grupo: 0, adicionados: 0, enviadas: 0, falhas: 0 }
  // Uma rodada de trabalho por vez: o banco reserva, aqui se executa devagar (o WhatsApp bloqueia rajadas).
  while (Date.now() - inicio < limiteMs) {
    const lote = await rpc('whatsapp_lote', {})
    if (!lote?.ativo) break
    const { criar = [], sincronizar = [], envios = [] } = lote
    if (!criar.length && !sincronizar.length && !envios.length) break

    for (const g of criar) {
      try {
        const r = await montarGrupoEmpresa(cfg, linha, g, fetcher)
        await rpc('whatsapp_grupo_concluir', { p_org: g.org, p_jid: r.jid, p_convite: r.convite, p_nome: r.nome, p_participantes: r.participantes, p_erro: null })
        resultado.grupos++
      } catch (e) {
        await rpc('whatsapp_grupo_concluir', { p_org: g.org, p_jid: null, p_convite: null, p_nome: null, p_participantes: null, p_erro: String(e?.message || 'Falha ao criar o grupo') })
        resultado.erros_grupo++
      }
      await esperar(8000)
    }
    for (const s of sincronizar) {
      if (!JID_GRUPO.test(String(s.grupo ?? '')) || !s.novos?.length) continue
      try { await participantes(cfg, s.grupo, 'add', s.novos, fetcher); resultado.adicionados += s.novos.length } catch { /* número sem WhatsApp ou privacidade: não insiste */ }
      await rpc('whatsapp_grupo_participantes', { p_org: s.org, p_telefones: s.novos })
      await esperar(3000)
    }
    for (const m of envios) {
      let ok = false, erro = null
      if (!m.grupo) erro = 'Grupo pausado, removido ou ainda não criado'
      else { try { await enviarTexto(cfg, m.grupo, m.texto, fetcher); ok = true } catch (e) { erro = e.message } }
      await rpc('whatsapp_envio_concluir', { p_id: m.id, p_ok: ok, p_erro: erro })
      if (ok) resultado.enviadas++; else resultado.falhas++
      await esperar(ok ? 1500 + Math.floor(Math.random() * 1500) : 200)
    }
  }
  return resultado
}
