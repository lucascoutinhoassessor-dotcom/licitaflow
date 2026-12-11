import {describe,expect,it} from 'vitest'
import {ORG_PILOTO_PLANILHAS,podeUsarPilotoPlanilhas} from './pilotoPlanilhasEngenharia'

const org={id:ORG_PILOTO_PLANILHAS,plano:'interno_equipe',suspensa:false,papel:'owner' as const}
const liberado={agentes:'liberado','recurso-agente-cotador':'liberado','recurso-planilhas-engenharia':'liberado'}
const base={org,organizacoes:[org],usuarioId:'a',sessaoUsuarioId:'a',carregando:false,estados:liberado}
describe('cerca de planilhas do piloto',()=>{
  it('permite organização exata no plano interno, membros editáveis e Cotador disponível',()=>{
    expect(podeUsarPilotoPlanilhas(base)).toBe(true)
    for(const papel of ['owner','admin','membro'] as const){
      const ativa={...org,papel}
      expect(podeUsarPilotoPlanilhas({...base,org:ativa,organizacoes:[ativa]})).toBe(true)
    }
  })
  it('exclui clientes e outros ambientes internos mesmo com liberações de plano/globais',()=>{
    for(const ativa of [{...org,id:'cliente',plano:'premium'},{...org,id:'outra-interna'},{...org,plano:'premium'}]){
      expect(podeUsarPilotoPlanilhas({...base,org:ativa,organizacoes:[org,ativa]})).toBe(false)
    }
  })
  it('não aceita organização selecionada não retornada nem divergência de função no servidor',()=>{
    expect(podeUsarPilotoPlanilhas({...base,organizacoes:[]})).toBe(false)
    expect(podeUsarPilotoPlanilhas({...base,organizacoes:[{...org,papel:'admin'}]})).toBe(false)
  })
  it('exige sessão ativa pareada e dados carregados, sem recuperação de senha',()=>{
    expect(podeUsarPilotoPlanilhas({...base,usuarioId:null})).toBe(false)
    expect(podeUsarPilotoPlanilhas({...base,sessaoUsuarioId:'b'})).toBe(false)
    expect(podeUsarPilotoPlanilhas({...base,carregando:true})).toBe(false)
  })
  it('bloqueia conta suspensa e função leitor',()=>{
    for(const ativa of [{...org,suspensa:true},{...org,papel:'leitor' as const}]){
      expect(podeUsarPilotoPlanilhas({...base,org:ativa,organizacoes:[ativa]})).toBe(false)
    }
  })
  it('não interpreta ausência, erro, piloto ou em breve como liberação do Cotador',()=>{
    for(const estados of [undefined,null,{}, {agentes:'oculto'}, {agentes:'em_breve'}, {agentes:'teste'}, {...liberado,'recurso-agente-cotador':'oculto'}]){
      expect(podeUsarPilotoPlanilhas({...base,estados})).toBe(false)
    }
  })
})
