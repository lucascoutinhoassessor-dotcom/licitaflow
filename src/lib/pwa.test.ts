import { describe, expect, it } from 'vitest'
import { enderecoCorreto } from './pwa'

describe('enderecoCorreto', () => {
  it('leva o master do site para o endereço próprio', () => {
    expect(enderecoCorreto('licitaforce-app.vercel.app', '/master/usuarios', '?x=1')).toBe('https://licitaforce-master.vercel.app/master/usuarios?x=1')
    expect(enderecoCorreto('licitaforce-app.vercel.app', '/master')).toBe('https://licitaforce-master.vercel.app/master')
  })
  it('mantém o app do usuário no site', () => {
    expect(enderecoCorreto('licitaforce.com.br', '/app')).toBeNull()
    expect(enderecoCorreto('licitaforce.com.br', '/mastersomething')).toBeNull()
  })
  it('devolve ao site o que não é master', () => {
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/app/empresas')).toBe('https://licitaforce.com.br/app/empresas')
    expect(enderecoCorreto('licitaforce-master.vercel.app', '/master/entrar')).toBeNull()
  })
  it('leva o endereço antigo do site para o novo', () => {
    expect(enderecoCorreto('licitaflow-prod.vercel.app', '/app/editais', '?q=1')).toBe('https://licitaforce.com.br/app/editais?q=1')
    expect(enderecoCorreto('licitaflow-prod.vercel.app', '/master')).toBe('https://licitaforce-master.vercel.app/master')
  })
  it('leva o endereço antigo do master para o novo', () => {
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/master/usuarios')).toBe('https://licitaforce-master.vercel.app/master/usuarios')
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/app')).toBe('https://licitaforce.com.br/app')
  })
  it('não redireciona em desenvolvimento nem em prévias', () => {
    expect(enderecoCorreto('localhost', '/master')).toBeNull()
    expect(enderecoCorreto('licitaflow-prod-abc123.vercel.app', '/master')).toBeNull()
  })
})

describe('enderecoCorreto no app instalado pelo endereço antigo', () => {
  it('fica no endereço antigo para não abrir a barra do navegador', () => {
    expect(enderecoCorreto('licitaflow-prod.vercel.app', '/app/editais', '', true)).toBeNull()
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/master/usuarios', '', true)).toBeNull()
  })
  it('ainda cruza entre site e master', () => {
    expect(enderecoCorreto('licitaflow-prod.vercel.app', '/master', '', true)).toBe('https://licitaforce-master.vercel.app/master')
    expect(enderecoCorreto('licitaflow-master.vercel.app', '/app', '', true)).toBe('https://licitaforce.com.br/app')
  })
})

describe('domínio próprio licitaforce.com.br', () => {
  it('leva o endereço da Vercel ao domínio próprio, mas não troca no app instalado por ele', () => {
    expect(enderecoCorreto('licitaforce-app.vercel.app', '/app/avisos', '?de=push')).toBe('https://licitaforce.com.br/app/avisos?de=push')
    expect(enderecoCorreto('licitaforce-app.vercel.app', '/app', '', true)).toBeNull()
    expect(enderecoCorreto('licitaforce.com.br', '/master')).toBe('https://licitaforce-master.vercel.app/master')
  })
})
