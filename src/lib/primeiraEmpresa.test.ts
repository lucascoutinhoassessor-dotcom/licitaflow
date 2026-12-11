import { afterEach, describe, expect, it, vi } from 'vitest'
import { etapaEntrada, pularPrimeiraEmpresa, pulouPrimeiraEmpresa } from './primeiraEmpresa'
import type { Papel } from '@/types/db'

const org = { id: 'o1', plano: 'profissional', papel: 'owner' as Papel, suspensa: false }
afterEach(() => vi.unstubAllGlobals())

describe('empresa opcional sem dispensar organização ou suspensões', () => {
  it('permite pular a primeira empresa como owner/admin e mantém a etapa inicial', () => {
    for (const papel of ['owner', 'admin'] as const) {
      expect(etapaEntrada({ ...org, papel }, 0, false)).toBe('empresa')
      expect(etapaEntrada({ ...org, papel }, 0, true)).toBe('painel')
      expect(etapaEntrada({ ...org, papel }, 1, false)).toBe('painel')
    }
  })
  it('não oferece cadastro a membros/leitores e ao ambiente interno', () => {
    for (const papel of ['membro', 'leitor'] as const) expect(etapaEntrada({ ...org, papel }, 0, false)).toBe('painel')
    expect(etapaEntrada({ ...org, plano: 'interno_equipe' }, 0, false)).toBe('painel')
  })
  it('não passa sem organização ou com organização suspensa mesmo após pulo', () => {
    expect(etapaEntrada(null, 0, true)).toBe('organizacao')
    expect(etapaEntrada({ ...org, plano: 'interno_equipe', suspensa: true }, 1, true)).toBe('suspensa')
  })
  it('isola preferência por usuário e organização quando localStorage está bloqueado', () => {
    const falhar = () => { throw new Error('armazenamento indisponível') }
    vi.stubGlobal('localStorage', { getItem: falhar, setItem: falhar })
    pularPrimeiraEmpresa('sem-storage', 'org-a')
    expect(pulouPrimeiraEmpresa('sem-storage', 'org-a')).toBe(true)
    expect(pulouPrimeiraEmpresa('outra-conta', 'org-a')).toBe(false)
    expect(pulouPrimeiraEmpresa('sem-storage', 'org-b')).toBe(false)
  })
  it('persiste em uma chave com o usuário e a organização, sem ler preferências alheias', () => {
    const dados = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => dados.get(key), setItem: (key: string, val: string) => dados.set(key, val) })
    pularPrimeiraEmpresa('pagante-a', 'org-a')
    expect(dados.get('lf-pular-primeira-empresa:pagante-a:org-a')).toBe('1')
    dados.set('lf-pular-primeira-empresa:pagante-b:org-b', '1')
    expect(pulouPrimeiraEmpresa('pagante-b', 'org-b')).toBe(true)
    expect(pulouPrimeiraEmpresa('pagante-a', 'org-b')).toBe(false)
  })
})
