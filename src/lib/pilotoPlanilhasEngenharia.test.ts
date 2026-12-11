import { describe, expect, it } from 'vitest'
import { estadoPlanilhasEngenharia, podeUsarPlanilhasEngenharia } from './pilotoPlanilhasEngenharia'

const org = { id: 'org-1', plano: 'premium', suspensa: false, papel: 'owner' as const }
const liberado = { planilhas: 'liberado', 'recurso-planilhas-engenharia': 'liberado' }
const base = { org, organizacoes: [org], usuarioId: 'a', sessaoUsuarioId: 'a', carregando: false, estados: liberado }

describe('planilhas de engenharia controladas pelo master', () => {
  it('libera para qualquer cliente quando o master libera a tela e o recurso', () => {
    expect(estadoPlanilhasEngenharia(base)).toBe('liberado')
    for (const papel of ['owner', 'admin', 'membro'] as const) {
      const ativa = { ...org, papel }
      expect(podeUsarPlanilhasEngenharia({ ...base, org: ativa, organizacoes: [ativa] })).toBe(true)
    }
  })
  it('segue o estado do recurso: em breve mostra o aviso, oculto ou sem cadastro some', () => {
    expect(estadoPlanilhasEngenharia({ ...base, estados: { ...liberado, 'recurso-planilhas-engenharia': 'em_breve' } })).toBe('em_breve')
    expect(estadoPlanilhasEngenharia({ ...base, estados: { ...liberado, 'recurso-planilhas-engenharia': 'oculto' } })).toBe('oculto')
    expect(estadoPlanilhasEngenharia({ ...base, estados: { planilhas: 'liberado' } })).toBe('oculto')
  })
  it('a tela Planilhas oculta esconde também as planilhas de engenharia', () => {
    for (const planilhas of ['oculto', undefined]) {
      expect(estadoPlanilhasEngenharia({ ...base, estados: { 'recurso-planilhas-engenharia': 'liberado', ...(planilhas ? { planilhas } : {}) } })).toBe('oculto')
    }
  })
  it('consulta indisponível ou carregando não libera', () => {
    for (const estados of [undefined, null, {}]) expect(estadoPlanilhasEngenharia({ ...base, estados })).toBe('oculto')
    expect(estadoPlanilhasEngenharia({ ...base, carregando: true })).toBe('oculto')
  })
  it('exige sessão pareada e organização retornada pelo servidor com a mesma função', () => {
    expect(podeUsarPlanilhasEngenharia({ ...base, usuarioId: null })).toBe(false)
    expect(podeUsarPlanilhasEngenharia({ ...base, sessaoUsuarioId: 'b' })).toBe(false)
    expect(podeUsarPlanilhasEngenharia({ ...base, organizacoes: [] })).toBe(false)
    expect(podeUsarPlanilhasEngenharia({ ...base, organizacoes: [{ ...org, papel: 'admin' }] })).toBe(false)
  })
  it('bloqueia conta suspensa e função leitor', () => {
    for (const ativa of [{ ...org, suspensa: true }, { ...org, papel: 'leitor' as const }]) {
      expect(podeUsarPlanilhasEngenharia({ ...base, org: ativa, organizacoes: [ativa] })).toBe(false)
    }
  })
})
