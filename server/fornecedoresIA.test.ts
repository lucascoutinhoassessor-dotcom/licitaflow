import { afterEach, describe, expect, it, vi } from 'vitest'
import { agregarFornecedores, combinarAvaliacao, ESQUEMA_FORNECEDORES, lerItens, montarPedidoFornecedores, papelPeloCnae } from './fornecedoresIA.js'
import { criarHandler } from './agentes.js'
import { limparProtecoes } from './protecao.js'

const ORG = '33333333-3333-3333-3333-333333333333'
const USER = '11111111-1111-1111-1111-111111111111'
const PROC = '44444444-4444-4444-4444-444444444444'
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })
const resposta = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })
const linha = (cnpj: string, preco: number, extra: Record<string, unknown> = {}) => ({ cnpj, fornecedor: `EMPRESA ${cnpj.slice(0, 2)}`, preco, quantidade: 10, data: '2026-10-01', uf: 'SP', marca: 'CHAMEX', ...extra })

describe('fornecedores: dados', () => {
  it('aceita só itens com código do catálogo, sem repetir, até 15', () => {
    const itens = lerItens([
      { tipo: 'M', codigo: 461776, exato: true, descricao: 'Papel A4', quantidade: 100, unidade: 'RESMA' },
      { tipo: 'M', codigo: 461776, exato: true, descricao: 'Repetido' },
      { tipo: 'X', codigo: 1, descricao: 'tipo inválido' },
      { tipo: 'S', codigo: 'abc', descricao: 'código inválido' },
      { tipo: 'S', codigo: 3840, descricao: 'Limpeza predial' },
      ...Array.from({ length: 20 }, (_, k) => ({ tipo: 'M', codigo: 1000 + k, descricao: `Item ${k}` })),
    ])
    expect(itens[0]).toMatchObject({ tipo: 'M', codigo: 461776, exato: true, quantidade: 100 })
    expect(itens[1]).toMatchObject({ tipo: 'S', codigo: 3840, exato: true })
    expect(itens).toHaveLength(15)
  })

  it('dá mais nota a quem atende mais itens, vende mais, recente, na UF de entrega e com preço bom', () => {
    const itens = lerItens([{ tipo: 'M', codigo: 1, descricao: 'A' }, { tipo: 'M', codigo: 2, descricao: 'B' }])
    const lista = agregarFornecedores(itens, [
      [linha('11111111000111', 10), linha('11111111000111', 10), linha('22222222000122', 14, { uf: 'BA', data: '2025-01-01' }), linha('34477874000156', 9)],
      [linha('11111111000111', 20), linha('33333333000133', 20)],
    ], { uf: 'SP', hoje: new Date('2026-12-06') })
    expect(lista.map((f) => f.cnpj)).toEqual(['11111111000111', '33333333000133', '22222222000122'])
    expect(lista[0]).toMatchObject({ itens: [0, 1], vendas: 3, vendeu_na_uf: true, marcas: ['CHAMEX'] })
    expect(lista[2].vendeu_na_uf).toBe(false)
    expect(lista.some((f) => f.cnpj === '34477874000156')).toBe(false) // empresa bloqueada nunca aparece
  })

  it('deduz o papel pela atividade principal', () => {
    expect(papelPeloCnae('1731100')).toBe('fabricante')
    expect(papelPeloCnae('4647801')).toBe('distribuidor')
    expect(papelPeloCnae('4761003')).toBe('revenda')
    expect(papelPeloCnae('8121400')).toBe('prestador')
    expect(papelPeloCnae(null)).toBe('indefinido')
  })

  it('combina a nota calculada com a da IA e tira os inativos', () => {
    const base = { nome: 'X', itens: [0], vendas: 1, valor: 1, ultima_venda: null, ufs: [], marcas: [], preco_relativo: 1, vendeu_na_uf: null }
    const lista = combinarAvaliacao([
      { ...base, cnpj: '11111111000111', nota: 80, receita: { situacao: 'ATIVA', cnae: '4647801' } },
      { ...base, cnpj: '22222222000122', nota: 70, receita: null },
      { ...base, cnpj: '33333333000133', nota: 90, receita: { situacao: 'BAIXADA' } },
    ], { fornecedores: [{ cnpj: '22222222000122', aderencia: 100, papel: 'fabricante', motivos: ['Vendeu o item'], cuidados: [] }] })
    expect(lista.map((f) => [f.cnpj, f.aderencia, f.papel])).toEqual([['22222222000122', 85, 'fabricante'], ['11111111000111', 80, 'distribuidor']])
  })

  it('o pedido para a IA traz os dados e o esquema pede o essencial', () => {
    const t = montarPedidoFornecedores({ titulo: 'Pregão 45/2026 · Papel', pedido: 'prefiro fabricante', uf: 'SP', itens: lerItens([{ tipo: 'M', codigo: 1, descricao: 'Papel A4', quantidade: 100, unidade: 'RESMA' }]),
      candidatos: [{ cnpj: '11111111000111', nome: 'Papelaria', nota: 80, itens: [0], vendas: 3, ultima_venda: '2026-10-01', valor: 1000, ufs: [{ uf: 'SP', n: 3 }], preco_relativo: 0.9, marcas: ['CHAMEX'], receita: { situacao: 'ATIVA', cnae: '4647801', atividade: 'Comércio atacadista de papel' } }] })
    expect(t).toContain('UF de entrega: SP')
    expect(t).toContain('prefiro fabricante')
    expect(t).toContain('0. Papel A4 — 100 RESMA')
    expect(t).toContain('CNPJ 11111111000111')
    expect(ESQUEMA_FORNECEDORES.required).toEqual(['resumo', 'fornecedores', 'marcas_sugeridas', 'estrategia', 'mensagem_cotacao'])
  })
})

describe('rota de fornecedores com IA', () => {
  afterEach(() => { vi.unstubAllEnvs(); limparProtecoes() })
  const ambiente = () => { vi.stubEnv('SUPABASE_URL', 'https://db.exemplo'); vi.stubEnv('SUPABASE_ANON_KEY', 'anon'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'servico'); vi.stubEnv('ANTHROPIC_API_KEY', 'chave') }
  const req = (body: unknown) => ({ method: 'POST', headers: { authorization: 'Bearer token' }, query: { agente: 'fornecedores', org: ORG }, body })
  const saidaIA = { resumo: 'Há dois fornecedores.', fornecedores: [{ cnpj: '11111111000111', aderencia: 90, papel: 'distribuidor', motivos: ['Vendeu papel A4 3 vezes em SP'], cuidados: ['Também vende ao governo'] }], marcas_sugeridas: [{ marca: 'CHAMEX', motivo: 'mais vendida' }], estrategia: ['Peça frete CIF até o órgão'], mensagem_cotacao: 'Olá, gostaria de cotação de [SUA EMPRESA].' }
  const cliente = () => ({ beta: { messages: { parse: vi.fn(async () => ({ stop_reason: 'end_turn', model: 'claude-haiku-5-5', parsed_output: saidaIA, usage: { input_tokens: 8000, output_tokens: 1000 } })) } } })
  const painel = { resultado: [
    { niFornecedor: '11111111000111', nomeFornecedor: 'PAPELARIA SP LTDA', precoUnitario: 25, quantidade: 100, siglaUnidadeFornecimento: 'RESMA', dataResultado: '2026-10-01', estado: 'SP', marca: 'CHAMEX', idCompraItem: '1584190590012202600001' },
    { niFornecedor: '11111111000111', nomeFornecedor: 'PAPELARIA SP LTDA', precoUnitario: 24, quantidade: 80, siglaUnidadeFornecimento: 'RESMA', dataResultado: '2026-09-01', estado: 'SP', marca: 'CHAMEX', idCompraItem: '1584190590012202600002' },
    { niFornecedor: '22222222000122', nomeFornecedor: 'DISTRIBUIDORA BA', precoUnitario: 28, quantidade: 50, siglaUnidadeFornecimento: 'RESMA', dataResultado: '2026-05-01', estado: 'BA', marca: 'REPORT', idCompraItem: '1584190590012202600003' },
  ] }

  function banco({ limite = 5 as number | null, usadas = 0, painelOk = true, recurso = undefined as string | undefined, admin = false } = {}) {
    const gravados: { url: string; metodo: string; corpo: unknown }[] = []
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/v1/user')) return json({ id: USER })
      if (url.endsWith('/rpc/is_platform_admin')) return json(admin)
      if (url.includes('/rest/v1/processos?org_id=eq.')) return json([{ id: PROC, numero: '45/2026', objeto: 'Papel A4', uf: 'SP' }])
      if (url.endsWith('/rpc/modulos_da_org')) return json({ agentes: 'liberado', ...(recurso ? { 'recurso-fornecedores-ia': recurso } : {}) })
      if (url.includes('/rest/v1/ia_chaves_cliente?') || url.includes('/rest/v1/ia_preferencia_org?') || url.includes('/rest/v1/ia_chaves_agentes?')) return json([])
      if (url.endsWith('/rpc/ia_limite_e_uso')) return json({ limite, origem: 'plano', usadas })
      if (url.includes('/rest/v1/processos?')) return json([{ id: PROC, numero: '45/2026', objeto: 'Papel A4' }])
      if (url.includes('dadosabertos.compras.gov.br')) return painelOk ? json(painel) : json({}, 500)
      if (url.includes('brasilapi.com.br/api/cnpj/v1/11111111000111')) return json({ descricao_situacao_cadastral: 'ATIVA', cnae_fiscal: 4647801, cnae_fiscal_descricao: 'Comércio atacadista de papel', uf: 'SP', municipio: 'SAO PAULO', ddd_telefone_1: '1133334444', email: 'VENDAS@PAPELARIA.COM.BR', porte: 'MICRO EMPRESA' })
      if (url.includes('brasilapi.com.br')) return json({}, 404)
      if (url.includes('/rest/v1/ia_uso') || url.includes('/rest/v1/ia_fornecedores_buscas')) {
        const metodo = init?.method ?? 'GET'
        gravados.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null })
        if (metodo === 'POST' && url.includes('ia_uso')) return json([{ id: 77 }], 201)
        if (metodo === 'POST') return json([{ id: 'b1', ...JSON.parse(String(init!.body)) }], 201)
        return json(null, 204)
      }
      return json(null, 404)
    })
    return { fetcher, gravados }
  }
  const corpo = { processo_id: PROC, uf: 'SP', pedido: 'Prefiro distribuidor em SP', itens: [{ tipo: 'M', codigo: 461776, exato: true, descricao: 'Papel A4 75g', quantidade: 100, unidade: 'RESMA' }] }

  it('busca quem vendeu o item, consulta o CNPJ, pede a avaliação à IA, guarda e conta o uso', async () => {
    ambiente()
    const { fetcher, gravados } = banco()
    const c = cliente()
    const r = resposta()
    await criarHandler({ fetcher: fetcher as unknown as typeof fetch, cliente: c })(req(corpo), r)
    expect(r.status).toHaveBeenCalledWith(200)
    const saida = r.json.mock.calls[0][0]
    expect(saida.uso).toMatchObject({ usadas: 1, limite: 5 })
    expect(saida.busca.titulo).toBe('45/2026 · Papel A4')
    expect(saida.busca.resultado.fornecedores[0]).toMatchObject({ cnpj: '11111111000111', papel: 'distribuidor', avaliado_pela_ia: true, receita: { telefone: '1133334444', email: 'vendas@papelaria.com.br' } })
    expect(saida.busca.resultado).toMatchObject({ com_ia: true, mensagem_cotacao: expect.stringContaining('[SUA EMPRESA]') })
    const chamada = c.beta.messages.parse.mock.calls[0] as unknown as [{ model: string; messages: { content: string }[] }]
    expect(chamada[0].model).toBe('claude-haiku-5-5')
    expect(chamada[0].messages[0].content).toContain('Prefiro distribuidor em SP')
    expect(gravados.find((g) => g.metodo === 'POST' && g.url.includes('ia_uso'))?.corpo).toMatchObject({ agente: 'fornecedores-ia', nova: true, provedor: 'licitaforce' })
    expect(gravados.find((g) => g.metodo === 'PATCH')?.url).toContain('ia_uso?id=eq.77')
    expect(gravados.some((g) => g.metodo === 'POST' && g.url.includes('ia_fornecedores_buscas'))).toBe(true)
  })

  it('histórico passa pelo RLS da sessão e devolve somente a projeção de cliente', async () => {
    ambiente()
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/v1/user')) return json({ id: USER })
      if (url.endsWith('/rpc/modulos_da_org')) return json({ agentes: 'liberado' })
      if (url.includes(`/ia_fornecedores_buscas?org_id=eq.${ORG}`)) {
        expect(init?.headers).toMatchObject({ apikey: 'anon', Authorization: 'Bearer token' })
        return json([{ id: 'b1', modelo: 'gemini-secreto-fixture', titulo: 'Papelaria',
          resultado: { fontes: [{ id: 'web', status: 'falhou', nome: 'Gemini', detalhe: 'API key PRIVATE_TEST_VALUE https://generativelanguage.googleapis.com' }] } }])
      }
      throw new Error('Consulta não esperada')
    })
    const r = resposta()
    await criarHandler({ fetcher: fetcher as unknown as typeof fetch })({ ...req(null), method: 'GET', query: { ...req(null).query, acao: 'historico' } }, r)
    expect(r.status).toHaveBeenCalledWith(200)
    expect(r.json.mock.calls[0][0]).toMatchObject({ buscas: [{ id: 'b1', titulo: 'Papelaria',
      resultado: { fontes: [{ id: 'web', status: 'falhou', nome: 'Pesquisa na internet' }] } }] })
    expect(JSON.stringify(r.json.mock.calls[0][0])).not.toMatch(/gemini|PRIVATE_TEST_VALUE|googleapis/i)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('respeita a liberação do master: oculto ou em breve recusa sem consultar nada; sem cadastro segue liberado', async () => {
    ambiente()
    for (const estado of ['oculto', 'em_breve']) {
      const { fetcher } = banco({ recurso: estado })
      const r = resposta()
      await criarHandler({ fetcher: fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r)
      expect(r.status).toHaveBeenCalledWith(403)
      expect(r.json.mock.calls[0][0].error).toContain('Fornecedores com IA')
      expect(fetcher.mock.calls.some(([u]) => String(u).includes('dadosabertos') || String(u).includes('ia_uso'))).toBe(false)
    }
    const r = resposta()
    await criarHandler({ fetcher: banco({ recurso: 'liberado' }).fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r)
    expect(r.status).toHaveBeenCalledWith(200)
  })

  describe('busca feita pelo master', () => {
    const reqMaster = (body: unknown, org = '', metodo = 'POST', extra: Record<string, string> = {}) => ({ method: metodo, headers: { authorization: 'Bearer token' }, query: { agente: 'fornecedores', master: '1', ...(org ? { org } : {}), ...extra }, body })

    it('só o administrador da plataforma usa', async () => {
      ambiente()
      const r = resposta()
      await criarHandler({ fetcher: banco({ admin: false }).fetcher as unknown as typeof fetch, cliente: cliente() })(reqMaster(corpo), r)
      expect(r.status).toHaveBeenCalledWith(403)
    })

    it('sem cliente: devolve o resultado sem gastar limite, sem guardar e sem registrar uso', async () => {
      ambiente()
      const { fetcher, gravados } = banco({ admin: true, limite: 0 })
      const r = resposta()
      await criarHandler({ fetcher: fetcher as unknown as typeof fetch, cliente: cliente() })(reqMaster({ ...corpo, processo_id: undefined }), r)
      expect(r.status).toHaveBeenCalledWith(200)
      const saida = r.json.mock.calls[0][0]
      expect(saida).toMatchObject({ uso: null, guardada: false })
      expect(saida.busca.resultado.fornecedores[0].cnpj).toBe('11111111000111')
      expect(gravados).toEqual([])
      expect(fetcher.mock.calls.some(([u]) => String(u).includes('ia_limite_e_uso'))).toBe(false)
    })

    it('com cliente: guarda na conta dele e registra o custo à parte, sem contar no limite do plano', async () => {
      ambiente()
      const { fetcher, gravados } = banco({ admin: true, limite: 0 })
      const r = resposta()
      await criarHandler({ fetcher: fetcher as unknown as typeof fetch, cliente: cliente() })(reqMaster(corpo, ORG), r)
      expect(r.status).toHaveBeenCalledWith(200)
      expect(r.json.mock.calls[0][0]).toMatchObject({ uso: null, guardada: true })
      expect(gravados.find((g) => g.metodo === 'POST' && g.url.includes('ia_uso'))?.corpo).toMatchObject({ org_id: ORG, agente: 'fornecedores-ia-master' })
      expect(gravados.find((g) => g.metodo === 'POST' && g.url.includes('ia_fornecedores_buscas'))?.corpo).toMatchObject({ org_id: ORG, processo_id: PROC, created_by: USER })
    })

    it('processo sem cliente escolhido é recusado; lista os processos do cliente', async () => {
      ambiente()
      let r = resposta()
      await criarHandler({ fetcher: banco({ admin: true }).fetcher as unknown as typeof fetch, cliente: cliente() })(reqMaster(corpo), r)
      expect(r.status).toHaveBeenCalledWith(400)
      r = resposta()
      await criarHandler({ fetcher: banco({ admin: true }).fetcher as unknown as typeof fetch, cliente: cliente() })(reqMaster(undefined, ORG, 'GET', { acao: 'processos' }), r)
      expect(r.status).toHaveBeenCalledWith(200)
      expect(r.json.mock.calls[0][0].processos[0]).toMatchObject({ id: PROC, numero: '45/2026' })
    })
  })

  it('não é livre: fora do plano, limite do mês, excesso em pouco tempo e pedido sem item', async () => {
    ambiente()
    let r = resposta(); await criarHandler({ fetcher: banco({ limite: 0 }).fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r)
    expect(r.status).toHaveBeenCalledWith(403)
    r = resposta(); await criarHandler({ fetcher: banco({ limite: 10, usadas: 10 }).fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r)
    expect(r.status).toHaveBeenCalledWith(429)
    r = resposta(); await criarHandler({ fetcher: banco().fetcher as unknown as typeof fetch, cliente: cliente() })(req({ ...corpo, itens: [] }), r)
    expect(r.status).toHaveBeenCalledWith(400)
    limparProtecoes()
    const b = banco({ limite: null })
    for (let k = 0; k < 3; k++) { r = resposta(); await criarHandler({ fetcher: b.fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r); expect(r.status).toHaveBeenCalledWith(200) }
    r = resposta(); await criarHandler({ fetcher: b.fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r)
    expect(r.status).toHaveBeenCalledWith(429)
  })

  it('quando a fonte de compras falha, devolve a reserva e não conta a busca', async () => {
    ambiente()
    const { fetcher, gravados } = banco({ painelOk: false })
    const r = resposta()
    await criarHandler({ fetcher: fetcher as unknown as typeof fetch, cliente: cliente() })(req(corpo), r)
    expect(r.status).toHaveBeenCalledWith(502)
    expect(gravados.find((g) => g.metodo === 'DELETE')?.url).toContain('ia_uso?id=eq.77')
  })
})
