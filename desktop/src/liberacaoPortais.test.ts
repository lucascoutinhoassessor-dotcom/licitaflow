import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { criarLiberacaoPortais } = require('./liberacaoPortais.cjs')

const conta = { orgId: 'o1' }
async function com(estados: Record<string, string>) {
  const l = criarLiberacaoPortais({ conta: () => conta, ler: async () => estados })
  await l.atualizar({ forcar: true })
  return l
}

describe('liberação dos portais no programa', () => {
  it('sem regra no Master: Compras.gov.br liberado, os outros em breve (sem abrir)', async () => {
    const l = await com({ 'pregao-ao-vivo': 'liberado' })
    expect(l.estado('comprasgov')).toBe('liberado')
    for (const id of ['pcp', 'bll', 'bnc', 'licitanet']) expect(l.estado(id)).toBe('em_breve')
  })
  it('segue o Master: liberado por plano/cliente, em breve ou oculto', async () => {
    const l = await com({ 'pregao-ao-vivo': 'liberado', 'recurso-pav-portal-pcp': 'liberado', 'recurso-pav-portal-bll': 'oculto', 'recurso-pav-portal-comprasgov': 'em_breve' })
    expect(l.estado('pcp')).toBe('liberado')
    expect(l.estado('bll')).toBe('oculto')
    expect(l.estado('comprasgov')).toBe('em_breve')
    expect(l.estado('bnc')).toBe('em_breve')
  })
  it('programa não liberado para a conta: nenhum portal aparece', async () => {
    const l = await com({ 'pregao-ao-vivo': 'oculto', 'recurso-pav-portal-pcp': 'liberado' })
    expect(l.estado('pcp')).toBe('oculto')
  })
})
