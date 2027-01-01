import { describe, expect, it } from 'vitest'
import { confirmou, contemSegredo, conversarComAgente, FERRAMENTAS_WHATSAPP, limparResposta, motivoDaFalha, mandou, ocultarPessoais, responderSemIA, conferirPergunta, garantirAcao, intervaloPedido, lerDigitalizados, trechosDoEdital } from './centralAgente.mjs'
import { comNovaTentativa, filtrosCatalogo, termoDasPalavras } from './centralFiltrosCatalogo.mjs'
import { montarFiltros } from './turso.js'
import { abrirMensagem } from './whatsappDireto.mjs'

const ctx = () => ({ agora: Date.now(), pergunta: 'oi', interacao: 'i1', estado: { msgs: [], itens: [], seq: 0, pendente: null }, perfil: {}, assuntos: new Set(),
  empresa: { nome: 'Acme', palavras: ['toner'] }, escopo: { org: 'o', empresa: 'e' }, pesquisar: async () => ({ total: 0, lista: [] }) })

describe('conversa da Consultora no WhatsApp', () => {
  it('sem a IA, continua na licitação em conversa em vez de tratar a frase como pedido novo', async () => {
    const agora = Date.now(), link = { municipio: 'Rio de Janeiro', uf: 'RJ', encerra: '2099-12-28T08:00:00' }
    const itens = [
      { ref: 'O1', controle: '00394452000103-1-026532/2026', objeto: 'Aquisição de ferramental para manutenção', orgao: 'ESCOLA DE COMANDO E ESTADO-MAIOR DO EXERCITO', valor: 14124.52, ...link },
      { ref: 'O2', controle: '00394452000103-1-000002/2026', objeto: 'Aquisição de toner para impressoras', orgao: 'COLEGIO MILITAR', valor: 9000, ...link }]
    const falar = (pergunta: string, foco: string | null = itens[0].controle, em = agora) => responderSemIA({ ...ctx(), agora, pergunta, dados: async () => ({ estado: 'consultado', itens: [] }),
      estado: { msgs: [{ p: 'a', t: 'Documentos exigidos: ...', em }], itens, seq: 2, foco, pendente: null } } as never, { limite: true })
    for (const p of ['Qual é o prazo de entrega e o local?', 'E o local de entrega e o prazo de entrega?', 'É a de ferramental para manutenção', 'A de 14 mil onde que é a entrega?', 'e a forma de pagamento?']) {
      const r = await falar(p)
      expect(r, p).toMatch(/ferramental/)
      expect(r, p).not.toMatch(/toner/)
    }
    // A frase descreve outra: troca o assunto.
    expect(await falar('qual o prazo de entrega da de toner?')).toMatch(/toner/)
    expect(await falar('Adiciona a de ferramental para manutenção no meu funil', null)).toMatch(/vou incluir no seu funil[\s\S]*ferramental/)
    // Pedidos novos, assuntos da empresa e conversa antiga seguem o caminho normal.
    for (const p of ['minha agenda de hoje', 'certidões vencidas', 'pregões de limpeza em SP', 'valor até 20 mil', 'boa tarde', 'qual o valor de notebook?', 'quando vence minha certidão?']) expect(await falar(p), p).toBeNull()
    expect(await falar('qual o prazo de entrega?', itens[0].controle, agora - 13 * 3600_000)).toBeNull()
    // Sem saber de qual se fala, não chuta.
    expect(await falar('qual o prazo de entrega?', null)).toBeNull()
  })
  it('busca o mês, o dia ou o intervalo pedido, e recusa o que já passou', async () => {
    const agora = Date.parse('2026-12-25T02:30:00Z') // ainda 24/12 em Brasília
    expect(intervaloPedido('2027-01-01', '2027-01-31', agora)).toEqual({ de: '2027-01-01', ate: '2027-01-31' })
    expect(intervaloPedido('2026-12-28', undefined, agora)).toEqual({ de: '2026-12-28', ate: '2026-12-28' })
    expect(intervaloPedido('2026-12-01', '2026-12-31', agora)).toEqual({ de: '2026-12-24', ate: '2026-12-31' })
    expect(intervaloPedido('2026-01-01', '2026-01-31', agora).erro).toMatch(/já passou/)
    for (const [a, b] of [['2027-02-30', '2027-03-01'], ['janeiro', undefined], ['2027-02-01', '2027-01-01']]) expect(intervaloPedido(a, b, agora).erro).toMatch(/inválidas/)
    const pedidos: Record<string, unknown>[] = []
    const c = { ...ctx(), agora, pesquisar: async (f: Record<string, unknown>) => { pedidos.push(f); return { total: 0, lista: [] } } }
    const buscar = FERRAMENTAS_WHATSAPP.find((f) => f.nome === 'buscar_oportunidades')!
    const r = await buscar.executar({ uf: 'RJ', modalidade: 'dispensa', periodo: 'hoje', data_inicial: '2027-01-01', data_final: '2027-01-31' }, c as never)
    expect(pedidos).toEqual([{ uf: 'RJ', de: '2027-01-01', ate: '2027-01-31', modalidade: 8 }])
    expect(r).toMatchObject({ periodo_consultado: '01/01/2027 a 31/01/2027', total: 0 })
    expect(filtrosCatalogo(pedidos[0], new Date(agora))).toMatchObject({ aberturaDe: '2027-01-01', aberturaAte: '2027-01-31', uf: 'RJ' })
    expect(await buscar.executar({ data_inicial: '2020-01-01', data_final: '2020-01-31' }, c as never)).toHaveProperty('erro')
    expect(pedidos).toHaveLength(1)
  })
  it('busca pelo perfil com muitas palavras-chave cabe no limite da base', async () => {
    const palavras = Array.from({ length: 10 }, (_, i) => `manutenção preventiva e corretiva de máquina ${i}`)
    expect(() => montarFiltros(filtrosCatalogo({ termo: palavras.join('; ') }))).toThrow(/Filtros inválidos/)
    const pedidos: Record<string, unknown>[] = []
    const c = { ...ctx(), empresa: { nome: 'Acme', palavras }, pesquisar: async (f: Record<string, unknown>) => { pedidos.push(f); return { total: 0, lista: [] } } }
    const buscar = FERRAMENTAS_WHATSAPP.find((f) => f.nome === 'buscar_oportunidades')!
    expect(await buscar.executar({ segmento_da_empresa: true, portal: 'comprasnet' }, c as never)).toMatchObject({ total: 0 })
    expect(pedidos[0].portal).toBe('comprasnet')
    expect(() => montarFiltros(filtrosCatalogo(pedidos[0]))).not.toThrow()
    expect(termoDasPalavras(['a'.repeat(301), 'toner', 'papel'])).toBe('toner; papel')
    await buscar.executar({ valor_minimo: 10, valor_maximo: 5 }, c as never)
    expect(pedidos[1]).toMatchObject({ min: 5, max: 10 })
    // Filtro recusado não é "instabilidade".
    expect(await buscar.executar({ termo: 'de' }, { ...c, pesquisar: async () => ({ filtro_invalido: true }) } as never)).toHaveProperty('erro')
  })
  it('falha passageira da base ganha uma segunda tentativa; as outras não', async () => {
    const falhar = (vezes: number) => { let n = 0; return { f: async () => { if (++n <= vezes) throw new Error('502'); return 'ok' }, total: () => n } }
    const a = falhar(1), b = falhar(2), d = falhar(1), e = falhar(1)
    expect(await comNovaTentativa(a.f, { pausa: 0 })).toBe('ok')
    await expect(comNovaTentativa(b.f, { pausa: 0 })).rejects.toThrow('502')
    expect(b.total()).toBe(2)
    await expect(comNovaTentativa(d.f, { pausa: 0, repetir: () => false })).rejects.toThrow()
    let t = 0
    await expect(comNovaTentativa(e.f, { pausa: 0, agora: () => (t += 20_000) })).rejects.toThrow()
    expect([d.total(), e.total()]).toEqual([1, 1])
  })
  it('nunca inclui uma licitação diferente da que a pessoa leu', async () => {
    const it_ = (k: number, objeto: string, valor: number) => ({ ref: 'O' + k, controle: `0039445200010${k}-1-02650${k}/2026`, objeto, orgao: 'Órgão ' + k, valor })
    const certa = it_(1, 'Aquisição de material permanente', 2495.68), errada = it_(2, 'Aquisição de Material de Acondicionamento e Embalagem', 65371.77)
    const feitas: string[] = []
    const novo = (pergunta: string, ultima: string) => { const c = ctx(); return { ...c, pergunta, interacao: 'i2', agir: async (_t: string, d: { controle: string }) => { feitas.push(d.controle); return { estado: 'feito' } }, executada: undefined,
      estado: { ...c.estado, itens: [certa, errada], msgs: [{ p: 'a', t: ultima, em: c.agora - 1000 }], pendente: { tipo: 'funil', dados: [errada], descricao: 'incluir no funil: x', interacao: 'i1', em: c.agora - 1000 } as unknown } } }
    const falouDaCerta = 'Posso incluir a de material permanente (R$\u00a02.495,68) no seu funil?'
    // A pergunta citou uma e o sistema guardou outra: o "sim" não executa, e a nova pergunta mostra a que está guardada.
    const c = novo('sim', falouDaCerta), executar = FERRAMENTAS_WHATSAPP.find((f) => f.nome === 'executar_acao_confirmada')!
    expect(await executar.executar({}, c as never)).toMatchObject({ nada_foi_feito_ainda: true })
    expect(feitas).toEqual([])
    const r = conferirPergunta('Pronto, incluí!', c as never)
    expect(r).toContain('Acondicionamento'); expect(r).toContain('65.371,77'); expect(r).toContain('Órgão 2')
    // Mesma proteção quando a IA só escreve que fez.
    const d = novo('sim', falouDaCerta)
    expect(conferirPergunta(await garantirAcao('Prontinho, incluí no funil!', d as never), d as never)).toContain('65.371,77')
    expect(feitas).toEqual([])
    // Depois da pergunta certa, o "sim" executa.
    const e = novo('sim', r)
    await executar.executar({}, e as never)
    expect(feitas).toEqual([errada.controle])
    // Ao preparar: texto sobre outra é trocado; texto certo fica como está; texto sem dizer qual ganha o detalhe.
    const g = novo('a de 2 mil', 'Qual delas?'); g.interacao = 'i1'
    expect(conferirPergunta(falouDaCerta, g as never)).not.toContain('2.495,68')
    expect(conferirPergunta('Incluo a de R$ 65.371,77?', g as never)).toBe('Incluo a de R$ 65.371,77?')
    expect(conferirPergunta('Posso incluir?', g as never)).toMatch(/^Posso incluir\?[\s\S]*65\.371,77/)
  })
  describe('o "sim" e o edital são sempre da licitação em assunto', () => {
    const li = (k: number, objeto: string, valor: number, orgao = 'Órgão ' + k) => ({ ref: 'O' + k, controle: `0039445200010${k}-1-02650${k}/2026`, objeto, orgao, valor })
    const certa = li(1, 'Aquisição de material permanente', 2495.68), grafica = li(2, 'Contratação de empresa especializada para materiais gráficos', 0), tinta = li(3, 'Aquisição de suprimentos de informática', 20014.96)
    const LIDA = 'Posso incluir a de material permanente (*Aquisição de material permanente* do Centro Nacional de Folclore, R$\u00a02.495,68) no seu funil?'
    const usar = (nome: string) => FERRAMENTAS_WHATSAPP.find((f) => f.nome === nome)!
    const conversa = (pergunta: string, ultima: string, catalogo: unknown[], itens = [grafica, tinta]) => {
      const feitas: string[] = [], lidas: string[] = [], c = ctx() as any
      Object.assign(c, { pergunta, interacao: 'i2', dados: async () => ({ estado: 'consultado' }), agir: async (_t: string, d: any) => { feitas.push(d.controle); return { estado: 'feito' } },
        pesquisar: async () => ({ total: catalogo.length, lista: catalogo }), banco: async () => Response.json([]), edital: async (x: string) => { lidas.push(x); return { documentos: [] } } })
      Object.assign(c.estado, { itens, seq: 5, msgs: [{ p: 'a', t: ultima, em: c.agora - 1000 }] })
      return { c, feitas, lidas }
    }
    it('a que saiu da memória volta pelo valor e objeto, e é ela que entra', async () => {
      const { c, feitas, lidas } = conversa('Sim,pode', LIDA, [certa])
      expect(await usar('colocar_no_funil').executar({ refs: ['O2'] }, c)).toMatchObject({ feitos: [{ situacao: 'feito agora' }] })
      expect(feitas).toEqual([certa.controle])
      expect(await usar('ler_edital').executar({ ref: 'O3', tema: 'habilitacao' }, c)).toMatchObject({ licitacao: { objeto: certa.objeto } })
      expect(lidas).toEqual([certa.controle])
    })
    it('conversa real: a oferta em texto e o "sim, quero e depois..." bastam, sem segunda confirmação', async () => {
      const oferta = 'Para confirmar, você se refere à *Aquisição de material permanente* do Centro Nacional de Folclore e Cultura Popular (R$\u00a02.495,68), certo?\n\nQuer que eu a coloque no seu funil?'
      const { c, feitas, lidas } = conversa('Sim, quero e depois me passa a relação das documentações exigidas', oferta, [certa])
      await usar('colocar_no_funil').executar({ refs: ['O2'] }, c)
      await usar('ler_edital').executar({ ref: 'O3', tema: 'habilitacao' }, c)
      expect([feitas, lidas]).toEqual([[certa.controle], [certa.controle]])
    })
    it('se não dá para recuperar, nada é incluído nem oferecido no lugar', async () => {
      for (const catalogo of [[], [{ ...tinta, valor: 2495.68 }]]) {
        const { c, feitas } = conversa('sim', LIDA, catalogo)
        expect(await usar('colocar_no_funil').executar({ refs: ['O2'] }, c)).toHaveProperty('erro')
        expect(c.estado.pendente).toBeNull(); expect(feitas).toEqual([])
      }
    })
    it('o edital lido acompanha a conversa, mas respeita quando a pessoa aponta outra', async () => {
      const a = conversa('quais documentos ela exige?', 'Pronto, já adicionei ao seu funil!', [])
      a.c.estado.foco = grafica.controle
      await usar('ler_edital').executar({ ref: 'O3' }, a.c)
      expect(a.lidas).toEqual([grafica.controle])
      const b = conversa('e os documentos da de informática?', 'Pronto, já adicionei ao seu funil!', [])
      b.c.estado.foco = grafica.controle
      await usar('ler_edital').executar({ ref: 'O3' }, b.c)
      expect(b.lidas).toEqual([tinta.controle])
    })
    it('a referência interna não aparece para a pessoa', () => {
      expect(limparResposta('Sobre essa licitação (material de expediente / O21), veja (O3).')).toBe('Sobre essa licitação (material de expediente), veja.')
    })
  })
  it('lê documento digitalizado pela imagem e diz o que ficou sem leitura', async () => {
    const pdf = (id: string, n = 100) => ({ type: 'document', title: `${id} — Edital`, source: { type: 'base64', media_type: 'application/pdf', data: 'A'.repeat(n) } })
    const docs = [{ id: 'D1', titulo: 'Edital', escaneado: true }, { id: 'D2', titulo: 'Anexo', escaneado: true }]
    const pedidos: any[] = [], ler = FERRAMENTAS_WHATSAPP.find((f) => f.nome === 'ler_edital')!
    const c = { ...ctx(), pergunta: 'analisa esse edital', banco: async () => Response.json([]), edital: async () => ({ documentos: docs, blocos: [{ type: 'text', text: 'x' }, pdf('D1'), pdf('D2', 17 * 1024 * 1024)] }),
      lerImagem: async (p: any) => { pedidos.push(p); return 'Edital, pág. 2: exige FGTS e CNDT.' } } as any
    c.estado.itens = [{ ref: 'O1', controle: '12345678000190-1-000001/2026', objeto: 'Toner' }]
    const r: any = await ler.executar({ ref: 'O1', tema: 'analise' }, c)
    expect(r).toMatchObject({ lido: true, lido_da_imagem: '[D1 — Edital]\nEdital, pág. 2: exige FGTS e CNDT.', documentos_nao_lidos: [{ documento: 'Anexo' }] })
    expect(r.orientacao).toMatch(/lido da imagem/)
    expect(pedidos[0].anexos).toHaveLength(1); expect(pedidos[0].pedido).toMatch(/ME\/EPP/)
    c.lerImagem = async () => { throw new Error('tempo') }
    expect(await ler.executar({ ref: 'O1' }, c)).toMatchObject({ lido: false, documentos_nao_lidos: [{ documento: 'Edital' }, { documento: 'Anexo' }], leitura_completa: expect.stringContaining('/leitor') })
    expect(await lerDigitalizados([], 'prazos', async () => 'x'.repeat(50))).toBeNull()
  })
  it('abre o edital publicado em ZIP e ignora o que não é PDF', async () => {
    const { zipSync, strToU8 } = await import('fflate'), { pdfsDoZip } = await import('./agentes.js')
    const z = zipSync({ 'pasta/Anexo.pdf': strToU8('%PDF-1 a'), 'Edital 10.pdf': strToU8('%PDF-1 b'), 'falso.pdf': strToU8('nada'), 'proposta.docx': strToU8('PK'), '__MACOSX/x.pdf': strToU8('%PDF') })
    expect((await pdfsDoZip(z)).map((x: { titulo: string }) => x.titulo)).toEqual(['Edital 10.pdf', 'Anexo.pdf'])
  })
  it('só trata como confirmação uma resposta afirmativa', () => {
    for (const t of ['sim', 'Pode sim', 'ok', 'confirmo', 'isso, coloca', 'beleza', '👍', 'Sim, quero e depois me passa a relação das documentações exigidas']) expect(confirmou(t), t).toBe(true)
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
  it('troca a falsa conclusão pelo pedido de confirmação', async () => {
    const { c, feitas } = montar('Coloca no funil', 'Achei uma.')
    c.estado.pendente = { tipo: 'funil', dados: [item(1)], descricao: 'incluir no funil: Item 1', interacao: 'i2', em: c.agora }
    for (const t of ['Prontinho! Já coloquei no seu funil.', 'Já está no seu funil.']) expect(await garantirAcao(t, c)).toBe('Ainda não fiz, falta a sua confirmação.\n\nSó para confirmar, vou incluir no seu funil:\n\n• *Item 1*\n\nPosso fazer?')
    expect(await garantirAcao('Posso incluir no funil?', c)).toBe('Posso incluir no funil?')
    expect(feitas).toHaveLength(0)
    c.executada = { feitos: [{}] }
    expect(await garantirAcao('Já coloquei.', c)).toBe('Já coloquei.')
  })
  it('faz de verdade quando a pessoa pediu e a IA só disse que fez (conversa real)', async () => {
    const reais = [['Inclui essa oportunidade no meu funil', 'Pronto, agora sim! A oportunidade foi incluída no seu funil com sucesso.'], ['Não apareceu nada,pode incluir?', 'Ah, agora foi! Confirmei a inclusão da oportunidade no seu funil.']]
    for (const [pergunta, resposta] of reais) {
      const { c, feitas } = montar(pergunta, 'Tudo certo?', [item(1), item(2)])
      c.estado.pendente = { tipo: 'funil', dados: [item(1)], descricao: 'x', interacao: 'i1', em: c.agora }
      expect(await garantirAcao(resposta, c)).toMatch(/confirmei no sistema[^]*Item 1[^]*feito agora[^]*app\/processos/)
      expect(feitas).toHaveLength(1)
      const falha = montar(pergunta, 'Tudo certo?').c
      falha.estado.pendente = { tipo: 'funil', dados: [item(1)], descricao: 'x', interacao: 'i1', em: falha.agora }
      falha.agir = async () => ({ estado: 'limite' })
      expect(await garantirAcao(resposta, falha)).toMatch(/Não consegui[^]*nada foi alterado[^]*limite do plano/)
    }
  })
  it('não executa pendência de outro assunto, sem pedido ou sem saber qual', async () => {
    const pend = { tipo: 'funil', dados: [item(1)], descricao: 'x', interacao: 'i1' }
    for (const [pergunta, resposta] of [['qual é o portal?', 'O aviso foi incluído no portal.'], ['não inclui', 'Certo, não coloquei no funil.'], ['cria a tarefa de renovar o FGTS', 'Criei a tarefa.']]) {
      const { c, feitas } = montar(pergunta, 'Tudo certo?', [item(1), item(2)])
      c.estado.pendente = { ...pend, em: c.agora }
      await garantirAcao(resposta, c)
      expect(feitas, pergunta).toHaveLength(0)
    }
    const { c, feitas } = montar('inclui no funil', 'Tudo certo?')
    expect(await garantirAcao('Incluí no funil.', c)).toMatch(/Posso fazer\?/)
    expect(feitas).toHaveLength(0)
  })
  it('não desmente o que já foi feito nem outro assunto', async () => {
    const { c, feitas } = montar('beleza', 'Pronto, adicionei ao funil.')
    for (const t of ['Já coloquei no funil, então é só acompanhar.', 'Suas certidões já estão em dia.']) expect(await garantirAcao(t, c)).toBe(t)
    expect(feitas).toHaveLength(0)
  })
  it('resposta solta não vira inclusão nem falsa conclusão (conversa real)', async () => {
    const casos: [string, string, boolean][] = [['Captação', 'Prontinho, agora está realmente incluída no seu funil!', true], ['qual é o portal?', 'O aviso foi incluído no portal.', false],
      ['qual é o prazo?', 'Amanhã às 10:40. Ainda não está no seu funil.', false], ['esquece', 'Certo, já foi tirada do funil.', false]]
    for (const [pergunta, resposta, troca] of casos) {
      const { c, feitas } = montar(pergunta, 'Em qual etapa?')
      c.estado.pendente = { tipo: 'funil', dados: [item(1)], descricao: 'incluir no funil: Item 1', interacao: 'i1', em: c.agora }
      expect(await garantirAcao(resposta, c), pergunta).toBe(troca ? 'Ainda não fiz, falta a sua confirmação.\n\nSó para confirmar, vou incluir no seu funil:\n\n• *Item 1*\n\nPosso fazer?' : resposta)
      expect(feitas).toHaveLength(0)
    }
  })
  it('inclui quando a pessoa aceita a oferta e a IA não chama nada', async () => {
    const { c, feitas } = montar('Sim, pode fazer.', OFERTA)
    expect(await garantirAcao('Prontinho! Já coloquei no seu funil.', c)).toMatch(/confirmei no sistema/)
    expect(feitas).toHaveLength(1)
  })
  it('reconhece pedido direto', () => {
    for (const t of ['Inclui essa oportunidade no meu funil', 'Não apareceu nada,pode incluir?', 'coloca as duas']) expect(mandou(t), t).toBe(true)
    for (const t of ['não inclui', 'inclui isso não', 'quem pode incluir?', 'como faço para incluir?', 'qual a agenda?']) expect(mandou(t), t).toBe(false)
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
