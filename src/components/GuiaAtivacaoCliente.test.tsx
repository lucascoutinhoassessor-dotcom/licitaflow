import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { expect,it,vi } from 'vitest'
const s=vi.hoisted(()=>({estados:null as null|undefined|Record<string,string>,falha:false}))
vi.mock('@/hooks/useModulos',()=>({useModulos:()=>({...s,carregando:s.estados===null})}))
vi.mock('@/providers/OrgProvider',()=>({useOrg:()=>({empresas:[],podeAdministrar:false})}))
import GuiaAtivacaoCliente from './GuiaAtivacaoCliente'
const html=()=>renderToStaticMarkup(<StaticRouter location="/app"><GuiaAtivacaoCliente/></StaticRouter>)
it('a entrada mostra funções pendentes e o passo responsável sem conceder acesso',()=>{
  s.estados={oportunidades:'em_breve'};s.falha=false
  const h=html()
  expect(h).toContain('Libere e configure suas funções')
  expect(h).toContain('Encontrar oportunidades')
  expect(h).toContain('Em breve')
  expect(h).toContain('Peça ao responsável pela sua conta')
  expect(h).toContain('Ver todas as')
  expect(h).not.toContain('role="dialog"')
})
it('a falha de consulta conserva as liberações anteriores com aviso explícito',()=>{
  s.estados={oportunidades:'em_breve'};s.falha=true
  const h=html()
  expect(h).toContain('A última consulta falhou')
  expect(h).toContain('Encontrar oportunidades')
  expect(h).toContain('Em breve')
})
it('sem consulta confirmada oferece tutoriais sem inventar bloqueios',()=>{
  s.estados=undefined;s.falha=true
  const h=html()
  expect(h).toContain('Não foi possível confirmar as liberações')
  expect(h).toContain('Configuração e tutoriais')
  expect(h).not.toContain('funções aguardam liberação')
})
