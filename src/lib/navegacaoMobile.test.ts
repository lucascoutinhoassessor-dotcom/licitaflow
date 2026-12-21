import { describe, expect, it } from 'vitest'
import { filtrarItens } from './modulos'
import { IA, NAV_CONTA } from './navegacao'
import { separarNavegacaoMobile } from './navegacaoMobile'

describe('navegação mobile do LicitaForce', () => {
  it('mantém todas as rotas acessíveis uma única vez entre Mais e Perfil', () => {
    const { mais, perfil } = separarNavegacaoMobile(NAV_CONTA, IA)
    expect(mais.map(i => i.rota)).toEqual([
      '/app/agentes', '/mercados', '/app/documentos', '/app/mentoria', '/app/metas', '/app/quadro', '/app/avisos',
    ])
    expect(perfil.map(i => i.rota)).toEqual([
      '/app/empresas', '/app/equipe', '/app/plano', '/cobrancas', '/app/sugestoes', '/suporte', '/app/configuracoes',
    ])
    const rotas = [...mais, ...perfil].map(i => i.rota)
    expect(new Set(rotas).size).toBe(rotas.length)
    expect(rotas.slice().sort()).toEqual([...NAV_CONTA, IA].map(i => i.rota).sort())
  })
  it('preserva o filtro anterior e não reapresenta IA, mentoria ou outro item removido', () => {
    const conta = filtrarItens(NAV_CONTA, { documentos: 'oculto', mercados: 'oculto' }).filter(i => i.rota !== '/app/mentoria')
    const { mais, perfil } = separarNavegacaoMobile(conta, null)
    expect(mais.some(i => i.rota === '/app/documentos' || i.rota === '/app/mentoria' || i.rota === '/app/agentes')).toBe(false)
    expect(mais.some(i => i.rota === '/mercados')).toBe(false)
    expect(perfil.some(i => i.rota === '/app/equipe')).toBe(true)
  })
  it('mantém o estado em breve de uma rota', () => {
    const conta = filtrarItens(NAV_CONTA, { documentos: 'em_breve' })
    const emBreve = conta.find(i => i.rota === '/app/documentos')!
    const { mais } = separarNavegacaoMobile(conta, null)
    expect(emBreve.fase).toBe('em breve')
    expect(mais).toContain(emBreve)
  })
})
