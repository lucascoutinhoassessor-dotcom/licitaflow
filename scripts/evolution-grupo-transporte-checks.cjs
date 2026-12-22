const assert = require('node:assert/strict')
const {test} = require('node:test')
const {criarTransporte} = require('./evolution-grupo-transporte.cjs')

test('recupera somente texto enviado do grupo e registra recibo do destinatário autorizado', () => {
  const grupo = '12036300001234@g.us', instancia = 'licitaforce', autor = '5521999000101@s.whatsapp.net'
  const chave = {remoteJid: grupo, id: 'evento-1', fromMe: true}
  const texto = {conversation: 'Teste isolado'}
  const logs = []
  let agora = 1000
  const t = criarTransporte({grupo, instancia, destinatarios: [autor, '12345678901234@lid']}, () => agora, (...v) => logs.push(v))
  t.guardar(instancia, {key: {...chave, id: 'entrada', fromMe: false}, message: texto})
  t.guardar(instancia, {key: chave, message: texto})
  assert.equal(t.recuperar(instancia, {...chave, id: 'entrada'}), undefined)
  assert.equal(t.recuperar('outro', chave), undefined)
  assert.equal(t.recuperar(instancia, {...chave, remoteJid: '12036300001235@g.us'}), undefined)
  assert.deepEqual(t.recuperar(instancia, chave), texto)
  t.recibo(instancia, chave, {userJid: '5521999000102@s.whatsapp.net', receiptTimestamp: 10})
  t.recibo(instancia, chave, {userJid: autor})
  assert.equal(logs.length, 0)
  t.recibo(instancia, chave, {userJid: autor, receiptTimestamp: 10})
  t.recibo(instancia, chave, {userJid: autor, receiptTimestamp: 10})
  assert.equal(logs.length, 1)
  assert.equal(logs[0][1], 'entregue')
  assert.match(logs[0][2], /^[a-f0-9]{16}$/)
  agora += 10 * 60 * 1000
  assert.equal(t.recuperar(instancia, chave), undefined)
})
