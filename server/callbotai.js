// Vendas feitas pelo agente do CallBotAI: o link chega com ?sck=cb-<código>. O código fica guardado junto do
// pedido e, quando o Asaas confirma ou estorna o pagamento, avisamos o CallBotAI só com o código e a situação.
// Nenhum dado do comprador sai daqui. Usa a tabela gateway_eventos (acesso só do servidor e do master).
import { cifrar, decifrar } from './asaas.js'

const TABELA = '/rest/v1/gateway_eventos'
const CONFIG = 'callbotai:config'
const UUID = /^[0-9a-f-]{36}$/i
const CODIGO = /^cb-[a-z0-9]{20,40}$/
const PAGOS = ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED']
const ESTORNOS = ['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED']
const gravar = (sv, linha) => sv(`${TABELA}?on_conflict=id`, { method: 'POST',
  headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ gateway: 'callbotai', ...linha }) })

/** Endereço copiado em CallBotAI → Atendimento WhatsApp → Links → Confirmação automática de pagamento. */
export function enderecoCallbotai(valor) {
  let url = null
  try { url = new URL(String(valor ?? '').trim()) } catch { /* tratado abaixo */ }
  if (!url || url.protocol !== 'https:' || !['callbotai.com.br', 'www.callbotai.com.br'].includes(url.host) || url.username || url.password
      || !/^\/api\/webhooks\/vendas-externas\/[^/]+$/.test(url.pathname) || !url.searchParams.get('token')) {
    throw Object.assign(new Error('Cole o endereço completo criado no CallBotAI, em Links → Confirmação automática de pagamento.'), { status: 400 })
  }
  return url.href
}

const enviar = (url, corpo) => fetch(url, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(corpo), signal: AbortSignal.timeout(6000) })

export async function situacaoCallbotai(sv) {
  const [linha] = await sv(`${TABELA}?select=id&id=eq.${CONFIG}`)
  return { configurado: !!linha }
}

/** Confere com o CallBotAI antes de guardar, para não aceitar um endereço antigo ou errado. */
export async function salvarCallbotai(sv, valor, env) {
  const url = enderecoCallbotai(valor)
  const r = await enviar(url, { teste: true }).catch(() => null)
  if (!r?.ok) throw Object.assign(new Error(r?.status === 401 ? 'O CallBotAI recusou este endereço. Copie de novo e cole aqui.' : 'O CallBotAI não respondeu agora. Tente de novo em instantes.'), { status: 400 })
  await gravar(sv, { id: CONFIG, evento: 'CALLBOTAI_CONFIG', resultado: 'conectado', payload: { url: cifrar(url, env) } })
}

/** Guarda de qual link do CallBotAI veio o pedido. Nunca atrapalha a contratação. */
export async function guardarOrigem(sv, assinatura, codigo) {
  if (!CODIGO.test(String(codigo ?? '')) || !UUID.test(String(assinatura ?? ''))) return
  try { await gravar(sv, { id: `callbotai:${assinatura}`, evento: 'CALLBOTAI_ORIGEM', resultado: 'aguardando pagamento', payload: { codigo } }) }
  catch (e) { console.warn('CallBotAI: origem não guardada:', e.message) }
}

/** Avisa a primeira fatura paga e o estorno dela; renovações não são venda nova. Nunca lança erro. */
export async function avisarCallbotai(sv, evento, pagamento, env) {
  const pago = PAGOS.includes(evento)
  if ((!pago && !ESTORNOS.includes(evento)) || !pagamento?.id) return
  try {
    let ref = String(pagamento.externalReference ?? '')
    if (!UUID.test(ref)) {
      if (ref || !pagamento.subscription) return
      const [a] = await sv(`/rest/v1/assinaturas?select=id&gateway_assinatura_id=eq.${encodeURIComponent(pagamento.subscription)}&limit=1`)
      if (!a) return
      ref = a.id
    }
    const id = `callbotai:${ref}`
    const linhas = await sv(`${TABELA}?select=id,payload&id=in.(${encodeURIComponent(`"${CONFIG}","${id}"`)})`)
    const origem = linhas?.find(l => l.id === id)?.payload, config = linhas?.find(l => l.id === CONFIG)?.payload
    if (!origem?.codigo || !config?.url) return
    if (pago ? !!origem.pagamento : origem.pagamento !== pagamento.id) return
    const corpo = { status: pago ? 'paid' : 'refunded', sck: origem.codigo }
    const url = decifrar(config.url, env)
    let ok = false
    for (let i = 0; i < 2 && !ok; i++) ok = (await enviar(url, corpo).catch(() => null))?.ok === true
    await sv(`${TABELA}?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
      resultado: ok ? (pago ? 'pagamento avisado' : 'estorno avisado') : 'aviso não entregue: confirme a venda no CallBotAI',
      ...(ok && pago ? { payload: { ...origem, pagamento: pagamento.id } } : {}) }) })
  } catch (e) { console.warn('CallBotAI: aviso não enviado:', e.message) }
}
