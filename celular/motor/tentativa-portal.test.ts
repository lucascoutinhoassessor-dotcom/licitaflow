import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { test } from 'vitest'
import { codigoComPrazo, criarRetomadaPortal } from './tentativa-portal.js'
import { devidosDe, INTERVALO_CHAT } from './logica.js'

const executar = (codigo, fetch, prazo = 10) => runInNewContext(codigoComPrazo(codigo, prazo), {
  fetch, AbortController, setTimeout, clearTimeout,
})

test('requisição pendurada é abortada, sem disparar os URLs restantes, e o ciclo seguinte funciona', async () => {
  let abortou = false, chamadas = 0
  const pendurado = (_url, { signal }) => new Promise((_resolve, reject) => {
    chamadas++
    signal.addEventListener('abort', () => { abortou = true; reject(new Error('aborted')) }, { once: true })
  })
  const codigo = "(async()=>{for(const url of ['a','b','c']) {try{await fetch(url)}catch{}}return []})()"
  const r = await executar(codigo, pendurado)
  assert.equal(r[0].status, 0)
  assert.equal(abortou, true)
  assert.equal(chamadas, 1)
  const proximo = await executar("fetch('a').then(() => [{ok:true}])", async () => ({}))
  assert.equal(proximo[0].ok, true)
})

test('resposta válida não altera o fetch global e não vira timeout', async () => {
  const fetchOriginal = async (_url, { signal }) => ({ abortado: signal.aborted })
  const ctx = { fetch: fetchOriginal, AbortController, setTimeout, clearTimeout }
  const r = await runInNewContext(codigoComPrazo("fetch('a')", 30), ctx)
  assert.equal(r.abortado, false)
  assert.equal(ctx.fetch, fetchOriginal)
})

test('recuperação de conexão expira após uso e não passa para outra conta', () => {
  const retomada = criarRetomadaPortal()
  retomada.marcar('conta1')
  retomada.marcar('conta1')
  assert.equal(retomada.consumir('conta1'), true)
  assert.equal(retomada.consumir('conta1'), false)
  retomada.marcar('conta1')
  assert.equal(retomada.consumir('conta2'), false)
  assert.equal(retomada.consumir('conta1'), false)
})

test('primeira rodada após voltar mantém intervalo de 3 minutos e máximo usual', () => {
  const agora = new Date(1_000_000)
  const alvos = ['a','b','c','d','recente'].map(chave => ({ chave }))
  const estado = Object.fromEntries(alvos.map(({ chave }) => [chave, {
    falhas: 5, lidoEm: agora.getTime() - INTERVALO_CHAT - (chave === 'recente' ? -1 : 0),
  }]))
  assert.deepEqual(devidosDe(alvos, estado, agora, 3), [])
  assert.deepEqual(devidosDe(alvos, estado, agora, 3, true).map(a => a.chave), ['a','b','c'])
  assert.equal(estado.a.falhas, 5)
})
