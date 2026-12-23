import { describe, expect, it } from 'vitest'
import { confirmou, contemSegredo, conversarComAgente, FERRAMENTAS_WHATSAPP, limparResposta, motivoDaFalha, ocultarPessoais, trechosDoEdital } from './centralAgente.mjs'
import { abrirMensagem } from './whatsappDireto.mjs'

const ctx = () => ({ agora: Date.now(), pergunta: 'oi', interacao: 'i1', estado: { msgs: [], itens: [], seq: 0, pendente: null }, perfil: {}, assuntos: new Set(),
  empresa: { nome: 'Acme', palavras: ['toner'] }, escopo: { org: 'o', empresa: 'e' }, pesquisar: async () => ({ total: 0, lista: [] }) })

describe('conversa da Consultora no WhatsApp', () => {
  it('só trata como confirmação uma resposta afirmativa', () => {
    for (const t of ['sim', 'Pode sim', 'ok', 'confirmo', 'isso, coloca', 'beleza', '👍']) expect(confirmou(t), t).toBe(true)
    for (const t of ['não', 'não pode', 'espera', 'sim?', 'quais são?', 'deixa pra depois', 'obrigado', 'e em SP']) expect(confirmou(t), t).toBe(false)
  })
  it('oculta dados pessoais e reconhece segredos sem atrapalhar valores e editais', () => {
    expect(ocultarPessoais('cpf 123.456.789-00, fone (11) 98888-7777, a@b.com')).toBe('cpf [documento omitido], fone [telefone omitido], [e-mail omitido]')
    expect(ocultarPessoais('edital 90012/2026 até 50.000 em 28/12/2026')).toBe('edital 90012/2026 até 50.000 em 28/12/2026')
    expect(contemSegredo('minha senha é abacaxi')).toBe(true)
    expect(contemSegredo('esqueci minha senha')).toBe(false)
  })
  it('remove links desconhecidos, ajusta a formatação e não deixa afirmar o que não foi feito', () => {
    const itens = [{ controle: '12345678000190-1-000001/2026' }]
    const bom = 'https://licitaforce.com.br/app/oportunidades/12345678000190/2026/1'
    expect(limparResposta(`## Achei\n- **Toner** ${bom}\n- https://x.example/a\n- https://licitaforce.com.br/app/oportunidades/99999999000199/2026/7`, itens)).toBe(`Achei\n• *Toner* ${bom}\n•\n•`)
    expect(limparResposta('Adicionei ao funil.')).toMatch(/Nada foi alterado/)
    expect(limparResposta('Adicionei ao funil.', [], { fez: true })).toBe('Adicionei ao funil.')
  })
  it('passa para a próxima IA da fila quando a primeira cai', async () => {
    const usados: string[] = []
    const fila = [{ servico: 'groq', chave: 'chave-groq-1', modelo: 'llama-3.3-70b-versatile' }, { servico: 'mistral', chave: 'chave-mistral-1', modelo: 'mistral-small-latest' }]
    let rodada = 0
    const fetcher = async (url: string) => {
      usados.push(new URL(url).hostname)
      if (url.includes('groq')) return Response.json({ error: { message: 'limit' } }, { status: 429 })
      return Response.json({ choices: [{ message: rodada++ ? { content: 'Não achei nada hoje.' } : { content: null, tool_calls: [{ id: 'c1', function: { name: 'buscar_oportunidades', arguments: '{"termo":"toner"}' } }] } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
    }
    const r = await conversarComAgente({ pergunta: 'tem toner?', ia: { provedor: 'fila', chave: JSON.stringify(fila) }, ctx: ctx(), ferramentas: FERRAMENTAS_WHATSAPP, fetcher, signal: new AbortController().signal })
    expect(r).toMatchObject({ texto: 'Não achei nada hoje.', uso: { entrada: 20, saida: 10 } })
    expect(usados).toEqual(['api.groq.com', 'api.mistral.ai', 'api.mistral.ai'])
  })
  it('abre mensagens temporárias', () => {
    expect(abrirMensagem({ ephemeralMessage: { message: { conversation: 'oi' } } })).toEqual({ conversation: 'oi' })
    expect(abrirMensagem({ conversation: 'oi' })).toEqual({ conversation: 'oi' })
  })
})

describe('edital e falhas da IA', () => {
  it('escolhe os trechos do tema, com página e dentro do limite', () => {
    const texto = '[Página 1]\nObjeto e preâmbulo. ' + 'x '.repeat(900) + '\n[Página 2]\nHabilitação: certidão do FGTS, CNDT e atestado.\n'
    const r = trechosDoEdital([{ titulo: 'Edital', texto }, { titulo: 'Escaneado' }], 'habilitacao')
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ documento: 'Edital', pagina: 2 })
    expect(trechosDoEdital([{ titulo: 'E', texto: ('certidão ' + 'y'.repeat(1191)).repeat(40) }], 'habilitacao').reduce((n: number, t: { texto: string }) => n + t.texto.length, 0)).toBeLessThanOrEqual(14_000)
  })
  it('classifica a falha sem repassar a mensagem do provedor', () => {
    expect(motivoDaFalha({ cota: true, message: 'x' })).toBe('ia_limite_provedor')
    expect(motivoDaFalha({ sobrecarga: true, message: 'Nenhuma IA da fila respondeu agora. Groq: limite por minuto' })).toBe('ia_limite_provedor')
    expect(motivoDaFalha({ sobrecarga: true, message: 'alta demanda' })).toBe('ia_ocupada')
    expect(motivoDaFalha({ recusada: true, message: 'x' })).toBe('ia_chave_recusada')
    expect(motivoDaFalha(undefined)).toBe('ia_erro')
  })
})
