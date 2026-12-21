import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PreviaModalidade } from './LiberacaoModalidade'
import { acessoModalidade, avisoDesligarModalidade } from './liberacaoModalidadeRegras'
const cliente={id:'fixture-a',nome:'Cliente fictício',plano:'pro'}
const atual={estado:'liberado' as const,orgs_teste:[],planos:[]}
const angular={estado:'teste' as const,orgs_teste:[],planos:['pro']}
const avulsa={...angular,planos:[],orgs_teste:[cliente.id]}

describe('liberação comercial por modalidade no Master',()=>{
 it('mostra origem do acesso, estado em breve, oculto e ausência de padrão',()=>{
  expect(acessoModalidade(atual,cliente,'oculto')).toBe('Liberada para todos')
  expect(acessoModalidade(angular,cliente,'oculto')).toBe('Liberada pelo plano')
  expect(acessoModalidade(avulsa,cliente,'oculto')).toBe('Liberada pela seleção avulsa')
  expect(acessoModalidade({...angular,orgs_teste:[cliente.id]},cliente,'oculto')).toContain('plano e pela seleção avulsa')
  expect(acessoModalidade(angular,{id:'outro',plano:'diferente'},'oculto')).toContain('Não liberada')
  expect(acessoModalidade({...atual,estado:'em_breve'},cliente,'oculto')).toContain('não pesquisável')
  expect(acessoModalidade({...atual,estado:'oculto'},cliente,'liberado')).toBe('Oculta')
  expect(acessoModalidade(undefined,cliente,'liberado')).toBe('Liberada pelo padrão atual')
  expect(acessoModalidade(undefined,cliente,'oculto')).toBe('Oculta no padrão atual')
 })
 it('distingue mudanças futuras ao desligar da regra avulsa',()=>{
  expect(avisoDesligarModalidade(atual,cliente)).toContain('Novos clientes')
  expect(avisoDesligarModalidade(angular,cliente)).toContain('novos clientes do plano')
  expect(avisoDesligarModalidade(avulsa,cliente)).toBe('Só a liberação avulsa deste cliente será removida.')
 })
 it('prévia é passiva, alerta impacto se atual for geral e não mostra seleção com fonte incerta',()=>{
  const ok=renderToStaticMarkup(<PreviaModalidade clientes={[cliente]} atual={atual} proposta={angular} semCadastro="oculto" indisponivel={false}/>)
  expect(ok).toContain('deixa de ter acesso')
  expect(ok).toContain('Cliente fictício')
  expect(ok).not.toMatch(/<(button|form)(\s|>)/)
  const erro=renderToStaticMarkup(<PreviaModalidade clientes={[cliente]} atual={atual} proposta={angular} semCadastro="oculto" indisponivel/>)
  expect(erro).toContain('Recarregue antes de salvar')
  expect(erro).not.toContain('Cliente fictício')
 })
})
