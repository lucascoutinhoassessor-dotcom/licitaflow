import { describe,it,expect } from 'vitest'
import { funcoesParaAtivar, CONFIGURACOES_ATIVACAO, motivoDaLiberacao, tutorialDaFuncao, TUTORIAL_LIBERACAO } from './guiaAtivacao'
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


it('escolhe o tutorial do procedimento sem confundir trechos de palavras com IA',()=>{
  expect(tutorialDaFuncao('Copiar UASG e número da compra')).toBe(TUTORIAL_LIBERACAO)
  expect(tutorialDaFuncao('Oportunidades Copiar UASG')).toBe('buscar-oportunidades')
  expect(tutorialDaFuncao('Planilhas Copiar e exportar')).toBe('planilhas-uso')
  expect(tutorialDaFuncao('Análise de empresas Consultar contratos')).toBe('analise-empresas')
  expect(tutorialDaFuncao('Agentes de IA Leitor de editais')).toBe('leitor-edital')
  expect(tutorialDaFuncao('Conexão de IA')).toBe('configurar-ia')
})
it('considera portas compartilhadas, rotas individuais e dependências sem conceder acesso',()=>{
  const e:Record<string,string>={oportunidades:'oculto',processos:'oculto',relatorios:'oculto',
    'historico-precos':'oculto','analise-empresas':'oculto','pregao-ao-vivo':'oculto',
    'recurso-abrir-edital-portal':'liberado','recurso-inverter-ordem':'liberado','recurso-exportar-csv':'liberado',
    'recurso-monitorar-processo':'liberado','recurso-agente-sentinela':'oculto','recurso-pregao-instalador':'liberado'}
  const estado=(id:string)=>funcoesParaAtivar(e).find(f=>f.id===id)?.estado
  for(const id of ['recurso-abrir-edital-portal','recurso-inverter-ordem','recurso-exportar-csv','recurso-monitorar-processo','recurso-pregao-instalador'])
    expect(estado(id),id).toBe('oculto')
  e.processos='liberado'
  expect(estado('recurso-abrir-edital-portal')).toBe('liberado')
  expect(estado('recurso-monitorar-processo')).toBe('oculto')
  e['recurso-agente-sentinela']='em_breve'
  expect(estado('recurso-monitorar-processo')).toBe('em_breve')
  e['pregao-ao-vivo']='liberado'
  expect(estado('recurso-pregao-instalador')).toBe('liberado')
})

it('segue o mesmo padrão do programa para portais sem regra salva',()=>{
  const f=funcoesParaAtivar({'pregao-ao-vivo':'liberado'})
  expect(f.find(x=>x.id==='recurso-pav-portal-comprasgov')?.estado).toBe('liberado')
  expect(f.find(x=>x.id==='recurso-pav-portal-pcp')?.estado).toBe('em_breve')
})