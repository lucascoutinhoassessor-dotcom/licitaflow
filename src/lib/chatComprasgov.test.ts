import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { eventosDoChat } from './chatComprasgov'

const require = createRequire(import.meta.url)
const cg = require('../../desktop/src/conectores/comprasgov.cjs')

const BASE = 'https://cnetmobile.estaleiro.serpro.gov.br'
const COMPRA = '15841905900122026'
const empresas = [{ cnpj: '12345678000190', razao_social: 'ANA COMERCIO DE PAPEIS LTDA' }]
const agora = new Date('2026-11-27T16:30:00Z')
const corpo = [
  { dataHora: '27/11/2026 13:05:00', remetente: 'Pregoeiro', mensagem: 'Srs. licitantes, bom dia.' },
  { dataHora: '27/11/2026 13:10:00', remetente: 'Pregoeiro', mensagem: 'Convoco a empresa ANA COMERCIO DE PAPEIS LTDA a enviar a proposta ajustada no prazo de 2 (duas) horas.' },
  { dataHora: '27/11/2026 13:11:00', remetente: 'Fornecedor', mensagem: 'Ok, obrigado' },
  { dataHora: '27/11/2026 13:20:00', remetente: 'Sistema', mensagem: 'A sessão foi suspensa pelo pregoeiro.' },
  { dataHora: '2026-11-27T13:25:00', remetente: { nome: 'Fornecedor' }, mensagem: 'A ANA COMERCIO DE PAPEIS foi citada por outro licitante.', numeroItem: 4 },
]
// Como a extensão entrega (coletor.js): os campos crus, sem classificar.
const daExtensao = corpo.map((o) => ({ texto: o.mensagem, data: o.dataHora, autor: typeof o.remetente === 'object' ? o.remetente.nome : o.remetente, item: o.numeroItem ? String(o.numeroItem) : null }))

describe('chat público do Compras.gov.br lido pela extensão', () => {
  it('classifica como o programa do Windows e grava a mesma impressão (sem duplicar)', async () => {
    const meus = await eventosDoChat(daExtensao, { empresas, agora })
    const ctx = { empresas, agora, ws: null }
    const doPrograma = cg.lerResposta(`${BASE}/comprasnet-mensagem/api/v2/chat/${COMPRA}`, JSON.stringify(corpo), ctx).eventos
    expect(meus.map((e) => e.tipo)).toEqual(['mensagem', 'convocacao', 'situacao', 'mensagem'])
    expect(meus).toEqual(doPrograma)
  })

  it('convocação traz o prazo e a menção à empresa; conversa entre licitantes fica de fora', async () => {
    const [, conv, , citada] = await eventosDoChat(daExtensao, { empresas, agora })
    expect(conv).toMatchObject({ tipo: 'convocacao', autor: 'Pregoeiro', cita_cliente: true, prazo: '2026-11-27T18:10:00.000Z' })
    expect(citada).toMatchObject({ autor: 'Fornecedor', cita_cliente: true, item: '4' })
    expect((await eventosDoChat(daExtensao, { agora })).some((e) => e.autor === 'Fornecedor')).toBe(false)
  })

  it('ignora textos vazios e repetidos', async () => {
    const r = await eventosDoChat([{ texto: ' ' }, daExtensao[0], daExtensao[0]], { agora })
    expect(r).toHaveLength(1)
  })
})
