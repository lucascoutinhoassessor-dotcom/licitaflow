import { expect, it, vi } from 'vitest'
import { rotasResultadoEmpresa } from './rotaResultadoEmpresa'
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const r = { idCompra: '92761106000032026', controle: '04973965000111-1-000002/2026', item: 14 }
const pncp = '/app/oportunidades/04973965000111/2026/2'
const federal = '/app/compras/92761106000032026?item=14'

it('prioriza compra federal com número PNCP do item, mantendo a alternativa', () => {
  expect(rotasResultadoEmpresa(r, { 'historico-precos': 'liberado' })).toEqual({ federal, pncp, principal: federal })
})
it.each([null, undefined, {}, {'historico-precos': 'oculto'}, {'historico-precos': 'em_breve'}])('usa PNCP quando o módulo de compra não está liberado explicitamente', estado => {
  expect(rotasResultadoEmpresa(r, estado)).toEqual({ federal: null, pncp, principal: pncp })
})
it('não extrai ID de descrições ou links inválidos, e não inventa número de item', () => {
  expect(rotasResultadoEmpresa({ ...r, idCompra: 'contrato 92761106000032026' }, {'historico-precos':'liberado'}).principal).toBe(pncp)
  expect(rotasResultadoEmpresa({ ...r, item: 0 }, {'historico-precos':'liberado'}).principal).toBe('/app/compras/92761106000032026')
})
