import { describe, expect, it } from 'vitest'
import { confirmou, contemSegredo, conversarComAgente, FERRAMENTAS_WHATSAPP, limparResposta, motivoDaFalha, ocultarPessoais, semFalsaConclusao, trechosDoEdital } from './centralAgente.mjs'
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

describe('inclusão no funil', () => {
  const item = (n: number) => ({ ref: `O${n}`, objeto: `Item ${n}`, controle: `12345678000190-1-00000${n}/2026` })
  const colocar = FERRAMENTAS_WHATSAPP.find((f) => f.nome === 'colocar_no_funil')!
  const montar = (pergunta: string, oferta: string, itens = [item(1)]) => {
    const feitas: unknown[] = []
    const c = { ...ctx(), pergunta, interacao: 'i2', assuntos: new Set(['processos']), agir: async (_t: string, d: unknown) => { feitas.push(d); return { estado: 'feito' } } } as any
    c.dados = async () => ({ estado: 'consultado' })
    c.estado.itens = itens; c.estado.msgs = [{ p: 'a', t: oferta, em: c.agora }]
    return { c, feitas }
  }
  const OFERTA = 'Vigência de 15 dias.\n\nQuer que eu prepare a inclusão desta oportunidade no seu funil para você não perder o prazo de amanhã?'
  it('só executa direto quando a oferta era clara e a pessoa aceitou', async () => {
    const casos: [string, string, number, number][] = [['Sim, pode fazer.', OFERTA, 1, 1], ['Sim', OFERTA, 2, 0], ['não', OFERTA, 1, 0], ['Sim', 'Quer que eu veja outras?', 1, 0], ['Sim', 'Quer que eu tire do funil?', 1, 0]]
    for (const [pergunta, oferta, n, esperado] of casos) {
      const { c, feitas } = montar(pergunta, oferta, [item(1), item(2)].slice(0, n))
      await colocar.executar({ refs: ['O1'] }, c)
      expect(feitas.length, pergunta + oferta).toBe(esperado)
      expect(!!c.estado.pendente).toBe(!esperado)
    }
  })
  it('executa o que já aguardava quando a IA prepara de novo após o sim', async () => {
    const { c, feitas } = montar('sim', 'Tudo certo?', [item(1), item(2)])
    c.estado.pendente = { tipo: 'funil', dados: [item(1)], descricao: 'x', interacao: 'i1', em: c.agora }
    await colocar.executar({ refs: ['O1'] }, c)
    expect(feitas).toHaveLength(1)
  })
  it('troca a falsa conclusão pelo pedido de confirmação', () => {
    const { c } = montar('Sim', OFERTA)
    c.estado.pendente = { tipo: 'funil', dados: [item(1)], descricao: 'incluir no funil: Item 1', interacao: 'i2', em: c.agora }
    for (const t of ['Prontinho! Já coloquei no seu funil.', 'Já está no seu funil.']) expect(semFalsaConclusao(t, c)).toBe('Ainda não fiz, falta só a sua confirmação para incluir no funil: Item 1.\n\nPosso fazer?')
    expect(semFalsaConclusao('Posso incluir no funil?', c)).toBe('Posso incluir no funil?')
    c.executada = { feitos: [{}] }
    expect(semFalsaConclusao('Já coloquei.', c)).toBe('Já coloquei.')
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
