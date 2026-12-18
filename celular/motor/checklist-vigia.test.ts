import { describe, expect, it } from 'vitest'
import { prepararChecklistVigia } from './checklist-vigia.js'

describe('orientações no Sentinela Android', () => {
  it('distingue login, vigia e notificações bloqueadas dos ajustes opcionais', () => {
    const r = prepararChecklistVigia({ vigiaLigado: false, portalLogado: false, permissoes: { notificacoes: false, bateria: false, sobrepor: false } })
    expect(r.itens.filter((i) => i.urgente).map((i) => i.id)).toEqual(['vigia', 'portal', 'notificacoes'])
    expect(r.resumo).toContain('3 ajustes necessários pendentes')
    expect(r.itens.find((i) => i.id === 'sobrepor')?.estado).toContain('Opcional')
  })

  it('não toma permissão do app ou ajuste do fabricante como comprovação de entrega', () => {
    const r = prepararChecklistVigia({ vigiaLigado: true, portalLogado: true, permissoes: { notificacoes: true, inicio: true }, inicioConferido: true })
    expect(r.itens.find((i) => i.id === 'canal')?.estado).toContain('Conferência manual')
    expect(r.itens.find((i) => i.id === 'inicio')?.estado).toContain('Android não confirma')
    expect(r.resumo).toContain('não confirma a entrega')
  })

  it('mantém a orientação manual com APK antigo', () => {
    const r = prepararChecklistVigia({ vigiaLigado: true, portalLogado: true, bateriaLegada: true })
    expect(r.itens.find((i) => i.id === 'notificacoes')?.estado).toContain('Não foi possível verificar')
    expect(r.itens.find((i) => i.id === 'bateria')?.estado).toContain('Sem otimização')
    expect(r.itens.some((i) => i.id === 'inicio')).toBe(false)
    expect(r.resumo).not.toContain('Nenhum bloqueio')
  })

  it('mostra o estado do canal e dá uma alternativa após negar notificações', () => {
    const negado = prepararChecklistVigia({ permissoes: { notificacoes: false, pedirNotificacoes: true, canalAvisos: true } })
    expect(negado.itens.find((i) => i.id === 'notificacoes')).toMatchObject({ liberado: false, alternativa: 'notificacoes-config' })
    expect(negado.itens.find((i) => i.id === 'canal')).toMatchObject({ liberado: true, urgente: false })

    const canalBloqueado = prepararChecklistVigia({ permissoes: { notificacoes: true, canalAvisos: false } })
    expect(canalBloqueado.itens.find((i) => i.id === 'canal')).toMatchObject({ liberado: false, urgente: true })
  })

  it('orienta pelo destino alternativo sem presumir que abrir Ajustes deu permissão', () => {
    const negado = prepararChecklistVigia({ permissoes: { bateria: false, sobrepor: false }, bateriaLegada: true })
    const bateria = negado.itens.find((i) => i.id === 'bateria')
    const sobrepor = negado.itens.find((i) => i.id === 'sobrepor')
    expect(bateria).toMatchObject({ liberado: false, alternativa: 'detalhes', passo: expect.stringContaining('exiba todos os apps') })
    expect(sobrepor).toMatchObject({ liberado: false, passo: expect.stringContaining('não garante') })
    expect(sobrepor?.urgente).toBeUndefined()
    const depoisDaVolta = prepararChecklistVigia({ permissoes: { bateria: true, sobrepor: true } })
    expect(depoisDaVolta.itens.find((i) => i.id === 'bateria')?.liberado).toBe(true)
    expect(depoisDaVolta.itens.find((i) => i.id === 'sobrepor')?.liberado).toBe(true)
  })

  it('oferece instruções para a Samsung com conferência manual, sem atalho de fabricante', () => {
    const checklist = prepararChecklistVigia({ permissoes: { inicio: true, marca: 'samsung', sobrepor: true } })
    const inicio = checklist.itens.find((i) => i.id === 'inicio')
    expect(inicio).toMatchObject({ confirmacaoManual: true, passo: expect.stringContaining('Apps que nunca entram em suspensão') })
    expect(inicio?.ajuste).toBeUndefined()
    expect(checklist.itens.find((i) => i.id === 'sobrepor')?.liberado).toBe(true)
  })
  it('vigia ligado e sessão detectada aparecem em verde, como os ajustes liberados', () => {
    const ok = prepararChecklistVigia({ vigiaLigado: true, portalLogado: true, permissoes: { notificacoes: true } })
    expect(ok.itens.find((i) => i.id === 'vigia')).toMatchObject({ liberado: true, urgente: false })
    expect(ok.itens.find((i) => i.id === 'portal')).toMatchObject({ liberado: true, urgente: false })
    const nao = prepararChecklistVigia({ vigiaLigado: false, portalLogado: false })
    expect(nao.itens.find((i) => i.id === 'vigia')).toMatchObject({ liberado: false, urgente: true })
    expect(nao.itens.find((i) => i.id === 'portal')).toMatchObject({ liberado: false, urgente: true })
  })
})
