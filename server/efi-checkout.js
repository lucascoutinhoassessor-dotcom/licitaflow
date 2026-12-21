// Isolated Efí Cobranças adapter. Deliberately not wired to checkout or to webhooks.
// Callers must persist the order and exclusively claim emission before invoking createCardLink.
const base = Object.freeze({
  production: 'https://cobrancas.api.efipay.com.br',
  sandbox: 'https://cobrancas-h.api.efipay.com.br',
})
const hosted = new Set(['pagamento.gerencianet.com.br'])
const id = value => Number.isSafeInteger(value) && value > 0
const ref = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
const fixedError = (code, status, uncertain = false) => Object.assign(new Error(code), { code, status, uncertain })
const httpsUrl = value => {
  if (typeof value !== 'string') return null
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password ? u : null
  } catch { return null }
}

export function efiPublicCapabilities({ cardEnabled = false, cardReady = false, orgAllowed = false } = {}) {
  return { card: cardEnabled === true && cardReady === true && orgAllowed === true, pixAutomatic: false }
}

export function efiChargesClient({ environment, clientId, clientSecret, notificationUrl }, fetcher = fetch) {
  const origin = Object.hasOwn(base, environment) && base[environment]
  const callback = httpsUrl(notificationUrl)
  if (!origin || !callback || callback.hash || callback.search ||
      ![clientId, clientSecret].every(value => typeof value === 'string' && value.length > 0 && !/[\r\n]/.test(value)) || clientId.includes(':')) {
    throw fixedError('EFI_CONFIGURATION', 503)
  }
  async function request(path, { method = 'GET', authorization, body, emitting = false, oauth = false } = {}) {
    let res, payload
    try {
      res = await fetcher(origin + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(12_000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authorization },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      payload = await res.json()
    } catch {
      throw fixedError('EFI_UNAVAILABLE', 502, emitting)
    }
    if (!res.ok || !payload || (!oauth && (payload.code !== 200 || !payload.data))) {
      throw fixedError('EFI_REJECTED', 502, emitting)
    }
    return oauth ? payload : payload.data
  }
  let cached, inflight
  function getToken() {
    if (cached?.expires > Date.now()) return Promise.resolve(cached.authorization)
    if (!inflight) inflight = request('/v1/authorize', {
      method: 'POST', authorization: 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'),
      body: { grant_type: 'client_credentials' }, oauth: true,
    }).then(data => {
      if (data.token_type !== 'Bearer' || typeof data.access_token !== 'string' || !/^[a-zA-Z0-9._~+/=-]{1,4096}$/.test(data.access_token)) {
        throw fixedError('EFI_CONFIGURATION', 503)
      }
      const authorization = 'Bearer ' + data.access_token
      const ttl = Number(data.expires_in)
      if (Number.isFinite(ttl) && ttl > 30) cached = { authorization, expires: Date.now() + Math.min(ttl - 30, 3600) * 1000 }
      return authorization
    }).finally(() => { inflight = undefined })
    return inflight
  }
  return {
    async createCardLink({ orderReference, planId, name, amountCents, expireAt, emissionClaimed }) {
      if (emissionClaimed !== true || !ref(orderReference) || !id(planId) || !id(amountCents) ||
          typeof name !== 'string' || name.trim().length === 0 || name.length > 100 ||
          typeof expireAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expireAt) ||
          !Number.isFinite(Date.parse(expireAt)) || new Date(expireAt).toISOString().slice(0, 10) !== expireAt) {
        throw fixedError('EFI_ORDER_INVALID', 400)
      }
      const data = await request(`/v1/plan/${planId}/subscription/one-step/link`, {
        method: 'POST', authorization: await getToken(), emitting: true,
        body: {
          items: [{ name: name.trim(), value: amountCents, amount: 1 }],
          metadata: { custom_id: orderReference, notification_url: callback.href },
          settings: { payment_method: 'credit_card', expire_at: expireAt, request_delivery_address: false },
        },
      })
      const url = httpsUrl(data.payment_url)
      if (data.custom_id !== orderReference || data.status !== 'new' || data.payment_method !== 'credit_card' ||
          !id(data.subscription_id) || !id(data.charge?.id) || data.charge.status !== 'link' ||
          data.charge.total !== amountCents || !url || !hosted.has(url.hostname) || url.pathname === '/') {
        throw fixedError('EFI_LINK_UNCONFIRMED', 502, true)
      }
      return { provider: 'efi', environment, method: 'card', subscriptionId: data.subscription_id, chargeId: data.charge.id, url: url.href }
    },
    async getSubscription(subscriptionId) {
      if (!id(subscriptionId)) throw fixedError('EFI_ORDER_INVALID', 400)
      const d = await request(`/v1/subscription/${subscriptionId}`, { authorization: await getToken() })
      if (d.subscription_id !== subscriptionId || !id(d.plan?.plan_id) || typeof d.status !== 'string' ||
          !Array.isArray(d.charges) || !d.charges.every(c => id(c?.charge_id))) {
        throw fixedError('EFI_SUBSCRIPTION_UNCONFIRMED', 502)
      }
      return { subscriptionId, planId: d.plan.plan_id, status: d.status, customId: d.custom_id,
        method: d.payment_method, chargeIds: d.charges.map(c => c.charge_id) }
    },
    async getCharge(chargeId) {
      if (!id(chargeId)) throw fixedError('EFI_ORDER_INVALID', 400)
      const d = await request(`/v1/charge/${chargeId}`, { authorization: await getToken() })
      if (d.charge_id !== chargeId || !id(d.total) || typeof d.status !== 'string') throw fixedError('EFI_CHARGE_UNCONFIRMED', 502)
      return { chargeId, amountCents: d.total, status: d.status, customId: d.custom_id, method: d.payment?.method ?? null }
    },
  }
}

// Both snapshots must come from authenticated, current Efí GETs using the
// attempt's pinned credential/environment. Never pass a callback body here.
// Apply a changed result with compare-and-swap on the attempt version + outbox
// in one transaction. A stale version must be re-fetched before re-evaluation.
export function reconcileEfiCard({ attempt, charge, subscription }) {
  const reject = () => ({ action: 'review', reason: 'EFI_BINDING_UNCONFIRMED' })
  if (attempt?.provider !== 'efi' || attempt?.method !== 'card' ||
      !Object.hasOwn(base, attempt?.environment) || !ref(attempt?.orderReference) ||
      !id(attempt?.amountCents) || !id(attempt?.planId) || !id(attempt?.subscriptionId) || !id(attempt?.chargeId) ||
      charge?.chargeId !== attempt.chargeId || charge?.amountCents !== attempt.amountCents ||
      charge?.customId !== attempt.orderReference || subscription?.subscriptionId !== attempt.subscriptionId ||
      subscription?.planId !== attempt.planId || subscription?.customId !== attempt.orderReference ||
      !Array.isArray(subscription?.chargeIds) || !subscription.chargeIds.includes(attempt.chargeId)) return reject()

  const started = subscription.method === 'credit_card' && subscription.status === 'active'
  const status = charge.status
  if (['paid', 'refunded', 'contested', 'settled'].includes(status) && charge.method !== 'credit_card') return reject()
  const authorized = ['new', 'active', 'canceled', 'inactive', 'expired'].includes(subscription.status)
  if (!authorized) return { action: 'review', reason: 'EFI_SUBSCRIPTION_STATE_UNKNOWN' }

  let payment
  if (status === 'paid') payment = 'paid'
  else if (status === 'refunded') payment = 'refunded'
  else if (status === 'contested') payment = 'contested'
  else if (['new', 'link', 'waiting', 'identified', 'approved'].includes(status)) payment = 'pending'
  else if (['unpaid', 'canceled', 'expired'].includes(status)) payment = 'not_paid'
  else if (status === 'settled') return { action: 'review', reason: 'EFI_MANUAL_SETTLEMENT' }
  else return { action: 'review', reason: 'EFI_CHARGE_STATE_UNKNOWN' }

  if (['refunded', 'contested', 'paid'].includes(attempt.payment) && ['pending', 'not_paid'].includes(payment) ||
      attempt.payment === 'refunded' && payment !== 'refunded') return { action: 'review', reason: 'EFI_CHARGE_STATE_CONFLICT' }
  const recurrence = started ? 'authorized' : subscription.status === 'new' ? 'pending' : 'not_active'
  const eligible = payment === 'paid' && recurrence === 'authorized' && attempt.environment === 'production'
  return { action: 'persist', payment, recurrence, eligible }
}
