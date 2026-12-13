import { afterEach, describe, expect, it, vi } from 'vitest'
import { controleCanonico, filtrarResultadosPorModalidade, modalidadeDaCompra, modalidadeOficial, modalidadesDaPagina } from './modalidades-homologacoes.js'
import handler, { resumirResultados } from './resultados.js'
import { limparProtecoes } from './protecao.js'

const controle = '12200168000120-1-000253/2025'
const outro = '12200168000120-1-000254/2025'
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); limparProtecoes() })

describe('modalidade verificada por controle de contratação', () => {
  it('usa a chave PNCP canônica e o código oficial, não o nome ou código SIASG', () => {
    expect(controleCanonico(controle)).toBe('12200168000120-1-253/2025')
    expect(controleCanonico('12200168000120-2-253/2025')).toBeNull()
    for (const invalido of [null, 0, 14, 6.5, '6e0', 'pregão eletrônico', true, {}]) expect(modalidadeOficial(invalido)).toBeNull()
    expect(modalidadeOficial(' 06 ')).toBe(6)
    expect(modalidadeDaCompra([{ numeroControlePNCP: controle, codigoModalidade: 5, modalidadeNome: 'pregão' }], controle)).toBeNull()
  })
  it('rejeita outra compra ou resposta conflitante', () => {
    expect(modalidadeDaCompra([{numeroControlePNCP: outro, modalidadeIdPncp: 9}], controle)).toBeNull()
    expect(modalidadeDaCompra([{numeroControlePNCP: controle, modalidadeIdPncp: 9},{numeroControlePNCP: controle, modalidadeIdPncp: 6}], controle)).toBeNull()
    expect(modalidadeDaCompra([{numeroControlePNCP: '12200168000120-1-253/2025', modalidadeIdPncp: 6}], controle)).toBe(6)
  })
  it('consulta no máximo 16 por página, usa cache só para confirmação e preserva indisponíveis', async () => {
    const lista = Array.from({ length: 18 }, (_, i) => ({ controle: `12200168000120-1-${i + 1}/2026` }))
    const f = vi.fn(async (entrada: string) => {
      const url = new URL(entrada)
      const controle = url.searchParams.get('codigo')!
      expect(url.hostname).toBe('dadosabertos.compras.gov.br')
      expect(url.searchParams.get('tipo')).toBe('numeroControlePNCPCompra')
      return controle.endsWith('000002/2026') ? new Response('',{status:503}) : Response.json({ resultado: [{numeroControlePNCP:controle, modalidadeIdPncp: 6}] })
    })
    const r = await modalidadesDaPagina(lista, 1, f as typeof fetch)
    expect(r).toMatchObject({pagina:1,totalPaginas:2})
    expect(r.data).toHaveLength(16)
    expect(r.data[1].modalidade).toBeNull()
    expect(f).toHaveBeenCalledTimes(16)
    expect((await modalidadesDaPagina(lista, 2, f as typeof fetch)).data).toHaveLength(2)
    await modalidadesDaPagina(lista, 1, f as typeof fetch)
    expect(f).toHaveBeenCalledTimes(19)
  })
  it('endpoint exige login, recorta somente compras confirmadas do CNPJ e não carrega perfis gerais', async () => {
    vi.stubEnv('SUPABASE_URL','https://fake.example.invalid')
    vi.stubEnv('SUPABASE_ANON_KEY','fake')
    const cnpj = '11122233000144'
    const f = vi.fn(async (entrada: string) => {
      const url = new URL(entrada)
      if (url.pathname === '/auth/v1/user') return Response.json({id:'user-fake'})
      if (url.pathname === '/rest/v1/rpc/modulos_da_org') return Response.json({'analise-empresas':'liberado'})
      if (url.pathname.includes('/3_consultarResultadoItens')) return Response.json({totalPaginas:1,resultado:[
        { niFornecedor:cnpj, idContratacaoPNCP:controle, situacaoCompraItemResultadoId:1, numeroItemPncp:1, dataResultadoPncp:'2025-12-01',valorTotalHomologado:100 },
        { niFornecedor:'99999999000199', idContratacaoPNCP:outro, situacaoCompraItemResultadoId:1, numeroItemPncp:1, dataResultadoPncp:'2025-12-01' },
      ]})
      expect(url.searchParams.get('codigo')).toBe(controle)
      return Response.json({resultado:[{numeroControlePNCP:controle,modalidadeIdPncp:6}]})
    })
    vi.stubGlobal('fetch',f)
    const res = {setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}
    const query = {org: '20000000-0000-4000-8000-000000000001',cnpj,de:'2025-10-01',ate:'2025-12-31',perfil:'modalidades-v1',pagina:'1'}
    await handler({method:'GET',headers:{},query},res)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(f).not.toHaveBeenCalled()
    await handler({method:'GET',headers:{authorization:'Bearer token-fake'},query},res)
    expect(res.json).toHaveBeenCalledWith({pagina:1,totalPaginas:1,incompleto:false,data:[{controle,modalidade:6}]})
    expect(f).toHaveBeenCalledTimes(4)
  })
})


it('a origem do resumo nunca manda linhas bloqueadas/indefinidas nem toma tipo do item como aplicação', async () => {
  const pa = { idContratacaoPNCP: controle, modalidadeIdPncp: 6, numeroItemPncp: 4, aplicacaoBeneficioMeepp: false, tipoBeneficioId: 1 }
  const oculto = { idContratacaoPNCP: outro, modalidadeIdPncp: 9, numeroItemPncp: 5, aplicacaoBeneficioMeEpp: true }
  const terceiro = {idContratacaoPNCP:'12200168000120-1-255/2025',numeroItemPncp:1}
  const r = await filtrarResultadosPorModalidade([pa, oculto, terceiro], [6], {resolver: async () => null})
  expect(r.linhas).toEqual([pa])
  expect(r.parcial).toBe(true)
  expect(resumirResultados(r.linhas)).toMatchObject({itensComBeneficioMeEpp:0,coberturaBeneficioMeEpp:{conhecidos:1,total:1}})
  expect(resumirResultados([terceiro]).itensComBeneficioMeEpp).toBeNull()
  expect(resumirResultados([oculto]).itensComBeneficioMeEpp).toBe(1)
})

it('bloqueia org alheia e impede contornar escopo pelos perfis legados', async () => {
  vi.stubEnv('SUPABASE_URL','https://fake.example.invalid')
  vi.stubEnv('SUPABASE_ANON_KEY','fake')
  const autorizada = '20000000-0000-4000-8000-000000000001'
  const alheia = '20000000-0000-4000-8000-000000000002'
  const f = vi.fn(async (entrada: string, init?: RequestInit) => {
    const url = new URL(entrada)
    if (url.pathname === '/auth/v1/user') return Response.json({ id:'user-acesso' })
    if (url.pathname === '/rest/v1/rpc/modulos_da_org') return JSON.parse(String(init?.body)).p_org === autorizada
      ? Response.json({'analise-empresas':'liberado','modalidade-6':'liberado','modalidade-9':'oculto','recurso-analise-participacoes-empresa':'liberado'})
      : new Response('', {status:403})
    throw Error('Não deve consultar fonte pública sem autorização')
  })
  vi.stubGlobal('fetch', f)
  for (const [org, perfil] of [[alheia,'itens-v2'],[undefined,'itens-v2'],[autorizada,'modalidades-v1'],[autorizada,'participacoes-v1'],[autorizada,'participacoes-historico-v1']]) {
    const res = {setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}
    await handler({method:'GET',headers:{authorization:'Bearer token-acesso'},query:{org, perfil, cnpj:'55699379000161',de:'2026-01-01',ate:'2026-12-01'}},res)
    expect(res.status).toHaveBeenCalledWith(403)
  }
  expect(f.mock.calls.every(([url]) => url.startsWith('https://fake.example.invalid/'))).toBe(true)
})
