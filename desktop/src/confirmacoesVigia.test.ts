import assert from 'node:assert/strict'
import { test } from 'vitest'
import filaModule from './confirmacoesVigia.cjs'

function fixture() {
  let relogio = 1_000_000, continuo = 0
  const fila = filaModule.criarConfirmacoesVigia({ agora: () => relogio, monotono: () => continuo })
  const adiantar = (ms) => { relogio += ms; continuo += ms }
  const recuarRelogio = (ms) => { relogio -= ms }
  const enviar = (gravar) => fila.enviar({ vigente: () => true, permitido: () => true, gravar })
  return { fila, enviar, adiantar, recuarRelogio }
}

test('timeout mantém uma tentativa deduplicada e o retry preserva a hora real do portal', async () => {
  const { fila, enviar, adiantar } = fixture()
  fila.marcar('s1', 999_999)
  fila.marcar('s1', 999_999)
  let tentativas = 0
  await assert.rejects(enviar(async (id, iso) => {
    tentativas++
    assert.equal(id, 's1')
    assert.equal(iso, new Date(999_999).toISOString())
    throw new Error('timeout')
  }), /timeout/)
  adiantar(60_000)
  assert.equal(await enviar(async (id, iso) => {
    tentativas++
    assert.equal(id, 's1')
    assert.equal(iso, new Date(999_999).toISOString())
    return true
  }), 1)
  assert.equal(await enviar(async () => { throw new Error('duplicou após confirmar') }), 0)
  assert.equal(tentativas, 2)
})

test('zero linhas não é confirmação e não fica regravando a sala que assumiu', async () => {
  const { fila, enviar } = fixture()
  fila.marcar('s1', 1_000_000)
  assert.equal(await enviar(async () => false), 0)
  assert.equal(await enviar(async () => { throw new Error('repetiu write sem linha') }), 0)
})

test('falha sem recuperação dentro de três minutos não renova uma leitura vencida', async () => {
  const { fila, enviar, adiantar } = fixture()
  fila.marcar('s1', 1_000_000)
  await assert.rejects(enviar(async () => { throw new Error('timeout') }))
  adiantar(180_000)
  assert.equal(await enviar(async () => { throw new Error('tentou gravar leitura expirada') }), 0)
})

test('relógio local atrasado não prolonga a validade monotônica', async () => {
  const { fila, enviar, adiantar, recuarRelogio } = fixture()
  fila.marcar('s1', 1_000_000)
  adiantar(190_000)
  recuarRelogio(180_000)
  assert.equal(await enviar(async () => { throw new Error('aceitou idade rejuvenescia') }), 0)
})

test('sinal em andamento não dispara outro e não apaga a leitura que chegou depois', async () => {
  const { fila, enviar, adiantar } = fixture()
  fila.marcar('s1', 1_000_000)
  let liberar
  const pendente = enviar(() => new Promise((resolve) => { liberar = resolve }))
  adiantar(1_000)
  fila.marcar('s1', 1_001_000)
  assert.equal(await enviar(async () => { throw new Error('gravou em paralelo') }), 0)
  liberar(true)
  assert.equal(await pendente, 1)
  assert.equal(await enviar(async (_id, iso) => {
    assert.equal(iso, new Date(1_001_000).toISOString())
    return true
  }), 1)
})

test('troca de conta impede continuar a rodada e descarta a fila anterior', async () => {
  const { fila, enviar } = fixture()
  fila.marcar('s1', 1_000_000)
  fila.marcar('s2', 1_000_000)
  let chamadas = 0
  assert.equal(await enviar(async () => {
    chamadas++
    fila.limpar()
    return true
  }), 0)
  assert.equal(chamadas, 1)
  assert.equal(await enviar(async () => { throw new Error('usou a fila da conta anterior') }), 0)
})
