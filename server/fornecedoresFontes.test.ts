import { afterEach, describe, expect, it, vi } from 'vitest'
import { FONTES, cambioPtax, classificar, conferirLink, extrairJson, interpretarSemIA, linksExternos, normalizarWeb, pesquisarWeb } from './fornecedoresFontes.js'
import { atenderFornecedores, recursoLiberado } from './fornecedoresIA.js'
import { limparProtecoes } from './protecao.js'

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })
const ORG = '33333333-3333-3333-3333-333333333333'
const USER = '11111111-1111-1111-1111-111111111111'
afterEach(() => { limparProtecoes(); vi.unstubAllEnvs() })

const respostaGemini = (fornecedores: unknown[], extra: Record<string, unknown> = {}) => json({
  candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify({ fornecedores, mensagem_cotacao_en: 'Dear supplier, please quote 500 fans.' }) + '\n```' }] },
    groundingMetadata: { webSearchQueries: ['ventilador industrial 60 cm fabricante'], groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/redirect/1', title: 'ventisol.com.br' } }, { web: { uri: 'https://www.alibaba.com/product/123', title: 'Foshan Fan' } }] }, ...extra }],
  usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 900 },
})
const FABRICANTE = { nome: 'Ventisol', razao_social: 'Ventisol da Amazônia', cnpj: '05.354.734/0001-03', pais: 'Brasil', site: 'https://www.ventisol.com.br', telefone: null, email: 'vendas@ventisol.com.br', tipo: 'fabricante', produtos: ['ventilador industrial 60 cm'], preco: null, moeda: null, moq: null, exporta_brasil: null, certificacoes: ['INMETRO'], fonte_url: 'https://www.ventisol.com.br/industrial', compatibilidade: 90, justificativa: 'Fabrica ventilador de 60 cm 220 V.' }
const CHINES = { nome: 'Foshan Fan Co.', cnpj: null, id_estrangeiro: null, pais: 'China', site: 'https://foshanfan.en.alibaba.com', tipo: 'fabricante', preco: '12.50', moeda: 'usd', moq: 300, exporta_brasil: true, certificacoes: [], fonte_url: 'https://www.alibaba.com/product/123', compatibilidade: 80, justificativa: 'Industrial fan 24 inch 220V.' }

describe('fontes de fornecedores', () => {
  it('declara cada fonte como integrada ou só link, sem fingir integração', () => {
    expect(FONTES.filter((f) => f.tipo === 'integrada').map((f) => f.id)).toEqual(['governo', 'receita', 'web'])
    const links = linksExternos({ pt: 'ventilador industrial 60 cm', en: 'industrial fan 24 inch', zh: '工业风扇' }, 'internacional')
    expect(links.map((l) => l.fonte)).toEqual(['alibaba', 'made_in_china', 'global_sources', 'dhgate', 'indiamart', '1688', 'aliexpress', 'europages', 'google_global'])
    expect(links.find((l) => l.fonte === 'alibaba')?.url).toBe('https://www.alibaba.com/trade/search?SearchText=industrial+fan+24+inch')
    expect(links.find((l) => l.fonte === '1688')?.url).toContain(encodeURIComponent('工业风扇'))
    expect(links.every((l) => l.motivo)).toBe(true)
    expect(linksExternos({ pt: 'papel A4' }, 'nacional').map((l) => l.fonte)).toEqual(['mercadolivre', 'google_br'])
    // Sem tradução, o link internacional avisa que usa o termo em português.
    expect(linksExternos({ pt: 'papel A4' }, 'internacional')[0].traduzido).toBe(false)
  })

  it('interpreta sem IA: quantidade, escopo internacional e "sem histórico"', () => {
    const i = interpretarSemIA('Preciso de 500 ventiladores industriais de 60 cm, 220 V, de fornecedores chineses que nunca participaram de licitações')
    expect(i).toMatchObject({ quantidade: 500, escopo: 'internacional', sem_historico: true, com_ia: false })
  })

  it('tira o JSON da resposta e normaliza o fornecedor sem inventar dados', () => {
    expect(extrairJson('texto antes ```json\n{"a":1}\n``` depois')).toEqual({ a: 1 })
    expect(extrairJson('sem json')).toBeNull()
    const f = normalizarWeb(CHINES, { fontesGrounding: ['https://alibaba.com'] })!
    expect(f).toMatchObject({ nacional: false, preco: 12.5, moeda: 'USD', moq: 300, telefone: null, email: null, fonte_na_busca: true })
    expect(f.verificacao).toMatchObject({ preco: 'declarado', compatibilidade: 'estimado', link: 'nao_verificado' })
    expect(normalizarWeb({ ...FABRICANTE, site: 'javascript:alert(1)', email: 'não informado' })).toMatchObject({ site: null, email: null, cnpj: '05354734000103' })
    expect(normalizarWeb({ nome: '' })).toBeNull()
  })

  it('classifica com motivo por critério e não pune a falta de histórico em licitações', () => {
    const base = { ...normalizarWeb(FABRICANTE)!, cnpj_verificado: true, link: { status: 'ok' } }
    const sem = classificar({ ...base, historico_governo: false }, { quantidade: 500, uf: 'AM' })
    const com = classificar({ ...base, historico_governo: true }, { quantidade: 500, uf: 'AM' })
    expect(sem.nota).toBeGreaterThanOrEqual(70)
    expect(Math.abs(com.nota - sem.nota)).toBeLessThanOrEqual(5)
    expect(sem.criterios.find((c) => c.criterio.startsWith('Histórico'))?.motivo).toContain('não penaliza')
    expect(sem.criterios.every((c) => c.motivo && c.pontos <= c.max)).toBe(true)
  })

  it('pesquisa na internet pelo Gemini com a busca do Google e guarda por 6 horas', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('generativelanguage.googleapis.com')
      // Lista de modelos da chave (sem tokens), consultada antes de escolher a ordem de tentativa.
      if (url.includes('/models?')) return json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] })
      expect(JSON.parse(String(init!.body)).tools).toEqual([{ google_search: {} }])
      return respostaGemini([FABRICANTE, CHINES, { ...FABRICANTE, nome: 'Ventisol repetida' }])
    })
    const args = { ia: { provedor: 'google', chave: 'k', modelo: 'gemini-2.5-flash' }, interpretacao: interpretarSemIA('ventilador industrial 60 cm 220 V'), escopo: 'ambos', modo: 'inteligente', uf: 'SP', pedido: '', fetcher: fetcher as unknown as typeof fetch }
    const r = await pesquisarWeb(args)
    expect(r.fornecedores.map((f) => f.nome)).toEqual(['Ventisol', 'Foshan Fan Co.']) // repetida pelo CNPJ sai
    expect(r.fontes).toEqual(['https://www.alibaba.com/product/123', 'https://ventisol.com.br'])
    expect(r.mensagem_cotacao_en).toContain('quote')
    await pesquisarWeb(args)
    expect(fetcher.mock.calls.filter(([u]) => !String(u).includes('/models?'))).toHaveLength(1)
  })

  it('rejeita Gemini HTTP 200 sem evidência de execução da pesquisa', async () => {
    const fetcher = vi.fn(async () => respostaGemini([FABRICANTE], { groundingMetadata: undefined }))
    await expect(pesquisarWeb({ ia: { provedor: 'google', chave: 'sem-grounding', modelo: 'gemini-2.5-flash' }, interpretacao: interpretarSemIA('ventilador'), escopo: 'nacional', modo: 'nacionais', uf: null, pedido: '', fetcher: fetcher as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 502 })
    expect(fetcher.mock.calls).toHaveLength(2) // lista de modelos e uma geração; sem nova chamada paga
  })

  it('ignora fornecedor não fundamentado e aplica o escopo nacional', async () => {
    const fetcher = vi.fn(async () => respostaGemini([FABRICANTE, CHINES, { nome: 'Sem página', pais: 'Brasil', site: 'https://nao-citada.test' }]))
    const r = await pesquisarWeb({ ia: { provedor: 'google', chave: 'escopo', modelo: 'gemini-2.5-flash' }, interpretacao: interpretarSemIA('ventilador nacional'), escopo: 'nacional', modo: 'nacionais', uf: null, pedido: '', fetcher: fetcher as unknown as typeof fetch })
    expect(r.fornecedores.map((f) => f.nome)).toEqual(['Ventisol'])
  })

  it('não confunde domínio compartilhado ou outra página com a fonte do fornecedor', async () => {
    const fetcher = vi.fn(async () => respostaGemini([CHINES, FABRICANTE], {
      groundingMetadata: { webSearchQueries: ['ventiladores'], groundingChunks: [
        { web: { uri: 'https://vertexaisearch.cloud.google.com/redirect/2', title: 'alibaba.com' } },
        { web: { uri: 'https://www.ventisol.com.br/contato', title: 'Contato' } },
      ] },
    }))
    await expect(pesquisarWeb({ ia: { provedor: 'google', chave: 'fonte-inexata', modelo: 'gemini-2.5-flash' }, interpretacao: interpretarSemIA('ventilador'), escopo: 'ambos', modo: 'inteligente', uf: null, pedido: '', fetcher: fetcher as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 502 })
  })

  it('Claude HTTP 200 distingue recusa interna de consulta bem-sucedida sem resultado', async () => {
    const resposta = (content: unknown) => ({ content: [{ type: 'web_search_tool_result', content }, { type: 'text', text: '{"fornecedores":[]}' }] })
    const criar = (content: unknown) => ({ messages: { create: vi.fn(async () => resposta(content)) } })
    const args = { ia: { provedor: 'anthropic', chave: 'fixture', modelo: 'fixture' }, interpretacao: interpretarSemIA('item sem resultado'), escopo: 'nacional', modo: 'nacionais', uf: null, pedido: '' }
    await expect(pesquisarWeb({ ...args, sdk: criar({ type: 'web_search_tool_result_error', error_code: 'too_many_requests' }) as never }))
      .rejects.toMatchObject({ status: 429 })
    await expect(pesquisarWeb({ ...args, sdk: criar([]) as never })).resolves.toMatchObject({ fornecedores: [], fontes: [] })
  })

  it('IA sem pesquisa na internet (ChatGPT) vira limitação informada', async () => {
    await expect(pesquisarWeb({ ia: { provedor: 'openai', chave: 'k', modelo: 'gpt-5' }, interpretacao: interpretarSemIA('papel'), escopo: 'nacional', modo: 'nacionais', uf: null, pedido: '', fetcher: vi.fn() as unknown as typeof fetch, sdk: false as never }))
      .rejects.toMatchObject({ status: 501 })
  })

  it('confere links: ok, protegido contra robôs e fora do ar', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('ok.com')) return new Response('', { status: 200 })
      if (url.includes('robo.com')) return new Response('', { status: init?.method === 'HEAD' ? 405 : 403 })
      throw new Error('ENOTFOUND')
    }) as unknown as typeof fetch
    expect((await conferirLink('https://ok.com', fetcher)).status).toBe('ok')
    expect((await conferirLink('https://robo.com', fetcher)).status).toBe('protegido')
    expect((await conferirLink('https://fora.com', fetcher)).status).toBe('falhou')
    expect((await conferirLink('ftp://x', fetcher)).status).toBe('invalido')
  })

  it('câmbio pela PTAX de fechamento do Banco Central', async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("'USD'")) return json({ value: [{ cotacaoVenda: 5.7, dataHoraCotacao: '2026-12-17 10:00', tipoBoletim: 'Abertura' }, { cotacaoVenda: 5.73, dataHoraCotacao: '2026-12-17 13:10', tipoBoletim: 'Fechamento' }] })
      return json({}, 500)
    }) as unknown as typeof fetch
    const c = await cambioPtax(fetcher, new Date('2026-12-18T12:00:00Z'))
    expect(c.cotacoes).toEqual({ USD: { venda: 5.73, data: '2026-12-17' } })
    expect(c.fonte).toContain('Banco Central')
  })

  it('recursos: pesquisa na internet só com liberação explícita; internacional segue liberado sem cadastro', () => {
    expect(recursoLiberado({}, 'recurso-fornecedores-web', true)).toBe(false)
    expect(recursoLiberado({ 'recurso-fornecedores-web': 'liberado' }, 'recurso-fornecedores-web', true)).toBe(true)
    expect(recursoLiberado({}, 'recurso-fornecedores-internacional')).toBe(true)
    expect(recursoLiberado({ 'recurso-fornecedores-internacional': 'oculto' }, 'recurso-fornecedores-internacional')).toBe(false)
  })
})

describe('rota: pesquisa multifonte', () => {
  const res = () => { const r = { status: vi.fn(), json: vi.fn(), setHeader: vi.fn() }; r.status.mockReturnValue(r); return r }
  function ambiente({ recente = null as unknown, painelOk = true, falhaWeb = false } = {}) {
    const gravados: { url: string; metodo: string; corpo: unknown }[] = []
    const banco = vi.fn(async (caminho: string, opcoes: { metodo?: string; corpo?: unknown } = {}) => {
      const metodo = opcoes.metodo ?? 'GET'
      gravados.push({ url: caminho, metodo, corpo: opcoes.corpo })
      if (caminho.startsWith('ia_fornecedores_buscas?org_id')) return json(recente ? [recente] : [])
      if (caminho === 'rpc/ia_limite_e_uso') return json({ limite: 10, usadas: 2 })
      if (caminho.startsWith('ia_uso?select')) return json([{ id: 9 }])
      if (caminho.startsWith('ia_fornecedores_buscas?select')) return json([{ id: 'b2', ...(opcoes.corpo as object) }])
      return json(null)
    })
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('generativelanguage')) {
        if (falhaWeb) return json({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for model gemini-2.5-flash, limit: 0; apikey=PRIVATE_TEST_VALUE; https://generativelanguage.googleapis.com/private' } }, 429)
        return respostaGemini([FABRICANTE, CHINES])
      }
      if (url.includes('brasilapi.com.br/api/cnpj/v1/05354734000103')) return json({ descricao_situacao_cadastral: 'ATIVA', uf: 'AM', municipio: 'MANAUS', cnae_fiscal: 2751100, ddd_telefone_1: '9233334444', porte: 'DEMAIS' })
      if (url.includes('olinda.bcb.gov.br')) return json({ value: [{ cotacaoVenda: 5.8, dataHoraCotacao: '2026-12-17 13:10', tipoBoletim: 'Fechamento' }] })
      if (url.includes('dadosabertos.compras.gov.br')) return painelOk ? json({ resultado: [] }) : json({}, 500)
      if (url.startsWith('https://www.ventisol') || url.includes('alibaba.com')) return new Response('', { status: 200 })
      return json({}, 404)
    })
    return { banco, fetcher, gravados }
  }
  const chamar = (amb: ReturnType<typeof ambiente>, body: unknown, extra: Record<string, unknown> = {}) => {
    const r = res()
    return atenderFornecedores({ req: { method: 'POST', body, query: {} }, res: r, org: ORG, usuario: USER, banco: amb.banco, comoUsuario: amb.banco, env: {}, cliente: null, modelo: { modelo: 'claude-haiku-5-5', entrada: 0, saida: 0 },
      propria: { provedor: 'google', chave: 'k', modelo: 'gemini-2.5-flash' }, fetcher: amb.fetcher, excedeuLimite: () => false, recursos: { 'recurso-fornecedores-web': 'liberado' }, ...extra }).then(() => r)
  }

  it('linguagem natural sem item do catálogo: internet + Receita + links, com verificação e câmbio', async () => {
    const amb = ambiente()
    const r = await chamar(amb, { modo: 'inteligente', consulta: 'Preciso de 500 ventiladores industriais de 60 cm, com tensão de 220 V', uf: 'SP' })
    expect(r.status).toHaveBeenCalledWith(200)
    const res2 = r.json.mock.calls[0][0].busca.resultado
    expect(res2.versao).toBe(2)
    const ventisol = res2.externos.find((f: { nome: string }) => f.nome === 'Ventisol')
    expect(ventisol).toMatchObject({ cnpj_verificado: true, uf: 'AM', verificacao: { cadastro: 'verificado', link: 'verificado' }, historico_governo: false })
    const chines = res2.externos.find((f: { nome: string }) => f.nome === 'Foshan Fan Co.')
    expect(chines).toMatchObject({ preco_brl: 72.5, cambio_usado: { moeda: 'USD', taxa: 5.8 } })
    expect(res2.externos.every((f: { classificacao: { nota: number; criterios: unknown[] } }) => f.classificacao.nota > 0 && f.classificacao.criterios.length === 8)).toBe(true)
    expect(res2.fontes.map((f: { id: string; status: string }) => `${f.id}:${f.status}`)).toEqual(expect.arrayContaining(['governo:nao_aplicavel', 'web:consultada', 'receita:consultada']))
    expect(res2.links.length).toBeGreaterThan(2)
    expect(amb.gravados.some((g) => g.metodo === 'POST' && g.url.startsWith('ia_fornecedores_buscas'))).toBe(true)
    expect(r.json.mock.calls[0][0].uso.usadas).toBe(3)
  })

  it('falha da pesquisa web mantém resultados oficiais e nunca persiste ou devolve diagnóstico do provedor', async () => {
    const amb = ambiente({ falhaWeb: true })
    const w = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const r = await chamar(amb, { modo: 'inteligente', consulta: 'ventilador urgente sem chave', itens: [{ tipo: 'M', codigo: 987654, descricao: 'Ventilador' }] })
      expect(r.status).toHaveBeenCalledWith(200)
      const resultado = r.json.mock.calls[0][0].busca.resultado
      expect(resultado.fontes).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'governo', status: 'consultada', nome: 'Painel de Preços (Compras.gov.br)' }),
        expect.objectContaining({ id: 'web', status: 'falhou', nome: 'Pesquisa na internet', detalhe: expect.stringContaining('Não foi possível consultar') }),
      ]))
      expect(resultado.links.length).toBeGreaterThan(0)
      const gravada = amb.gravados.find(g => g.metodo === 'POST' && g.url.startsWith('ia_fornecedores_buscas'))?.corpo
      expect(JSON.stringify([gravada, resultado, w.mock.calls])).not.toMatch(/gemini|claude|PRIVATE_TEST_VALUE|googleapis|faturamento|quota exceeded/i)
      expect(w).toHaveBeenCalledWith('[fornecedores] fonte indisponível', { fonte: 'web', categoria: 'limite' })
    } finally { w.mockRestore() }
  })

  it('falha sem nenhuma fonte útil retorna falha neutra e estorna a reserva', async () => {
    const amb = ambiente({ falhaWeb: true })
    const w = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const r = await chamar(amb, { modo: 'cnpj', consulta: 'Empresa inexistente fictícia' })
      expect(r.status).toHaveBeenCalledWith(502)
      expect(r.json.mock.calls[0][0]).toEqual({ error: 'Não foi possível buscar fornecedores agora. Tente novamente em instantes.' })
      expect(amb.gravados.some(g => g.metodo === 'DELETE' && g.url === 'ia_uso?id=eq.9')).toBe(true)
      expect(amb.gravados.some(g => g.metodo === 'POST' && g.url.startsWith('ia_fornecedores_buscas'))).toBe(false)
    } finally { w.mockRestore() }
  })

  it('sem a pesquisa na internet liberada: informa a fonte como não liberada e entrega os links', async () => {
    const amb = ambiente()
    const r = await chamar(amb, { modo: 'nacionais', consulta: 'cadeira escolar' }, { recursos: {} })
    const res2 = r.json.mock.calls[0][0].busca.resultado
    expect(res2.fontes.find((f: { id: string }) => f.id === 'web')).toMatchObject({ status: 'nao_liberada' })
    expect(res2.externos).toEqual([])
    expect(res2.links.map((l: { fonte: string }) => l.fonte)).toEqual(['mercadolivre', 'google_br'])
    expect(amb.fetcher.mock.calls.some(([u]) => String(u).includes('generativelanguage'))).toBe(false)
  })

  it('mostra fonte sem evidência como indisponível e não debita só atalhos', async () => {
    const w = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const amb = ambiente()
      amb.fetcher.mockImplementation(async () => respostaGemini([FABRICANTE], { groundingMetadata: undefined }))
      const r = await chamar(amb, { modo: 'nacionais', consulta: 'produto com pesquisa não confirmada' })
      expect(r.status).toHaveBeenCalledWith(200)
      const resposta = r.json.mock.calls[0][0]
      expect(resposta.uso.usadas).toBe(2)
      expect(resposta.busca.resultado.externos).toEqual([])
      expect(resposta.busca.resultado.links.length).toBeGreaterThan(0)
      expect(resposta.busca.resultado.fontes).toContainEqual(expect.objectContaining({ id: 'web', status: 'falhou' }))
      expect(amb.gravados.some(g => g.metodo === 'DELETE' && g.url === 'ia_uso?id=eq.9')).toBe(true)
    } finally { w.mockRestore() }
  })

  it('internacional bloqueado no master é recusado no servidor', async () => {
    const amb = ambiente()
    const r = await chamar(amb, { modo: 'importacao', consulta: 'fan' }, { recursos: { 'recurso-fornecedores-internacional': 'oculto' } })
    expect(r.status).toHaveBeenCalledWith(403)
    expect(amb.banco).not.toHaveBeenCalledWith('rpc/ia_limite_e_uso', expect.anything())
  })

  it('mesma pesquisa em 24 h volta do histórico sem contar no limite', async () => {
    const primeira = ambiente()
    const web = { 'recurso-fornecedores-web': 'liberado' }
    const r1 = await chamar(primeira, { modo: 'nacionais', consulta: 'cadeira escolar' }, { recursos: web })
    const guardada = r1.json.mock.calls[0][0].busca
    guardada.modelo = 'modelo-secreto-fixture'
    const legado = guardada.resultado.fontes.find(f => f.id === 'web')
    legado.nome = 'Internet (Gemini + Google Search)'
    legado.detalhe = 'Quota excedida; PRIVATE_TEST_VALUE'
    const amb = ambiente({ recente: guardada })
    const r = await chamar(amb, { modo: 'nacionais', consulta: 'Cadeira escolar' }, { recursos: web })
    expect(r.json.mock.calls[0][0]).toMatchObject({ cache: true })
    expect(r.json.mock.calls[0][0].busca.resultado.fontes.find(f => f.id === 'web')).toMatchObject({ nome: 'Pesquisa na internet', status: 'consultada' })
    expect(JSON.stringify(r.json.mock.calls[0][0])).not.toMatch(/Gemini|PRIVATE_TEST_VALUE|modelo-secreto-fixture/)
    expect(amb.banco).not.toHaveBeenCalledWith('rpc/ia_limite_e_uso', expect.anything())
  })

  it('busca com fonte não liberada ou que falhou não é reaproveitada: repetir pesquisa de novo', async () => {
    const primeira = ambiente()
    const r1 = await chamar(primeira, { modo: 'nacionais', consulta: 'cadeira escolar' }, { recursos: {} })
    const guardada = r1.json.mock.calls[0][0].busca
    expect(guardada.resultado.fontes.some((f: { status: string }) => f.status === 'nao_liberada')).toBe(true)
    const amb = ambiente({ recente: guardada })
    const r = await chamar(amb, { modo: 'nacionais', consulta: 'Cadeira escolar' }, { recursos: { 'recurso-fornecedores-web': 'liberado' } })
    expect(r.json.mock.calls[0][0].cache).toBeUndefined()
    expect(r.json.mock.calls[0][0].busca.resultado.fontes.find((f: { id: string }) => f.id === 'web')?.status).toBe('consultada')
  })

  it('"sem histórico": tira quem já vendeu ao governo', async () => {
    const amb = ambiente()
    amb.fetcher.mockImplementation(async (url: string) => {
      if (url.includes('generativelanguage')) return respostaGemini([FABRICANTE])
      if (url.includes('dadosabertos.compras.gov.br')) return json({ resultado: [{ niFornecedor: '05354734000103', nomeFornecedor: 'VENTISOL', precoUnitario: 300, quantidade: 10, dataResultado: '2026-10-01', estado: 'SP', idCompraItem: '1' }] })
      if (url.includes('brasilapi')) return json({ descricao_situacao_cadastral: 'ATIVA', uf: 'AM' })
      return new Response('', { status: 200 })
    })
    const r = await chamar(amb, { modo: 'sem_historico', consulta: 'ventilador industrial', itens: [{ tipo: 'M', codigo: 123, exato: true, descricao: 'Ventilador' }] })
    const res2 = r.json.mock.calls[0][0].busca.resultado
    expect(res2.fornecedores.map((f: { cnpj: string }) => f.cnpj)).toEqual(['05354734000103'])
    expect(res2.externos).toEqual([])
  })

  it('fonte do governo fora do ar com internet respondendo: entrega o que tem e informa a falha', async () => {
    const amb = ambiente({ painelOk: false })
    const r = await chamar(amb, { modo: 'inteligente', consulta: 'ventilador', itens: [{ tipo: 'M', codigo: 123, exato: true, descricao: 'Ventilador' }] })
    expect(r.status).toHaveBeenCalledWith(200)
    const res2 = r.json.mock.calls[0][0].busca.resultado
    expect(res2.fontes.find((f: { id: string }) => f.id === 'governo')).toMatchObject({ status: 'falhou' })
    expect(res2.externos.length).toBe(2)
  })

  it('GET acao=cambio devolve a PTAX', async () => {
    const amb = ambiente()
    const r = res()
    await atenderFornecedores({ req: { method: 'GET', query: { acao: 'cambio' } }, res: r, org: ORG, usuario: USER, banco: amb.banco, comoUsuario: amb.banco, env: {}, fetcher: amb.fetcher, excedeuLimite: () => false })
    expect(r.status).toHaveBeenCalledWith(200)
    expect(r.json.mock.calls[0][0].cotacoes.USD.venda).toBe(5.8)
  })
})
