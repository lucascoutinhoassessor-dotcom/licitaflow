// Checkout transparente. Dados completos do cartão existem só durante a requisição.
import { isIP } from 'node:net'
import { asaas } from './asaas.js'

export const PAGOS = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']
export const ABERTOS = ['PENDING', 'OVERDUE']
const digitos = v => String(v ?? '').replace(/\D/g, '')
const invalido = msg => Object.assign(new Error(msg), { status: 400 })

export async function listarFaturasAssinatura(cfg, id, pedido = null) {
  const listar = resposta => {
    if (!Array.isArray(resposta?.data)) throw Object.assign(new Error('O Asaas não confirmou a lista de faturas.'), { status: 502 })
    return resposta.data.filter(p => p?.id && p.subscription === id)
  }
  const principal = await asaas(cfg, `/subscriptions/${encodeURIComponent(id)}/payments?limit=100`)
  const faturas = listar(principal)
  if (faturas.some(p => ABERTOS.includes(p.status) || PAGOS.includes(p.status))) return { ...principal, data: faturas }

  // A listagem geral também permite consultar somente a assinatura, sem criar outra cobrança.
  const query = new URLSearchParams({ subscription: id, limit: '100' })
  const alternativa = await asaas(cfg, `/payments?${query}`)
  const resultados = [...faturas, ...listar(alternativa)]
  let parcial = principal.hasMore === true || alternativa.hasMore === true
  // Consulta independente da indexação por assinatura, só se ainda não veio uma fatura utilizável.
  if (pedido?.id && pedido?.gateway_cliente_id && !resultados.some(p => ABERTOS.includes(p.status) || PAGOS.includes(p.status))) {
    const busca = new URLSearchParams({ externalReference: pedido.id, customer: pedido.gateway_cliente_id, limit: '100' })
    const porPedido = await asaas(cfg, `/payments?${busca}`)
    parcial ||= porPedido.hasMore === true
    resultados.push(...listar(porPedido).filter(p => p.externalReference === pedido.id && p.customer === pedido.gateway_cliente_id))
  }
  const porId = new Map(resultados.map(p => [p.id, p]))
  return { data: [...porId.values()], hasMore: parcial }
}

export function faturaParaSincronizar(pedido, fatura) {
  if (!fatura?.id || !pedido?.gateway_assinatura_id || fatura.subscription !== pedido.gateway_assinatura_id
      || (fatura.customer && pedido.gateway_cliente_id && fatura.customer !== pedido.gateway_cliente_id)
      || (fatura.externalReference && fatura.externalReference !== pedido.id)) {
    throw Object.assign(new Error('A cobrança retornada não corresponde a este pedido.'), { status: 409 })
  }
  return { ...fatura, externalReference: pedido.id }
}

function linkFaturaAsaas(valor) {
  try {
    const url = new URL(valor)
    return url.protocol === 'https:' && ['www.asaas.com', 'asaas.com', 'sandbox.asaas.com'].includes(url.host) && !url.username && !url.password
      ? url.href : null
  } catch { return null }
}

export function dadosPagadorAsaas(dados) {
  const name = String(dados.nome ?? '').trim(), email = String(dados.email ?? '').trim()
  const cpfCnpj = digitos(dados.documento), mobilePhone = digitos(dados.telefone)
  if (name.length < 2 || name.length > 150 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      || ![11, 14].includes(cpfCnpj.length) || ![10, 11].includes(mobilePhone.length)) {
    throw invalido('Confira o nome, e-mail, CPF ou CNPJ e WhatsApp de quem paga.')
  }
  return { name, email, cpfCnpj, mobilePhone }
}

export function dadosCartao(body, req) {
  const c = body.cartao ?? {}, t = body.titular ?? {}
  const numero = digitos(c.numero), mes = Number(c.mes), ano = Number(c.ano), cvv = String(c.cvv ?? '')
  const hoje = new Date()
  if (!String(c.nome ?? '').trim() || numero.length < 13 || numero.length > 19 || !/^\d{3,4}$/.test(cvv)
      || !Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(ano) || ano < hoje.getFullYear()
      || ano > hoje.getFullYear() + 30 || (ano === hoje.getFullYear() && mes < hoje.getMonth() + 1)) {
    throw invalido('Confira o nome, número, validade e código de segurança do cartão.')
  }
  // Vercel sobrescreve este cabeçalho com o IP original; fora dela, usa o socket.
  const ip = String((process.env.VERCEL ? req.headers['x-forwarded-for'] : req.socket?.remoteAddress) ?? '').split(',')[0].trim().replace(/^::ffff:/, '')
  if (!isIP(ip)) throw invalido('Não foi possível identificar o dispositivo do pagador.')
  const doc = digitos(t.documento), cep = digitos(t.cep), telefone = digitos(t.telefone)
  if (!String(t.nome ?? '').trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(t.email ?? ''))
      || ![11, 14].includes(doc.length) || cep.length !== 8 || !String(t.numero ?? '').trim()
      || telefone.length < 10 || telefone.length > 13) throw invalido('Confira os dados e o endereço do titular do cartão.')
  return {
    creditCard: { holderName: String(c.nome).trim().slice(0,100), number: numero, expiryMonth: String(mes).padStart(2,'0'), expiryYear: String(ano), ccv: cvv },
    creditCardHolderInfo: { name: String(t.nome).trim().slice(0,100), email: String(t.email).trim().slice(0,254), cpfCnpj: doc,
      postalCode: cep, addressNumber: String(t.numero).trim().slice(0,30), phone: telefone },
    remoteIp: ip,
  }
}

/** Só devolve campos necessários ao checkout, nunca tokens ou dados de cartão. */
export async function apresentarPagamento(cfg, p, carregarCodigos = true, modo = null) {
  const r = { id: p.id, status: p.status, pago: PAGOS.includes(p.status), valor_centavos: Math.round(p.value * 100),
    vencimento: p.dueDate, forma: p.billingType, pix: null, boleto: null, aviso: null,
    link_fatura: ABERTOS.includes(p.status) ? linkFaturaAsaas(p.invoiceUrl) : null }
  if (!carregarCodigos || !ABERTOS.includes(p.status)) return r
  if ((!modo || modo === 'pix') && ['PIX','UNDEFINED','BOLETO'].includes(p.billingType)) {
    try {
      const pix = await asaas(cfg, `/payments/${encodeURIComponent(p.id)}/pixQrCode`)
      if (!pix?.encodedImage || !pix?.payload) throw new Error('QR incompleto')
      r.pix = { imagem: pix.encodedImage, codigo: pix.payload, expira_em: pix.expirationDate }
    } catch (e) {
      if (modo === 'pix' || p.billingType === 'PIX') r.aviso = 'O Pix ainda não está disponível. Atualize o checkout para tentar novamente.'
    }
  }
  if (!modo && ['BOLETO','UNDEFINED'].includes(p.billingType)) {
    try {
      const boleto = await asaas(cfg, `/payments/${encodeURIComponent(p.id)}/identificationField`)
      r.boleto = { linha: boleto.identificationField, url: p.bankSlipUrl?.startsWith('https://') ? p.bankSlipUrl : null }
    } catch {
      if (p.billingType === 'BOLETO') r.aviso = 'O boleto ainda está sendo emitido. Atualize o checkout em instantes.'
    }
  }
  return r
}
