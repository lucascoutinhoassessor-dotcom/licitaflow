import { describe,it,expect } from 'vitest'
import { funcoesParaAtivar, CONFIGURACOES_ATIVACAO, motivoDaLiberacao } from './guiaAtivacao'
import { CATALOGO_RECURSOS } from './recursos'
import { CATALOGO_MODULOS } from './modulos'
import { CATALOGO_FILTROS } from './filtrosLiberacao'
import { encontrarTutorialAjuda } from './centralAjuda'
describe('guia de ativação',()=>{
  it('não inventa bloqueios enquanto carrega ou quando não confirmou a consulta',()=>{
    expect(funcoesParaAtivar(null)).toEqual([])
    expect(funcoesParaAtivar(undefined)).toEqual([])
  })
  it('mostra o catálogo inteiro sem conceder acesso e distingue liberação de em breve',()=>{
    const estados={'oportunidades':'em_breve','recurso-contratacoes-futuras':'liberado','filtro-uf':'oculto'}
    const antes=JSON.stringify(estados), f=funcoesParaAtivar(estados)
    expect(f).toHaveLength(CATALOGO_MODULOS.length+CATALOGO_RECURSOS.length+CATALOGO_FILTROS.length)
    expect(f.find(x=>x.id==='oportunidades')?.estado).toBe('em_breve')
    expect(f.find(x=>x.id==='filtro-uf')?.estado).toBe('oculto')
    expect(f.find(x=>x.id==='recurso-contratacoes-futuras')?.estado).toBe('oculto')
    expect(JSON.stringify(estados)).toBe(antes)
    expect(motivoDaLiberacao('oculto')).toContain('conferir')
    expect(motivoDaLiberacao('em_breve')).toContain('administração')
  })
  it('todos os procedimentos e funções levam a tutoriais existentes',()=>{
    for(const c of [...CONFIGURACOES_ATIVACAO,...funcoesParaAtivar({})])
      expect(encontrarTutorialAjuda(c.tutorial),c.tutorial).not.toBeNull()
    expect(CONFIGURACOES_ATIVACAO.map(c=>c.id)).toEqual(expect.arrayContaining(['empresa','equipe','ia','avisos','app','sentinela','permissoes','pregao']))
  })
})
