import { describe, expect, it } from 'vitest'
import { textoEmpresas, textoProcessos, textoUsuarios } from './planos'

describe('textos de limite do plano', () => {
  it('usa singular, plural e o gênero certo para ilimitado', () => {
    expect([textoEmpresas(1), textoEmpresas(10), textoEmpresas(null)]).toEqual(['1 empresa', '10 empresas', 'Empresas ilimitadas'])
    expect([textoUsuarios(1), textoUsuarios(3), textoUsuarios(null)]).toEqual(['1 usuário', '3 usuários', 'Usuários ilimitados'])
    expect([textoProcessos(1000), textoProcessos(null)]).toEqual(['1.000 processos', 'Processos ilimitados'])
  })
})
