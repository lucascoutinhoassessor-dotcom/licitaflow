import assert from 'node:assert/strict'
import { test } from 'vitest'
import { confirmarSinalDeLeitura, criarPublicacaoDeLeitura } from './ciclo-vigia.js'

const contexto = { org: 'org', usuario: 'u', nome: 'd', vigente: () => true }
const lidaEm = '2026-12-14T19:15:00.000Z'

test('sala do PC permanece intacta: confirmação somente na linha do aparelho', async () => {
  let aparelho = 0
  await confirmarSinalDeLeitura({
    obterSessao: async () => ({ id: 'sessao', situacao: 'acompanhando' }),
    registrarSinal: async () => { throw new Error('tentou tomar a sala do PC') },
    registrarAparelho: async () => { aparelho++; return true },
    vigente: contexto.vigente,
  })
  assert.equal(aparelho, 1)
})

test('sala pausada não confirma leitura no Android', async () => {
  await assert.rejects(confirmarSinalDeLeitura({
    obterSessao: async () => ({ id: 'sessao', situacao: 'pausada' }),
    registrarSinal: async () => assert.fail('tocou sessão pausada'),
    registrarAparelho: async () => assert.fail('confirmou sessão pausada'),
    vigente: contexto.vigente,
  }), /não foi possível confirmar/i)
})

test('pulsação concorrente não apaga a leitura confirmada', async () => {
  let liberar
  const pendente = new Promise((resolve) => { liberar = resolve })
  const escritas = []
  const publicar = criarPublicacaoDeLeitura(async (estado) => {
    escritas.push(estado)
    if (estado.leituraConfirmada) await pendente
    return { id: 'android' }
  })
  const prova = publicar({ ...contexto, aparelho: 'android', lidaEm })
  const pulso = publicar(contexto)
  await Promise.resolve()
  assert.equal(escritas.length, 1)
  liberar()
  await Promise.all([prova, pulso])
  assert.deepEqual(escritas.map((e) => [e.lidaEm, e.leituraConfirmada]), [[lidaEm, true], [lidaEm, false]])
})

test('falha ou resposta vazia não vira prova na pulsação seguinte', async () => {
  let dados
  const publicar = criarPublicacaoDeLeitura(async ({ lidaEm: lida, leituraConfirmada }) => {
    if (leituraConfirmada) return null
    dados = lida
    return { id: 'android' }
  })
  assert.equal(await publicar({ ...contexto, aparelho: 'android', lidaEm }), null)
  await publicar(contexto)
  assert.equal(dados, null)
})

test('resposta de outro aparelho ou conta trocada não confirma', async () => {
  let atual = true
  const publicar = criarPublicacaoDeLeitura(async () => ({ id: 'diferente' }))
  assert.equal(await publicar({ ...contexto, aparelho: 'android', lidaEm }), null)
  const mudanca = criarPublicacaoDeLeitura(async () => { atual = false; return { id: 'android' } })
  assert.equal(await mudanca({ ...contexto, aparelho: 'android', lidaEm, vigente: () => atual }), null)
})

test('prova não passa para outra conta, empresa ou dispositivo', async () => {
  const datas = []
  const publicar = criarPublicacaoDeLeitura(async (estado) => { datas.push(estado.lidaEm); return { id: 'android' } })
  await publicar({ ...contexto, aparelho: 'android', lidaEm })
  await publicar({ ...contexto, usuario: 'outro' })
  await publicar({ ...contexto, org: 'outra' })
  await publicar({ ...contexto, nome: 'outro' })
  assert.deepEqual(datas, [lidaEm, null, null, null])
})
