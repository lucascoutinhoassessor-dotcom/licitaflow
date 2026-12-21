import { describe, expect, it } from 'vitest'
import { comporProvisionamentoCentral, type ContextoProvisionamentoCentral } from './centralProvisionamentoPadrao'

const escopo={orgId:'org-A',empresaId:'emp-A',planoId:'plano-A'}
function construir(): ContextoProvisionamentoCentral {
  return {
    escopo,
    identidade:{usuarioId:'user-A',papel:'master',sessaoConfirmada:true,empresaAutorizada:true,perfilAutorizado:true,escopo},
    politica:{escopo,confirmada:true,limiteDiario:8,
      leituraNoPlano:{oportunidades:true,precos:true,pca:true,documentos:true,adicionar_funil:true,notificacao_proativa:true},
      leituraNaEmpresa:{oportunidades:true,precos:false,pca:true,documentos:true,adicionar_funil:true,notificacao_proativa:true},
      leituraNoRuntime:{oportunidades:true,pca:false,precos:true,documentos:true,adicionar_funil:true,notificacao_proativa:true}},
    configuracao:{estado:'ausente_confirmada'},
  }
}
const salvar = () => ({
  org_id:'org-A',empresa_id:'emp-A',nome:'Perfil da Empresa A',status:'pausado' as const,
  personalidade:null,instrucoes:'',limite_diario:5,ferramentas:['oportunidades','adicionar_funil','documentos'] as const,
  proativas:true,versao:4,
})

describe('padrões virtuais do assistente por plano e empresa',()=>{
  it('entrega textos de #224 preenchidos, limite do plano e interseção autorizada, sem ativação',()=>{
    const c=construir()
    const r=comporProvisionamentoCentral(c)
    expect(r).toMatchObject({estado:'padrao_virtual',limiteDiarioConfirmado:8,leiturasPublicasConfirmadas:['oportunidades'],
      perfil:{nome:'Assistente LicitaForce'},
      rascunhoPrimeiraConfiguracao:{status:'desativado',proativas:false,versao:0,limite_diario:8,ferramentas:['oportunidades']},
    })
    expect(JSON.stringify(r)).toContain('somente informações e ferramentas autorizadas')
  })

  it('mantém configuração explícita, nulos e vazios, versão e estado intactos',()=>{
    const c=construir(), atual=salvar()
    c.configuracao={estado:'existente',ficha:{...atual,ferramentas:[...atual.ferramentas]}}
    const antes=JSON.stringify(c)
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'personalizado',
      perfil:{nome:atual.nome,personalidade:null,instrucoes:''},
      limiteDiarioConfirmado:5,leiturasPublicasConfirmadas:['oportunidades'],rascunhoPrimeiraConfiguracao:null})
    expect(JSON.stringify(c)).toBe(antes)
  })

  it('não escreve quando a sessão cliente está autorizada',()=>{
    const c=construir()
    c.identidade!.papel='cliente'
    expect(comporProvisionamentoCentral(c)).toMatchObject({estado:'padrao_virtual',limiteDiarioConfirmado:8,rascunhoPrimeiraConfiguracao:null})
    c.identidade!.perfilAutorizado=false
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'sessao'})
  })

  it('não abre Master sem sessão confirmada nem permite empresa/organização de outro escopo',()=>{
    const c=construir()
    c.identidade!.sessaoConfirmada=false
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'sessao'})
    c.identidade!.sessaoConfirmada=true
    c.escopo={...c.escopo,orgId:'org-B'}
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'sessao'})
    c.escopo={...escopo,empresaId:'emp-B'}
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'sessao'})
  })

  it('não confunde leitura indisponível ou inconsistente com criação',()=>{
    const c=construir()
    c.configuracao={estado:'indisponivel'}
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'configuracao'})
    const ficha=salvar()
    c.configuracao={estado:'existente',ficha:{...ficha,versao:0,ferramentas:[...ficha.ferramentas]}}
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'configuracao'})
    c.configuracao={estado:'existente',ficha:{...ficha,empresa_id:'emp-B',ferramentas:[...ficha.ferramentas]}}
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'configuracao'})
  })

  it('exige plano atual atestado: troca reduz cota e não libera ferramenta nova em ficha existente',()=>{
    const c=construir(), ficha=salvar()
    c.configuracao={estado:'existente',ficha:{...ficha,ferramentas:[...ficha.ferramentas]}}
    c.escopo={...escopo,planoId:'plano-B'}
    c.identidade!.escopo=c.escopo
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'politica'})
    c.politica={escopo:c.escopo,confirmada:true,limiteDiario:2,
      leituraNoPlano:{pca:true},leituraNaEmpresa:{pca:true},leituraNoRuntime:{pca:true}}
    expect(comporProvisionamentoCentral(c)).toMatchObject({estado:'personalizado',limiteDiarioConfirmado:2,
      leiturasPublicasConfirmadas:[],rascunhoPrimeiraConfiguracao:null})
    expect(c.configuracao.ficha.ferramentas).toEqual(ficha.ferramentas)
  })

  it('plano sem cota não sugere ferramentas nem oferece operação de persistência',()=>{
    const c=construir()
    c.politica!.limiteDiario=0
    expect(comporProvisionamentoCentral(c)).toMatchObject({estado:'padrao_virtual',limiteDiarioConfirmado:0,
      leiturasPublicasConfirmadas:[],rascunhoPrimeiraConfiguracao:null})
    c.politica!.limiteDiario=NaN
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'politica'})
  })

  it('nega dados herdados ou ausência de confirmação e preserva teto inicial',()=>{
    const c=construir()
    c.politica!.limiteDiario=60
    c.politica!.leituraNoRuntime=Object.create({oportunidades:true})
    expect(comporProvisionamentoCentral(c)).toMatchObject({estado:'padrao_virtual',limiteDiarioConfirmado:15,leiturasPublicasConfirmadas:[]})
    c.politica!.confirmada=false
    expect(comporProvisionamentoCentral(c)).toEqual({estado:'bloqueado',motivo:'politica'})
  })
})
