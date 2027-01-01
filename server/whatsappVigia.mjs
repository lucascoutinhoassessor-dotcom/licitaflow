// Vigia da conexão do WhatsApp. A Evolution pode dizer "conectado" com a sessão travada: nada chega nem sai.
// Aqui a conexão é provada com uma consulta real, e o silêncio longo também conta. Travou: reconecta sozinho.
import { evo, montarEvolution } from './evolution.js'

const MIN = 60_000
const pausa = (ms) => new Promise((r) => setTimeout(r, ms))
const inst = (cfg) => encodeURIComponent(cfg.instancia)
const hospedada = (cfg) => !new URL(cfg.url).hostname.endsWith('.trycloudflare.com')

/** Silêncio aceito antes de refazer a conexão: 2 horas de dia, 6 horas à noite (Brasília). */
export function silencioMaximo(agora) {
  const hora = Number(new Date(agora).toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }))
  return (hora >= 8 && hora < 22 ? 120 : 360) * MIN
}

/** Estado ao vivo (não o gravado no banco) e uma consulta que só responde com o WhatsApp de verdade conectado. */
async function provar(cfg, grupos, fetcher) {
  const r = await evo(cfg, `instance/connectionState/${inst(cfg)}`, { fetcher, timeoutMs: 20000 })
  const estado = r?.instance?.state ?? r?.state ?? null
  if (estado !== 'open') return { vivo: false, estado }
  for (const jid of grupos) {
    const g = await evo(cfg, `group/findGroupInfos/${inst(cfg)}?groupJid=${encodeURIComponent(jid)}`, { fetcher, timeoutMs: 15000 }).catch((e) => {
      // O WhatsApp recusou o grupo (removido, sem acesso): também é resposta dele, a conexão está viva.
      if (/forbidden|not-authorized|item-not-found/i.test(e.message)) return { id: jid }
      return null
    })
    if (g?.id === jid) return { vivo: true, estado }
  }
  return { vivo: !grupos.length, estado }
}

async function reconectar(cfg, estado, fetcher) {
  if (estado === 'open' || estado === 'connecting') {
    const r = await evo(cfg, `instance/restart/${inst(cfg)}`, { method: 'POST', fetcher })
    if (!r?.error) return null
  }
  return evo(cfg, `instance/connect/${inst(cfg)}`, { fetcher })
}
const pedeQr = (r) => String(r?.base64 ?? r?.qrcode?.base64 ?? '').length > 100

/** { situacao: ok | reconectado | precisa_qr | travado | fora_do_ar } */
export async function conferirConexao(cfg, grupos, { fetcher = fetch, esperar = pausa, forcar = false } = {}) {
  let p
  try { p = await provar(cfg, grupos, fetcher) } catch { return { situacao: 'fora_do_ar' } }
  if (p.vivo && !forcar) return { situacao: 'ok' }
  let r
  try { r = await reconectar(cfg, p.estado, fetcher) } catch { r = null }
  for (let i = 0; i < 6; i++) {
    await esperar(5000)
    const q = await provar(cfg, grupos, fetcher).catch(() => null)
    if (q?.vivo) return { situacao: 'reconectado' }
  }
  return { situacao: pedeQr(r) ? 'precisa_qr' : 'travado' }
}

const TEXTOS = {
  precisa_qr: ['WhatsApp desconectado', 'O número saiu do servidor e não voltou sozinho. Abra Master → WhatsApp e grupos, clique em Gerar QR Code e leia com o celular do número.'],
  travado: ['WhatsApp travado', 'A conexão travou e a reconexão automática não resolveu. Reinicie o serviço no Render: Manual Deploy → Restart service. O sistema continua tentando.'],
  fora_do_ar: ['Servidor do WhatsApp fora do ar', 'O servidor no Render não está respondendo. Confira o serviço licitaforce-whatsapp. O sistema continua tentando.'],
}

export const gruposParaProva = async (chamar) =>
  ((await chamar('/rest/v1/whatsapp_grupos?select=grupo_jid&status=eq.criado&grupo_jid=not.is.null&limit=3')) ?? []).map((g) => g.grupo_jid).filter(Boolean)

/** Rodada do agendador. verificado_em guarda o último sinal de vida: mensagem recebida ou reconexão provada. */
export async function vigiarWhatsapp({ token, chamar, env = process.env, fetcher = fetch, agora = Date.now, esperar = pausa, registrar = console.info, garantirEntrega }) {
  const rpc = (nome, corpo) => chamar(`/rest/v1/rpc/${nome}`, { method: 'POST', body: JSON.stringify(corpo) })
  await rpc('lembretes_autorizar', { p_token: token })
  const [linha] = (await chamar('/rest/v1/whatsapp_config?select=*&id=eq.true')) ?? []
  const cfg = montarEvolution(linha, env, { exigirAtivo: true })
  if (!cfg || !hospedada(cfg)) return { situacao: 'desligado' }
  const inicio = agora(), sinal = Date.parse(linha.verificado_em ?? '') || 0
  const silencio = inicio - sinal > silencioMaximo(inicio)
  const gravar = () => sinalDeVida(chamar, agora())
  // Reserva a vez antes de reconectar por silêncio: duas rodadas próximas não derrubam a conexão uma da outra.
  if (silencio) await gravar()
  const r = await conferirConexao(cfg, await gruposParaProva(chamar), { fetcher, esperar, forcar: silencio })
  registrar('WhatsApp vigia:', r.situacao, silencio ? 'silencio' : '')
  if (r.situacao === 'reconectado') await gravar()
  // Conexão viva não basta: sem o aviso de mensagens (ou com grupos ignorados), o assistente fica mudo sem erro nenhum.
  if (garantirEntrega && ['ok', 'reconectado'].includes(r.situacao)) {
    const entrega = await garantirEntrega(cfg).catch((e) => { registrar('WhatsApp vigia:', 'entrega_falhou', e?.status ?? e?.name); return 'falha' })
    if (entrega === 'outra') registrar('WhatsApp vigia:', 'entrega_outro_sistema')
  }
  const aviso = TEXTOS[r.situacao]
  // Uma falha isolada pode ser só o servidor reiniciando; avisa quando não há sinal há mais de 30 minutos.
  if (aviso && inicio - sinal > 30 * MIN)
    await rpc('vigia_cargas_avisar', { p_token: token, p_chave: `vigia:whatsapp:${r.situacao}:${Math.floor(inicio / (360 * MIN))}`, p_titulo: aviso[0], p_texto: aviso[1] })
  return { ...r, silencio }
}

export const sinalDeVida = (chamar, em) => chamar('/rest/v1/whatsapp_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' },
  body: JSON.stringify({ verificado_em: new Date(em).toISOString() }) })
