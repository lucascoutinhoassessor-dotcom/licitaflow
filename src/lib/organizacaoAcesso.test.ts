import { describe, expect, it } from 'vitest'
import { selecionarOrganizacao } from './organizacaoAcesso'

const antiga = { id: 'antiga', suspensa: true }
const interna = { id: 'interna', suspensa: false }
const outra = { id: 'outra', suspensa: false }
const vinculos = [antiga, interna, outra]

describe('seleção de organização ao entrar', () => {
  it('prefere vínculo ativo mesmo se o salvo ou o primeiro for suspenso', () => {
    expect(selecionarOrganizacao(vinculos, antiga.id, true)).toEqual({ org: interna, explicita: false, preservarSelecao: true })
    expect(selecionarOrganizacao(vinculos, null, true).org).toBe(interna)
  })
  it('preserva a organização ativa já selecionada', () => {
    expect(selecionarOrganizacao(vinculos, outra.id, true).org).toBe(outra)
  })
  it('aceita a organização explícita somente com correspondência exata e ativa', () => {
    expect(selecionarOrganizacao(vinculos, interna.id, true, outra.id)).toEqual({ org: outra, explicita: true, preservarSelecao: false })
    for (const id of [antiga.id, 'OUtra', 'sem-vinculo']) {
      expect(selecionarOrganizacao(vinculos, interna.id, true, id).org).toBe(interna)
    }
  })
  it('mantém seleção original fora da entrada, inclusive em cobranças', () => {
    expect(selecionarOrganizacao(vinculos, antiga.id, false, interna.id)).toEqual({ org: antiga, explicita: false, preservarSelecao: false })
  })
  it('não inventa uma organização quando não existe vínculo ativo', () => {
    expect(selecionarOrganizacao([antiga], antiga.id, true, interna.id).org).toBe(antiga)
    expect(selecionarOrganizacao([], null, true, interna.id).org).toBeNull()
  })
})
