import { describe, expect, it } from 'vitest'
import { enderecoCorreto } from './pwa'

describe('enderecoCorreto', () => {
  it('o master fica no domínio próprio, em /master', () => {
    expect(enderecoCorreto('licitaforce.com.br', '/master')).toBeNull()
    expect(enderecoCorreto('licitaforce.com.br', '/master/entrar')).toBeNull()
    expect(enderecoCorreto('licitaforce.com.br', '/app')).toBeNull()
  })
  it('endereços antigos do master levam ao domínio próprio', () => {
    expect(enderecoCorreto('licitaforce-master.vercel.app', '/master/usuarios', '?x=1')).toBe('https://licitaforce.com.br/master/usuarios?x=1')
    expect(enderecoCorreto('licitaforce-master.vercel.app', '/')).toBe('https://licitaforce.com.br/master')
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/master/entrar')).toBe('https://licitaforce.com.br/master/entrar')
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/app/empresas')).toBe('https://licitaforce.com.br/app/empresas')
  })
  it('endereços antigos do site levam ao domínio próprio, master incluído', () => {
    expect(enderecoCorreto('licitaflow-prod.vercel.app', '/app/editais', '?q=1')).toBe('https://licitaforce.com.br/app/editais?q=1')
    expect(enderecoCorreto('licitaforce-app.vercel.app', '/master')).toBe('https://licitaforce.com.br/master')
    expect(enderecoCorreto('licitaforce-app.vercel.app', '/app/avisos', '?de=push')).toBe('https://licitaforce.com.br/app/avisos?de=push')
  })
  it('não redireciona em desenvolvimento nem em prévias', () => {
    expect(enderecoCorreto('localhost', '/master')).toBeNull()
    expect(enderecoCorreto('licitaflow-prod-abc123.vercel.app', '/master')).toBeNull()
  })
  it('app instalado pelo endereço antigo fica nele, para não abrir a barra do navegador', () => {
    expect(enderecoCorreto('licitaflow-prod.vercel.app', '/app/editais', '', true)).toBeNull()
    expect(enderecoCorreto('licitaforce-master.vercel.app', '/master', '', true)).toBeNull()
  })
})
