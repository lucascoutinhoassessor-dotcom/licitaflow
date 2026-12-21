import { describe, expect, it } from 'vitest'
import { contextoPlanejar, fontesPlano, lerPlano } from './planejarTarefas.js'

const leitura = {
  habilitacao: [
    { trecho: { texto: '6.2. O atestado deve indicar o objeto e o quantitativo.', documento: 'D1', pagina: 7, conferido: true } },
    { trecho: { texto: 'Certificação ISO alegada sem conferência.', documento: 'D2', pagina: 9, conferido: null } },
    { trecho: { texto: 'Esta passagem não existe.', documento: 'D3', pagina: 2, conferido: false } },
  ],
  proposta: [{ trecho: { texto: 'Anexo II: apresentar modelo da amostra.', documento: 'D4', pagina: null, conferido: true } }],
}

describe('complementos de IA para tarefas do processo', () => {
  it('referencia apenas os trechos conferidos e preserva a página real quando conhecida', () => {
    const fontes = fontesPlano(leitura)
    expect(fontes.map(f => f.id)).toEqual(['F1', 'F2'])
    expect(contextoPlanejar({ processo: {}, leitura })).toContain('F1 | D1, p. 7')
    const { tarefas } = lerPlano(JSON.stringify({ tarefas: [
      { titulo: 'Separar atestado', fonte_id: 'F1', pagina: 199, trecho: 'inventado', status: 'concluida' },
      { titulo: 'Conferir amostra', fonte_id: 'F2' },
      { titulo: 'Verificar certificação', fonte_id: 'F999', fonte: { documento: 'D2' } },
    ] }), { fontes })
    expect(tarefas[0]).toMatchObject({ fonte: { documento: 'D1', pagina: 7, texto: leitura.habilitacao[0].trecho.texto } })
    expect(tarefas[0]).not.toHaveProperty('status')
    expect(tarefas[1]).toMatchObject({ fonte: { documento: 'D4', pagina: null } })
    expect(tarefas[2]).not.toHaveProperty('fonte')
  })

  it('descarta títulos já cadastrados e duplicidades da IA sem transformar zero sugestões em falha', () => {
    const existentes = ['Conferir certidões.']
    const { tarefas } = lerPlano(JSON.stringify({ tarefas: [
      { titulo: 'conferir CERTIDOES!' }, { titulo: 'Buscar amostra' }, { titulo: 'Buscar amostra.' },
    ] }), { existentes })
    expect(tarefas.map(t => t.titulo)).toEqual(['Buscar amostra'])
    expect(lerPlano('{"tarefas": []}', { existentes }).tarefas).toEqual([])
  })
})

it('rejeita listas malformadas mesmo que o provedor devolva uma anotação', () => {
  for (const tarefas of [undefined, {}, [{ titulo: null }], [{ titulo: { campo: 'inválido' } }]]) {
    expect(() => lerPlano(JSON.stringify({ nota: 'Anotação parcial', tarefas }))).toThrow(/formato|reconhecíveis/)
  }
  expect(lerPlano('{"nota":"ok","tarefas":[]}')).toEqual({ nota: 'ok', tarefas: [] })
})
