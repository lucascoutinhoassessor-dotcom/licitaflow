import { describe, expect, it } from 'vitest'
import { GRUPOS_NAV, NAV_CONTA, NAV_PRINCIPAL } from './navegacao'
import { estadoDe, filtrarGrupos } from './modulos'
import { separarNavegacaoMobile } from './navegacaoMobile'

describe('Tarefas dentro de Processos', () => {
  it('remove o atalho avulso dos menus mesmo com os recursos liberados', () => {
    const estados = { processos: 'liberado', 'recurso-tarefas': 'liberado' }
    const negocios = filtrarGrupos(GRUPOS_NAV, estados).find(g => g.id === 'negocios')
    expect(negocios?.itens.some(i => i.rota === '/app/processos')).toBe(true)
    expect(negocios?.itens.some(i => i.rota === '/app/tarefas')).toBe(false)
    const mobile = separarNavegacaoMobile(NAV_CONTA, null)
    expect([...mobile.perfil, ...mobile.mais].map(i => i.rota)).not.toContain('/app/tarefas')
  })

  it('mantém a tela legada catalogada e com os mesmos controles de acesso', () => {
    expect(NAV_PRINCIPAL.find(i => i.rota === '/app/tarefas')?.rotulo).toBe('Tarefas')
    expect(estadoDe({ processos: 'liberado', 'recurso-tarefas': 'liberado' }, '/app/tarefas')).toBe('liberado')
    expect(estadoDe({ processos: 'liberado', 'recurso-tarefas': 'oculto' }, '/app/tarefas')).toBe('oculto')
    expect(estadoDe({ processos: 'oculto', 'recurso-tarefas': 'liberado' }, '/app/tarefas')).toBe('oculto')
  })
})
