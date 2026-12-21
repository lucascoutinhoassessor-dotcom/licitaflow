import { describe, expect, it } from 'vitest'
import { criarRascunhoAssistenteCentral, restaurarPerfilTextualCentral } from './centralConfiguracaoPadrao'

describe('perfil textual padrão da Central', () => {
  it('preenche os textos de novos rascunhos sem ligar canais ou conceder ferramentas', () => {
    const padrao=criarRascunhoAssistenteCentral()
    expect(padrao.nome).toBe('Assistente LicitaForce')
    expect(padrao.personalidade).toContain('Profissional')
    expect(padrao.instrucoes).toContain('somente informações e ferramentas autorizadas')
    expect(padrao.nome.length).toBeLessThanOrEqual(80)
    expect(padrao.personalidade?.length).toBeLessThanOrEqual(500)
    expect(padrao.instrucoes?.length).toBeLessThanOrEqual(2000)
    expect(padrao).toMatchObject({status:'desativado',versao:0,limite_diario:15,ferramentas:[],proativas:false})
    expect(criarRascunhoAssistenteCentral().ferramentas).not.toBe(padrao.ferramentas)
  })

  it('preserva estado, versão, cotas e permissões já existentes ao preparar a restauração', () => {
    const anterior={...criarRascunhoAssistenteCentral(),nome:'Meu assistente',personalidade:'Texto A',
      instrucoes:'Texto B',status:'pausado' as const,limite_diario:7,versao:19,ferramentas:['processos' as const,'notificacao_proativa' as const],proativas:true}
    const r=restaurarPerfilTextualCentral(anterior)
    expect(r.nome).toBe('Assistente LicitaForce')
    expect(r.personalidade).not.toBe(anterior.personalidade)
    expect(r.instrucoes).not.toBe(anterior.instrucoes)
    expect(r).toMatchObject({status:anterior.status,limite_diario:anterior.limite_diario,versao:anterior.versao,
      ferramentas:anterior.ferramentas,proativas:anterior.proativas})
    expect(anterior.nome).toBe('Meu assistente')
  })
})
