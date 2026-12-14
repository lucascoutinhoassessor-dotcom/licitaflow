import { test } from 'node:test'
import assert from 'node:assert/strict'
import { efiChargesClient, efiPublicCapabilities, reconcileEfiCard } from './efi-checkout.js'

const cfg = { environment: 'sandbox', clientId: 'fixture-id', clientSecret: 'fixture-secret', notificationUrl: 'https://billing.example.test/api/webhooks/efi/test' }
const order = { orderReference: 'order-1', name: 'Essencial mensal', planId: 9, amountCents: 39700, expireAt: '2030-02-10', emissionClaimed: true }
const auth = { access_token: 'test.access.token', token_type: 'Bearer', expires_in: 600 }
const link = { code: 200, data: { custom_id: 'order-1', status: 'new', payment_method: 'credit_card', subscription_id: 123,
  charge: { id: 456, status: 'link', total: 39700 }, payment_url: 'https://pagamento.gerencianet.com.br/fixture' } }
function fixture({ chargeLink = link, failLink = false } = {}) {
  const calls = []
  const api = efiChargesClient(cfg, async (url, init) => {
    calls.push([url, init])
    if (url.endsWith('/authorize')) return Response.json(auth)
    if (init.method === 'POST') {
      if (failLink) throw new Error('fixture-secret')
      return Response.json(chargeLink)
    }
    return Response.json({ code: 200, data: { charge_id: 456, status: 'paid', total: 39700, custom_id: 'order-1', payment: { method: 'credit_card' }, customer: { cpf: 'fixture-only' } } })
  })
  return { api, calls }
}

test('capabilities default off and require explicit release and readiness; never offers pix', () => {
  assert.deepEqual(efiPublicCapabilities(), { card: false, pixAutomatic: false })
  assert.equal(efiPublicCapabilities({ cardEnabled: true, cardReady: true }).card, false)
  assert.deepEqual(efiPublicCapabilities({ cardEnabled: true, cardReady: true, orgAllowed: true }), { card: true, pixAutomatic: false })
})

test('hosted card uses a fixed sandbox origin, Basic then Bearer, no PAN, and returns scoped identifiers', async () => {
  const { api, calls } = fixture()
  assert.deepEqual(await api.createCardLink(order), { provider: 'efi', environment: 'sandbox', method: 'card', subscriptionId: 123, chargeId: 456, url: link.data.payment_url })
  assert.match(calls[0][0], /^https:\/\/cobrancas-h\.api\.efipay\.com\.br\/v1\/authorize$/)
  assert.equal(calls[0][1].headers.Authorization, 'Basic ' + Buffer.from('fixture-id:fixture-secret').toString('base64'))
  assert.match(calls[1][0], /\/v1\/plan\/9\/subscription\/one-step\/link$/)
  assert.equal(calls[1][1].redirect, 'error')
  assert.equal(calls[1][1].headers.Authorization, 'Bearer test.access.token')
  assert.deepEqual(JSON.parse(calls[1][1].body), {
    items: [{ name: 'Essencial mensal', amount: 1, value: 39700 }],
    metadata: { custom_id: 'order-1', notification_url: cfg.notificationUrl },
    settings: { payment_method: 'credit_card', expire_at: '2030-02-10', request_delivery_address: false },
  })
  assert.deepEqual(await api.getCharge(456), { chargeId: 456, amountCents: 39700, status: 'paid', customId: 'order-1', method: 'credit_card' })
  assert.equal(calls.length, 3)
})

test('refuses emission without acquisition of the order claim or authoritative price', async () => {
  const { api, calls } = fixture()
  for (const fields of [{ emissionClaimed: false }, { amountCents: 3.97 }, { planId: '9' }, { expireAt: '2030-02-31' }]) {
    await assert.rejects(api.createCardLink({ ...order, ...fields }), { code: 'EFI_ORDER_INVALID' })
  }
  assert.equal(calls.length, 0)
})

test('refuses wrong reference, amount, method or forged destination as uncertain writes', async () => {
  for (const fields of [{ custom_id: 'order-2' }, { payment_method: 'all' }, { charge: { ...link.data.charge, total: 39701 } },
    { payment_url: 'https://pagamento.gerencianet.com.br.attacker.invalid/fixture' },
    { payment_url: 'https://attacker@pagamento.gerencianet.com.br/fixture' }]) {
    const { api, calls } = fixture({ chargeLink: { code: 200, data: { ...link.data, ...fields } } })
    await assert.rejects(api.createCardLink(order), { code: 'EFI_LINK_UNCONFIRMED', uncertain: true })
    assert.equal(calls.length, 2)
  }
})

test('a timed-out mutation is not retried, with no private upstream message in error', async () => {
  const { api, calls } = fixture({ failLink: true })
  await assert.rejects(api.createCardLink(order), { code: 'EFI_UNAVAILABLE', uncertain: true, message: 'EFI_UNAVAILABLE' })
  assert.equal(calls.length, 2)
})

const snapshots = {
  attempt: { provider: 'efi', environment: 'production', method: 'card', orderReference: 'order-1', amountCents: 39700, planId: 9, subscriptionId: 123, chargeId: 456 },
  charge: { chargeId: 456, amountCents: 39700, status: 'paid', customId: 'order-1', method: 'credit_card' },
  subscription: { subscriptionId: 123, planId: 9, status: 'active', customId: 'order-1', method: 'credit_card', chargeIds: [456] },
}

test('authorizing recurring card, payment approved and final paid are distinct; sandbox never grants access', () => {
  assert.deepEqual(reconcileEfiCard({ ...snapshots, charge: { ...snapshots.charge, status: 'approved' } }),
    { action: 'persist', payment: 'pending', recurrence: 'authorized', eligible: false })
  assert.deepEqual(reconcileEfiCard(snapshots),
    { action: 'persist', payment: 'paid', recurrence: 'authorized', eligible: true })
  assert.equal(reconcileEfiCard({ ...snapshots, subscription: { ...snapshots.subscription, status: 'canceled' } }).eligible, false)
  assert.equal(reconcileEfiCard({ ...snapshots, attempt: { ...snapshots.attempt, environment: 'sandbox' } }).eligible, false)
})

test('fails closed on crossed provider/order/subscription/amount, settled or a conflicting stale snapshot', () => {
  assert.equal(reconcileEfiCard({ ...snapshots, charge: { ...snapshots.charge, amountCents: 39701 } }).action, 'review')
  assert.equal(reconcileEfiCard({ ...snapshots, subscription: { ...snapshots.subscription, chargeIds: [999] } }).action, 'review')
  assert.equal(reconcileEfiCard({ ...snapshots, attempt: { ...snapshots.attempt, provider: 'asaas' } }).action, 'review')
  assert.equal(reconcileEfiCard({ ...snapshots, charge: { ...snapshots.charge, status: 'settled' } }).action, 'review')
  assert.equal(reconcileEfiCard({ ...snapshots, attempt: { ...snapshots.attempt, payment: 'refunded' } }).action, 'review')
  assert.deepEqual(reconcileEfiCard({ ...snapshots, charge: { ...snapshots.charge, status: 'refunded' } }),
    { action: 'persist', payment: 'refunded', recurrence: 'authorized', eligible: false })
})
