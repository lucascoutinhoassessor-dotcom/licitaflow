import { describe, expect, it } from 'vitest'
import { descreverObjeto, impactoDaMigracao, nomeMigracao } from './saude'

describe('saúde do sistema (tela)', () => {
  it('descreve os objetos do banco em português', () => {
    expect(descreverObjeto('t:public.oportunidade_anotacoes')).toBe('tabela oportunidade_anotacoes')
    expect(descreverObjeto('c:public.processos.cotacao')).toBe('coluna processos.cotacao')
    expect(descreverObjeto('f:licitaflow_radar.buscar')).toBe('função licitaflow_radar.buscar')
    expect(descreverObjeto('p:public.oportunidade_anotacoes.oport_anot_ler')).toBe('regra de acesso oport_anot_ler (em oportunidade_anotacoes)')
  })
  it('mostra a data e o nome legível da migração', () => {
    expect(nomeMigracao('20261206160000_edital_ferramentas_anotacoes.sql')).toEqual({ data: '06/12/2026', nome: 'edital ferramentas anotacoes' })
    expect(nomeMigracao('x.sql')).toEqual({ data: '', nome: 'x.sql' })
  })
  it('diz quais funções do app ficam paradas', () => {
    expect(impactoDaMigracao({ faltando: ['t:public.oportunidade_anotacoes', 'p:public.oportunidade_anotacoes.oport_anot_ler', 'c:public.documento_anotacoes.tracos'] }))
      .toEqual(['Anotações da equipe nas oportunidades e processos', 'Grifos e notas no leitor de PDF'])
    expect(impactoDaMigracao({ faltando: ['t:public.desconhecida'] })).toEqual([])
  })
})
