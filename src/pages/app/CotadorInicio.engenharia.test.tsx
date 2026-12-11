import {PassThrough} from 'node:stream'
import {renderToPipeableStream} from 'react-dom/server'
import {StaticRouter} from 'react-router-dom/server'
import {describe,expect,it,vi} from 'vitest'
import {ORG_PILOTO_PLANILHAS} from '@/lib/pilotoPlanilhasEngenharia'
import CotadorInicio from './CotadorInicio'

const configuracao=vi.hoisted(()=>({id:'', estados:{agentes:'liberado','recurso-agente-cotador':'liberado','recurso-planilhas-engenharia':'liberado'}, plano:'interno_equipe', semSessao:false}))
vi.mock('@/providers/OrgProvider',()=>({useOrg:()=>{
  const org={id:configuracao.id,plano:configuracao.plano,suspensa:false,papel:'owner'}
  return {org,organizacoes:[org],empresa:{id:'e',razao_social:'Empresa Exemplo'}}
}}))
vi.mock('@/providers/AuthProvider',()=>({useAuth:()=>({user:{id:'u1'},session:configuracao.semSessao?null:{user:{id:'u1'}}})}))
vi.mock('@/hooks/useModulos',()=>({useModulos:()=>({estados:configuracao.estados})}))
vi.mock('@/hooks/useDados',()=>({useLista:()=>({data:[],isLoading:false})}))
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:{}})}))
vi.mock('@/lib/supabase',()=>({supabase:{}}))

function render() {
  return new Promise<string>((resolve,reject)=>{
    const output=new PassThrough()
    let html=''
    output.on('data',chunk=>{html+=chunk.toString()})
    output.on('end',()=>resolve(html))
    const stream=renderToPipeableStream(<StaticRouter location="/app/agentes/cotador"><CotadorInicio/></StaticRouter>,{onAllReady(){stream.pipe(output)},onError:reject})
  })
}
describe('entrada das planilhas no Cotador',()=>{
  it('oferece a planilha à organização autorizada sem mudar a lista de processos',async()=>{
    configuracao.id=ORG_PILOTO_PLANILHAS
    const html=await render()
    expect(html).toContain('Piloto interno')
    expect(html).toContain('Empresa Exemplo')
    expect(html).toContain('Escolha o processo')
  })
  it('não renderiza para outro cliente apesar de liberação de módulo/recursos',async()=>{
    configuracao.id='cliente'
    configuracao.plano='premium'
    const html=await render()
    expect(html).not.toContain('Planilhas de serviços e engenharia')
    expect(html).toContain('Escolha o processo')
  })
  it('não renderiza para o mesmo org sem sessão autenticada',async()=>{
    configuracao.id=ORG_PILOTO_PLANILHAS
    configuracao.plano='interno_equipe'
    configuracao.semSessao=true
    expect(await render()).not.toContain('Planilhas de serviços e engenharia')
  })
})
