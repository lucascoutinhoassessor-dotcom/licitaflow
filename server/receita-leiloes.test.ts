import { describe, expect, it } from 'vitest'
import { anunciosReceita, PORTAL_RECEITA } from './receita-leiloes.js'
const bytes = (j: unknown) => Buffer.from(JSON.stringify(j))
const portal = bytes({ situacoes: [{ lista: [{ edle: '317900/4/2026' }] }], editais: [] })
const edital = { edle: '317900/4/2026', edital: '0317900/4/2026', cidade: 'FORTALEZA', listaLotes: [
  { loleNrSq: 1, nrAtribuido: 5, tipo: 'CELULAR/ACESSÓRIO', valorMinimo: 800, permitePF: true },
  { loleNrSq: 2, nrAtribuido: 8, tipo: 'AUTOMÓVEL/UTILITÁRIO', valorMinimo: 9000, valorAvaliacao: 18000, permitePF: false },
] }
describe('catálogo público da Receita Federal', () => {
  it('consulta lotes na fonte e separa veículos, preservando mínimo e identificação do lote', async () => {
    const ler = async (url: string) => { expect(url).toBe(PORTAL_RECEITA + 'api/edital/317900/4/2026'); return bytes(edital) }
    const todos = await anunciosReceita(portal, { ler })
    expect(todos).toHaveLength(2)
    expect(todos[0]).toMatchObject({ valor: 800, cidade: 'FORTALEZA', uf: null })
    const carros = await anunciosReceita(portal, { ler, somenteVeiculos: true })
    expect(carros).toHaveLength(1)
    expect(carros[0].desconto).toBe(50)
    expect(carros[0]).toMatchObject({ valor: 9000, chave: '317900/4/2026/2', titulo: 'AUTOMÓVEL/UTILITÁRIO · Lote 8', url: PORTAL_RECEITA + 'portal/edital/317900/4/2026/lote/2' })
  })
  it('rejeita formato incompleto e erro em qualquer edital para preservar o catálogo anterior', async () => {
    await expect(anunciosReceita(bytes({}), { ler: async () => bytes(edital) })).rejects.toThrow()
    await expect(anunciosReceita(portal, { ler: async () => bytes({ ...edital, listaLotes: null }) })).rejects.toThrow()
    await expect(anunciosReceita(portal, { ler: async () => { throw Error('indisponível') } })).rejects.toThrow()
  })
  it('recusa caminhos inesperados vindos do portal antes de fazer uma chamada', async () => {
    await expect(anunciosReceita(bytes({ situacoes: [], editais: [{ edle: '../../interno' }] }), { ler: async () => { throw Error('não deveria consultar') } })).rejects.toThrow('Formato')
  })
})
