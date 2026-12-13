import { beforeEach, describe, expect, it, vi } from 'vitest'

const { from, buscarCatalogo, eq, order, range } = vi.hoisted(() => {
  const range = vi.fn()
  const order = vi.fn(() => ({ range }))
  const eq = vi.fn(() => ({ order }))
  const from = vi.fn(() => ({ select: () => ({ eq }) }))
  return { from, buscarCatalogo: vi.fn(), eq, order, range }
})
vi.mock('./supabase', () => ({ supabase: { from } }))
vi.mock('./precos', () => ({ buscarCatalogo }))
import { buscarCatalogoMercado, navegarCatalogoMercado, paginaCatalogoMercado, sinonimoMercado } from './catalogoMercado'

describe('catálogo para análise de mercado', () => {
  beforeEach(() => vi.clearAllMocks())

  it('reparte a página em tipos, com filtro aplicado na origem e leitura de um item adicional', async () => {
    range.mockResolvedValueOnce({ data: Array.from({length:11}, (_, codigo)=>({tipo:'M',codigo})) })
      .mockResolvedValueOnce({ data: [{tipo:'S',codigo:24023}] })
    const r = await navegarCatalogoMercado('', 2)
    expect(from).toHaveBeenCalledWith('catalogo_compras')
    expect(eq.mock.calls).toEqual([['tipo','M'],['tipo','S']])
    expect(order.mock.calls).toEqual([['codigo'],['codigo']])
    expect(range.mock.calls).toEqual([[10,20],[10,20]])
    expect(r.data.map(c=>c.tipo)).toEqual([...Array(10).fill('M'),'S'])
    expect(r.mais).toBe(true)
  })
  it('solicita apenas o tipo escolhido; descarta o excesso da página e impede páginas fora do limite', async () => {
    range.mockResolvedValueOnce({data:[{tipo:'S',codigo:24023}]})
    await expect(navegarCatalogoMercado('S',3)).resolves.toMatchObject({mais:false,data:[{tipo:'S'}]})
    expect(eq.mock.calls).toEqual([['tipo','S']])
    expect(range.mock.calls).toEqual([[40,60]])
    await expect(navegarCatalogoMercado('',201)).rejects.toThrow(/Página inválida/)
    expect(paginaCatalogoMercado('999')).toBe(200)
    expect(paginaCatalogoMercado('1e2')).toBe(1)
  })
  it('resolve limpeza predial em CATSER 24023 sem anular a escolha de materiais nem mudar termos diferentes', async () => {
    buscarCatalogo.mockResolvedValue({data:[],catalogo:{itens:2540}})
    expect(sinonimoMercado('LIMPEZA e CONSERVAÇÃO PREDIAL','')).toMatchObject({tipo:'S',codigo:24023})
    expect(sinonimoMercado('limpeza predial equipamento','S')).toBeNull()
    expect(sinonimoMercado('limpeza predial','M')).toBeNull()
    expect((await buscarCatalogoMercado('limpeza predial','S')).data).toEqual([expect.objectContaining({codigo:24023,sinonimo:true})])
    expect((await buscarCatalogoMercado('limpeza predial','M')).data).toEqual([])
    expect((await buscarCatalogoMercado('outro termo não encontrado','')).data).toEqual([])
    expect(buscarCatalogo.mock.calls.map(c=>c.slice(0,2))).toEqual([['limpeza predial','S'],['limpeza predial','M'],['outro termo não encontrado','']])
    expect(from).not.toHaveBeenCalled()
  })
  it('preserva erro explícito de busca, sem fingir que um termo sem relação funcionou', async () => {
    buscarCatalogo.mockRejectedValueOnce(new Error('indisponível'))
    await expect(buscarCatalogoMercado('limpeza predial','S')).rejects.toThrow('indisponível')
  })
})
