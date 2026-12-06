import { describe, expect, it } from 'vitest'
import { acompanharTarefas, contextoPlanejar, lerPlano, planejarTarefas } from './planejarTarefas.js'

describe('lerPlano', () => {
  it('acompanhamento recebe tarefas concluídas, datas e exigências reais sem executar ações', async () => {
    const pedidos: Record<string, unknown>[] = []
    const fetcher = async (_url: string, op: RequestInit) => {
      pedidos.push(JSON.parse(String(op.body)))
      return Response.json({ candidates: [{ content: { parts: [{ text: '## Próximo passo\nPreparar a amostra.' }] }, finishReason: 'STOP' }] })
    }
    const r = await acompanharTarefas({ propria: { provedor: 'google', modelo: 'gemini-3.5-flash-lite', chave: 'teste' }, fetcher, dados: {
      processo: { numero: '90001/2026', objeto: 'Canetas', data_limite_proposta: '2026-12-01T12:00:00Z' },
      tarefas: [{ titulo: 'Ler edital', status: 'concluida', vencimento: null }],
      prazos: [{ titulo: 'Amostra', concluido: false, data_hora: '2026-12-02T12:00:00Z' }],
      leitura: { proposta: [{ exigencia: 'Entregar catálogo', detalhe: 'Modelo da caneta', trecho: { texto: 'Catálogo obrigatório', documento: 'D1', pagina: 3 } }] },
    } })
    expect(r.nota).toContain('Preparar a amostra')
    const pedido = JSON.stringify(pedidos[0])
    expect(pedido).toContain('concluida'); expect(pedido).toContain('Catálogo obrigatório'); expect(pedido).toContain('página 3')
    expect(pedido).not.toContain('functionDeclarations'); expect(pedidos).toHaveLength(1)
  })
  it('lê JSON dentro de cerca e converte horário de Brasília', () => {
    const r = lerPlano('```json\n{"nota":"## Resumo\\nok","tarefas":[{"tipo":"prazo","tipo_prazo":"impugnacao","titulo":"Impugnar até","quando":"2026-12-07T18:00"},{"tipo":"tarefa","titulo":"Cotar","quando":null}]}\n```')
    expect(r.nota).toContain('## Resumo')
    expect(r.tarefas[0]).toMatchObject({ tipo: 'prazo', tipoPrazo: 'impugnacao', quando: '2026-12-07T21:00:00.000Z' })
    expect(r.tarefas[1]).toMatchObject({ tipo: 'tarefa', quando: null })
  })
  it('prazo sem data vira tarefa; tipo de prazo desconhecido vira outro; ignora sem título', () => {
    const r = lerPlano('{"tarefas":[{"tipo":"prazo","titulo":"A"},{"tipo":"prazo","tipo_prazo":"xyz","titulo":"B","quando":"2026-12-01"},{"titulo":""}]}')
    expect(r.tarefas).toHaveLength(2)
    expect(r.tarefas[0].tipo).toBe('tarefa')
    expect(r.tarefas[1]).toMatchObject({ tipoPrazo: 'outro', quando: '2026-12-01T12:00:00.000Z' })
  })
  it('erro claro quando não é JSON', () => {
    expect(() => lerPlano('não sei')).toThrow(/formato esperado/)
  })
})

it('contexto traz sessão, itens, leitura e o que já existe', () => {
  const t = contextoPlanejar({
    processo: { modalidade: 'pregao_eletronico', numero: '90012/2026', orgao_nome: 'UFPR', objeto: 'Canetas', data_abertura: '2026-12-10T12:30:00Z' },
    itens: [{ numero_item: 1, descricao: 'Caneta azul', quantidade: 100, unidade: 'un' }],
    leitura: { resumo: 'Compra de canetas', habilitacao: [{ exigencia: 'Atestado' }] },
    existentes: ['Cotar fornecedores'],
  })
  expect(t).toContain('10/12/2026')
  expect(t).toContain('Caneta azul')
  expect(t).toContain('Habilitação: Atestado')
  expect(t).toContain('- Cotar fornecedores')
})

it('planejarTarefas chama a IA do cliente e devolve o plano', async () => {
  const fetcher = async () => new Response(JSON.stringify({ content: [{ type: 'text', text: '{"nota":"ok","tarefas":[{"titulo":"Ler edital"}]}' }], model: 'claude-x' }), { status: 200 })
  const r = await planejarTarefas({ propria: { provedor: 'anthropic', chave: 'sk-ant-x', modelo: 'claude-sonnet-4-5' }, dados: { processo: { objeto: 'X' } }, fetcher: fetcher as unknown as typeof fetch })
  expect(r.tarefas[0].titulo).toBe('Ler edital')
  expect(r.nota).toBe('ok')
})

describe('anotações no planejamento', () => {
  it('o plano considera as anotações da equipe', () => {
    const t = contextoPlanejar({ processo: { objeto: 'Papel A4', numero: '45/2026' }, anotacoes: 'Fornecedor do papel já cotado.\n[ ] Amostra' })
    expect(t).toContain('Anotações da equipe sobre esta oportunidade')
    expect(t).toContain('Fornecedor do papel já cotado.\n[ ] Amostra')
    expect(contextoPlanejar({ processo: { objeto: 'Papel' } })).not.toContain('Anotações da equipe')
  })
})
