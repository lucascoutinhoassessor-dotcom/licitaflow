import { describe, expect, it } from 'vitest'
import { fonteOficialDoItem } from './fonteOficialItem'

const id = '92554305900072026'
const item = { numeroItem: 12, numeroPortal: 1 }
const esperado = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra/item/1?compra=92554305900072026'

describe('link público das propostas', () => {
  it('gera somente a rota oficial, com o número do portal e não o número PNCP', () => {
    expect(fonteOficialDoItem(id, item, [item, { numeroItem: 1, numeroPortal: 2 }], true)).toBe(esperado)
  })
  it('não oferece atalho se não houver permissão ou vínculo oficial', () => {
    expect(fonteOficialDoItem(id, item, [item], false)).toBeNull()
    expect(fonteOficialDoItem(id, { numeroItem: 1 }, [{ numeroItem: 1 }], true)).toBeNull()
    expect(fonteOficialDoItem(id, item, [{ numeroItem: 3, numeroPortal: 1 }], true)).toBeNull()
    expect(fonteOficialDoItem(id, item, [item, { numeroItem: 13, numeroPortal: 1 }], true)).toBeNull()
  })
  it.each([null, '', '092548', '92554305900072026&codigo=teste'])('rejeita identificadores de compra inválidos %#', (inv) => {
    expect(fonteOficialDoItem(inv, item, [item], true)).toBeNull()
  })
  it.each([0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1])('rejeita número de item inválido %#', (numeroPortal) => {
    const invalido = { ...item, numeroPortal }
    expect(fonteOficialDoItem(id, invalido, [invalido], true)).toBeNull()
  })
})
