import { describe, expect, it } from 'vitest'
import type { ItemCompra } from './filtrosOportunidades'
import type { AtasCompra } from './atas'
import { atasDeEscopoVinculado, vincularItensDoPortal } from './concorrentesVinculo'
import { concorrentesDoItem } from './concorrentesItem'

const item = (numeroItem: number, data = {}): ItemCompra => ({ numeroItem, ...data }) as ItemCompra
const atas: AtasCompra = {
  controle: 'exato', documentos: [], ocorrencias: [],
  itens: [
    { tipo: 'item', numero: 6, fonte: 'portal', empresas: [{ cnpj: '26587509000176', nome: 'DOUBLE', situacao: 'classificada', valor: 920, colocacao: 2, motivo: null }] },
    { tipo: 'item', numero: 12, fonte: 'portal', empresas: [{ cnpj: '71052559000537', nome: 'BELMICRO', situacao: 'desclassificacao', valor: 602.33, motivo: 'Motivo registrado', marca: 'HQ' }] },
    { tipo: 'grupo', numero: 2, fonte: 'portal', empresas: [] },
    { tipo: 'item', numero: 6, empresas: [] },
  ],
}
describe('propostas de compra identificada por controle oficial', () => {
  it('usa o número do portal sem associar à mesma numeração do PNCP', () => {
    const [alvo] = vincularItensDoPortal([item(6)], { numerosPortal: {6:12}, grupos: {6:2} })
    expect(alvo).toMatchObject({ numeroItem: 6, numeroPortal: 12, numeroGrupo: 2 })
    const prova = atasDeEscopoVinculado(atas, 'item', alvo.numeroPortal)
    const f = { numero: alvo.numeroItem, numeroPortal: alvo.numeroPortal, resultados: [], grupo: 2 } as Parameters<typeof concorrentesDoItem>[0]
    expect(concorrentesDoItem(f, [f], prova, 'item').lista).toEqual([expect.objectContaining({nome:'BELMICRO',situacao:'desclassificacao',colocacao:null,marca:'HQ',motivo:'Motivo registrado'})])
  })
  it('não confunde posição do item com grupo', () => {
    expect(atasDeEscopoVinculado(atas, 'grupo', 2)?.itens?.filter(i => i.fonte)).toEqual([atas.itens![2]])
    expect(atasDeEscopoVinculado(atas, 'item', 2)?.itens?.filter(i => i.fonte)).toEqual([])
  })
  it('não adivinha o mapa se estiver ausente ou for ambíguo', () => {
    const m = vincularItensDoPortal([item(6,{numeroPortal:6}), item(7)], { numerosPortal: {6:12,7:12} })
    expect(m.map(i => i.numeroPortal)).toEqual([undefined, undefined])
    expect(atasDeEscopoVinculado(atas, 'item', m[0].numeroPortal)?.itens).toEqual([atas.itens![3]])
  })
})
