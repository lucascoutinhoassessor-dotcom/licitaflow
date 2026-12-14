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
})
