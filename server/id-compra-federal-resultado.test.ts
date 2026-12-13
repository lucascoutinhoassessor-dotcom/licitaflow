import { expect, it } from 'vitest'
import { idCompraFederalResultado } from './resultados.js'

it('só usa o ID federal oficial ou o prefixo estrutural do ID exato do item', () => {
  const id = '92761106000032026'
  expect(idCompraFederalResultado({ idCompra: id, idCompraItem: id+'00001' })).toBe(id)
  expect(idCompraFederalResultado({ idCompraItem: id+'00002' })).toBe(id)
  expect(idCompraFederalResultado({ idCompra: id, idCompraItem: '9276110600004202600001' })).toBeNull()
  expect(idCompraFederalResultado({ idCompraItem: id+'resto' })).toBeNull()
  expect(idCompraFederalResultado({ idContratacaoPNCP: id })).toBeNull()
})
