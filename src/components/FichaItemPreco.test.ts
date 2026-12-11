import { describe, expect, it } from 'vitest'
import { itemExatoDaFicha } from './FichaItemPreco'
import type { ItemCompraFederal } from '@/lib/compraFederal'

const item = (numero: number, numeroPortal: number | null) => ({ numero, numeroPortal }) as ItemCompraFederal

describe('item exato do Histórico', () => {
  it('prefere o número publicado pelo portal, não o sequencial PNCP', () => {
    const a=item(11, null), b=item(12,11)
    expect(itemExatoDaFicha([a,b],11)).toBe(b)
    expect(itemExatoDaFicha([a,b],12)).toBeUndefined()
  })
  it('não mostra propostas de outro item nem escolhe um entre identificadores duplicados', () => {
    expect(itemExatoDaFicha([item(11,12)],11)).toBeUndefined()
    expect(itemExatoDaFicha([item(10,11),item(12,11)],11)).toBeUndefined()
    expect(itemExatoDaFicha([item(11,null)],null)).toBeUndefined()
  })
})
