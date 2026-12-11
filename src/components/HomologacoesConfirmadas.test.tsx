import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { expect, it, vi } from 'vitest'
import HomologacoesConfirmadas from './HomologacoesConfirmadas'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
const compra = { controle:'59593430000107-1-000038/2026', numero:'00030/2026', data:'2026-10-26', valor:19, itens:[{item:2, data:'2026-10-26', valor:19}] }
const html = (compras = [compra], incompleto = false) => renderToStaticMarkup(<StaticRouter location="/"><HomologacoesConfirmadas compras={compras} incompleto={incompleto}/></StaticRouter>)
it('mostra compra, item e valor confirmado com link interno', () => {
  expect(html()).toContain('Compra 00030/2026')
  expect(html()).toContain('/app/oportunidades/59593430000107/2026/38')
  expect(html()).toContain('1 item vencido')
  expect(html()).toContain('Valor homologado')
})
it('não mostra zero quando não há homologações e sinaliza consulta parcial', () => {
  expect(html([])).toContain('Sem homologações confirmadas')
  expect(html([])).not.toContain('R$')
  expect(html([compra],true)).toContain('Consulta parcial')
})
