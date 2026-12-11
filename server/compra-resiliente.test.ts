import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import handler, { carregarDetalheCompra } from './compra.js'
import { limparProtecoes } from './protecao.js'

// Pregão eletrônico 90038/2025 (SESC-DF), vínculo de item homologado da fornecedora.
const idCompra = '92663705900382025'
const controle = '03288908000483-1-000039/2025'
const oficial = { idCompra, numeroControlePNCP: controle, modalidadeIdPncp: 6, modalidadeNome: 'Pregão - Eletrônico', numeroCompra: '90038', orgaoEntidadeRazaoSocial: 'SESC-DF' }
const homologado = { idContratacaoPNCP: controle, idCompraItem: `${idCompra}00143`, numeroItemPncp: 143, niFornecedor: '00905760000300', nomeRazaoSocialFornecedor: 'PAPELARIA TRIBUTARIA LTDA', valorTotalHomologado: 900 }
const resposta = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })

beforeEach(() => {
  limparProtecoes()
  vi.stubEnv('SUPABASE_URL', 'https://teste.supabase.co')
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon')
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it('um timeout nos itens não esconde cabeçalho e resultado oficial de um item realmente publicado', async () => {
  const compra = await carregarDetalheCompra(idCompra, async (_id: string, parte: string) => {
    if (parte === 'itens') throw new DOMException('timeout', 'TimeoutError')
    return parte === 'contratacao' ? [oficial] : [homologado]
  })
  expect(compra).toMatchObject({ controle, consulta: { contratacao: true, itens: false, resultados: true } })
  expect(compra.itens).toMatchObject([{ numero: 143, numeroPortal: null, grupo: null, resultados: [{ fornecedor: homologado.nomeRazaoSocialFornecedor, valorTotal: 900 }] }])
})

it('cabeçalho ausente nunca inventa modalidade, e controles divergentes não formam link PNCP', async () => {
  const compra = await carregarDetalheCompra(idCompra, async (_id: string, parte: string) => {
    if (parte === 'contratacao') throw new DOMException('timeout', 'TimeoutError')
    return parte === 'itens' ? [] : [homologado, { ...homologado, numeroItemPncp: 144, idContratacaoPNCP: '03288908000483-1-000040/2025' }]
  })
  expect(compra).toMatchObject({ controle: null, modalidade: null, consulta: { contratacao: false, itens: true, resultados: true } })
})

it('uma fonte com timeout não se converte em 404 se nenhuma outra entrega dados', async () => {
  await expect(carregarDetalheCompra(idCompra, async (_id: string, parte: string) => {
    if (parte === 'contratacao') throw new DOMException('timeout', 'TimeoutError')
    return []
  })).rejects.toMatchObject({ status: 503 })
  await expect(carregarDetalheCompra(idCompra, async () => [])).rejects.toMatchObject({ status: 404 })
})

it('rota autenticada preserva cabeçalho/itens, não consulta marcas junto e não armazena resposta incompleta', async () => {
  let falha = true
  const fonte = vi.fn(async (url: string) => {
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'teste-compra-resiliente' })
    if (url.includes('1.1_consultarContratacoes')) return Response.json({ resultado: [oficial] })
    if (url.includes('2.1_consultarItens')) return Response.json({ resultado: [{ numeroItemPncp: 143, numeroItemCompra: 143, descricaoResumida: 'Item 143', materialOuServico: 'M', codigoPdm: 1 }] })
    if (url.includes('3.1_consultarResultado')) {
      if (falha) throw new DOMException('timeout', 'TimeoutError')
      return Response.json({ resultado: [homologado] })
    }
    throw new Error(`Consulta inesperada: ${url}`)
  })
  vi.stubGlobal('fetch', fonte)
  const req = { method: 'GET', headers: { authorization: 'Bearer teste' }, query: { idCompra } }
  const primeiro = resposta()
  await handler(req, primeiro)
  expect(primeiro.json).toHaveBeenCalledWith(expect.objectContaining({ controle, consulta: { contratacao: true, itens: true, resultados: false } }))
  expect(primeiro.setHeader).not.toHaveBeenCalledWith('Cache-Control', expect.stringMatching('max-age'))
  expect(fonte.mock.calls.some(([u]) => u.includes('modulo-pesquisa-preco'))).toBe(false)
  falha = false
  await handler(req, resposta())
  expect(fonte.mock.calls.filter(([u]) => u.includes('1.1_consultarContratacoes'))).toHaveLength(1)
  expect(fonte.mock.calls.filter(([u]) => u.includes('3.1_consultarResultado'))).toHaveLength(2)
})
