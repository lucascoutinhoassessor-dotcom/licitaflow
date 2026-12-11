import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const vq = require('./vigiaQuadro.cjs')
const cg = require('./conectores/comprasgov.cjs')

const ORIGEM = 'https://cnetmobile.estaleiro.serpro.gov.br'
const CHAVE = '15841905900122026'
const url = (c: string) => `${ORIGEM}/comprasnet-fase-externa/api/v1/compras/${CHAVE}/quadro-informativo/${c}`
const agora = new Date('2026-12-11T15:00:00Z')
const corpo = (informativos: unknown[]) => JSON.stringify({ informativos, pagination: { page: 0 }, permitirInclusao: false })

describe('vigia do quadro informativo', () => {
  it('monta os três endereços e só executa endereços do quadro', () => {
    expect(vq.urlsQuadro(ORIGEM, CHAVE)).toEqual([url('avisos'), url('esclarecimentos'), url('impugnacoes')])
    expect(vq.urlsQuadro('https://exemplo.com', CHAVE)).toEqual([])
    expect(vq.urlsQuadro(ORIGEM, '123')).toEqual([])
    expect(() => vq.codigoLerQuadro(['https://exemplo.com/x'])).toThrow()
    expect(vq.codigoLerQuadro(vq.urlsQuadro(ORIGEM, CHAVE))).toContain('quadro-informativo/impugnacoes')
  })

  it('lê no máximo a cada 10 minutos', () => {
    expect(vq.quadroDevido(undefined, agora)).toBe(true)
    expect(vq.quadroDevido({ quadroLidoEm: agora.getTime() - 5 * 60e3 }, agora)).toBe(false)
    expect(vq.quadroDevido({ quadroLidoEm: agora.getTime() - vq.INTERVALO_MIN }, agora)).toBe(true)
  })

  it('lê os informativos e recusa respostas de outros endereços ou inválidas', () => {
    const lista = vq.lerInformativos(url('esclarecimentos'), corpo([
      { dataHoraInclusao: '2026-12-01T10:00:00', mensagem: 'Qual o prazo de entrega?', resposta: '<p>30 dias.</p>', tipo: 'E' },
      { dataHoraInclusao: '2026-12-01T11:00:00', mensagem: '' },
    ]))
    expect(lista).toEqual([{ categoria: 'esclarecimento', mensagem: 'Qual o prazo de entrega?', resposta: '30 dias.', data: '2026-12-01T13:00:00.000Z', dataResposta: null }])
    expect(vq.lerInformativos(url('avisos'), '<html>')).toBeNull()
    expect(vq.lerInformativos(`${ORIGEM}/comprasnet-mensagem/api/v2/chat/${CHAVE}`, corpo([]))).toBeNull()
    expect(vq.lerInformativos(url('avisos'), corpo([]))).toEqual([])
  })

  it('primeira leitura vai para o histórico sem avisar; depois, informativo novo e resposta nova avisam', () => {
    const pergunta = { categoria: 'impugnacao', mensagem: 'Impugno o item 3.', resposta: null, data: '2026-11-20T13:00:00.000Z', dataResposta: null }
    const aviso = { categoria: 'aviso', mensagem: 'Sessão adiada para 15/12.', resposta: null, data: '2026-11-25T13:00:00.000Z', dataResposta: null }
    const r1 = vq.eventosQuadro([pergunta], undefined, { agora })
    expect(r1.primeira).toBe(true)
    expect(r1.eventos[0]).toMatchObject({ tipo: 'aviso', autor: 'Quadro informativo', texto: 'Impugnação: Impugno o item 3.', dados: { fonte: 'quadro', categoria: 'impugnacao', resposta: 'pendente', historico: true } })

    const ant = { quadroVistos: r1.quadroVistos, quadroPerguntas: r1.quadroPerguntas }
    expect(vq.eventosQuadro([pergunta], ant, { agora }).eventos).toEqual([])

    const r2 = vq.eventosQuadro([{ ...pergunta, resposta: 'Indeferida.' }, aviso], ant, { agora, empresas: [{ razao_social: 'ANA COMERCIO DE PAPEIS LTDA' }] })
    expect(r2.primeira).toBe(false)
    expect(r2.eventos).toHaveLength(2)
    expect(r2.eventos[0]).toMatchObject({ texto: 'Impugnação: Impugno o item 3. Resposta do órgão: Indeferida.', quando: agora.toISOString(), dados: { categoria: 'impugnacao', resposta: 'nova' } })
    expect(r2.eventos[0].dados.historico).toBeUndefined()
    expect(r2.eventos[1]).toMatchObject({ quando: aviso.data, cita_cliente: false, dados: { categoria: 'aviso', resposta: 'pendente' } })
  })

  it('a leitura do chat não confunde o quadro com mensagens', () => {
    const ctx = { empresas: [], agora, ws: null }
    expect(cg.lerResposta(url('avisos'), corpo([{ mensagem: 'Aviso qualquer', dataHoraInclusao: '2026-12-01T10:00:00' }]), ctx).eventos).toEqual([])
  })
})
