import { describe, expect, it } from 'vitest'
import { contextoPlanejar, lerPlano, planejarTarefas } from './planejarTarefas.js'

describe('lerPlano', () => {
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
