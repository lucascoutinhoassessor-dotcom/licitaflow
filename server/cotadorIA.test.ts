import { describe, expect, it } from 'vitest'
import { aplicarEscolha, atenderCotadorIA, candidatosDoCatalogo, lerItensIA, termosValidos } from './cotadorIA.js'

const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const MODELO = { modelo: 'modelo-teste', entrada: 1, saida: 5 }
const CATALOGO: Record<string, { tipo: string; codigo: number; nome: string; classe: string }[]> = {
  'SORO FISIOLÓGICO': [{ tipo: 'M', codigo: 271, nome: 'CLORETO DE SÓDIO', classe: 'SOLUÇÕES' }, { tipo: 'M', codigo: 999, nome: 'EQUIPO SORO', classe: 'MATERIAL HOSPITALAR' }],
  'CLORETO DE SÓDIO': [{ tipo: 'M', codigo: 271, nome: 'CLORETO DE SÓDIO', classe: 'SOLUÇÕES' }],
}

function montar({ limite = 10 as number | null, usadas = 0, respostas = [] as unknown[], propria = null as any } = {}) {
  const chamadas: { caminho: string; metodo?: string; corpo?: any }[] = []
  const pedidos: string[] = []
  const banco = async (caminho: string, op: { metodo?: string; corpo?: any } = {}) => {
    chamadas.push({ caminho, ...op })
    if (caminho === 'rpc/ia_limite_e_uso') return new Response(JSON.stringify({ limite, usadas }))
    if (caminho.startsWith('ia_uso?select=id')) return new Response(JSON.stringify(op.corpo.map((_: unknown, k: number) => ({ id: k + 1 }))))
    return new Response('[]')
  }
  const comoUsuario = async (_c: string, op: { corpo: { p_termo: string } }) => new Response(JSON.stringify({ data: CATALOGO[op.corpo.p_termo] ?? [] }))
  const fila = [...respostas]
  const cliente = { beta: { messages: { parse: async (p: { messages: { content: string }[] }) => {
    pedidos.push(p.messages[0].content)
    const r = fila.shift()
    if (r instanceof Error) throw r
    return { parsed_output: r, usage: { input_tokens: 100, output_tokens: 20 }, model: 'modelo-teste' }
  } } } }
  const res = { statusCode: 200, corpo: null as any, status(c: number) { res.statusCode = c; return res }, json(b: unknown) { res.corpo = b; return res } }
  const chamar = (itens: unknown[]) => atenderCotadorIA({ req: { method: 'POST', body: { itens } }, res, org: 'org-1', usuario: 'u1', banco, comoUsuario,
    env: {}, cliente, modelo: MODELO, propria, excedeuLimite: () => false } as any).then(() => res)
  return { chamar, chamadas, pedidos }
}

describe('Cotador com IA', () => {
  it('propõe termos, pesquisa o catálogo e só aceita código da lista', async () => {
    const t = montar({ respostas: [
      { itens: [{ id: ID1, tipo: 'M', termos: ['SORO FISIOLÓGICO', 'cloreto de sódio', 'CLORETO DE SÓDIO'] }, { id: ID2, tipo: 'M', termos: ['XYZ'] }] },
      { itens: [{ id: ID1, codigo: 271, confianca: 92, motivo: 'Soro fisiológico é cloreto de sódio 0,9%.' }] },
    ] })
    const r = await t.chamar([{ id: ID1, descricao: 'Soro fisiológico 0,9% bolsa 500ml', unidade: 'BOLSA' }, { id: ID2, descricao: 'Item muito estranho' }])
    expect(r.statusCode).toBe(200)
    expect(r.corpo.resultados[0]).toMatchObject({ id: ID1, escolha: { tipo: 'M', codigo: 271, nome: 'CLORETO DE SÓDIO' }, confianca: 92, candidatos: 2 })
    expect(r.corpo.resultados[0].termos).toEqual(['SORO FISIOLÓGICO', 'cloreto de sódio'])
    expect(r.corpo.resultados[1]).toMatchObject({ id: ID2, escolha: null, candidatos: 0 })
    expect(t.pedidos[1]).toContain('- 271 [material] CLORETO DE SÓDIO')
    expect(t.pedidos[1]).not.toContain(ID2) // sem candidatos, nem vai para a segunda pergunta
    const reserva = t.chamadas.find((c) => c.caminho.startsWith('ia_uso?select=id'))!
    expect(reserva.corpo).toHaveLength(2)
    expect(reserva.corpo[0]).toMatchObject({ agente: 'cotador-ia', nova: true, provedor: 'licitaforce' })
    const custo = t.chamadas.find((c) => c.caminho === 'ia_uso?id=eq.1' && c.metodo === 'PATCH')!
    expect(custo.corpo).toMatchObject({ tokens_entrada: 200, tokens_saida: 40 })
    expect(r.corpo.uso).toMatchObject({ limite: 10, usadas: 2 })
  })

  it('respeita o limite do plano', async () => {
    expect((await montar({ limite: 0 }).chamar([{ id: ID1, descricao: 'Caneta' }])).statusCode).toBe(403)
    expect((await montar({ limite: 5, usadas: 5 }).chamar([{ id: ID1, descricao: 'Caneta' }])).statusCode).toBe(429)
    const t = montar({ limite: 5, usadas: 4, respostas: [{ itens: [] }] })
    const r = await t.chamar([{ id: ID1, descricao: 'Caneta' }, { id: ID2, descricao: 'Lápis' }])
    expect(r.corpo.resultados).toHaveLength(1)
    expect(r.corpo.avisos[0]).toContain('1 item(ns) ficaram de fora')
  })

  it('com a IA do próprio cliente não conta no limite', async () => {
    const t = montar({ limite: 0, propria: { origem: 'cliente', provedor: 'anthropic' }, respostas: [{ itens: [] }] })
    const r = await t.chamar([{ id: ID1, descricao: 'Caneta' }])
    expect(r.statusCode).toBe(200)
    expect(t.chamadas.some((c) => c.caminho.startsWith('ia_uso?select=id'))).toBe(false)
  })

  it('devolve o uso se a IA falhar', async () => {
    const t = montar({ respostas: [new Error('falhou')] })
    await expect(t.chamar([{ id: ID1, descricao: 'Caneta' }])).rejects.toThrow('falhou')
    expect(t.chamadas.some((c) => c.metodo === 'DELETE' && c.caminho === 'ia_uso?id=in.(1)')).toBe(true)
  })

  it('validações', async () => {
    expect(lerItensIA([{ id: 'x', descricao: 'Caneta' }, { id: ID1, descricao: 'ab' }, { id: ID2, descricao: 'Caneta', tipo: 'Z' }])).toEqual([{ id: ID2, descricao: 'Caneta', unidade: null, tipo: null }])
    expect(lerItensIA(Array.from({ length: 15 }, (_, k) => ({ id: `${ID1.slice(0, -2)}${String(k).padStart(2, '0')}`, descricao: 'Caneta' })))).toHaveLength(10)
    expect(termosValidos(['ab', 'Papel A4', 'papel a4', 'Resma', 'Sulfite', 'Papel', 'Outro'])).toEqual(['Papel A4', 'Resma', 'Sulfite', 'Papel'])
    const cands = await candidatosDoCatalogo(['a', 'b'], 'M', async (t) => (t === 'a' ? [{ tipo: 'M', codigo: 1, nome: 'A', classe: '' }] : [{ tipo: 'M', codigo: 1, nome: 'A', classe: '' }, { tipo: 'X', codigo: 2, nome: 'B', classe: '' }]))
    expect(cands.map((c) => c.codigo)).toEqual([1])
    const [baixa] = aplicarEscolha([{ id: ID1 }], new Map([[ID1, [{ tipo: 'M', codigo: 1, nome: 'A', classe: '' }]]]), [{ id: ID1, codigo: 1, confianca: 40, motivo: 'talvez' }])
    expect(baixa.escolha).toBeNull()
    const [fora] = aplicarEscolha([{ id: ID1 }], new Map([[ID1, [{ tipo: 'M', codigo: 1, nome: 'A', classe: '' }]]]), [{ id: ID1, codigo: 7, confianca: 99, motivo: 'inventado' }])
    expect(fora.escolha).toBeNull()
  })
})
