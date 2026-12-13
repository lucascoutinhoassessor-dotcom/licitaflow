import { describe, expect, it } from 'vitest'
import { aplicarLiberacao, filtrosParaConsulta } from './filtrosLiberacao'
import { filtrosExtras, type FiltrosOportunidades } from './filtrosOportunidades'
import { compraEmPortalLiberado, estadoPortal, portaisLiberados } from './portaisVisibilidade'
import type { CompraPNCP } from './pncp'
const f = {...filtrosExtras,situacao:'abertas'} as FiltrosOportunidades
describe('controle individual de portais de Oportunidades', () => {
  it('oculta só a Caixa por padrão e permite reativar pelo Master', () => {
    expect(portaisLiberados({})).not.toContain('caixa')
    expect(portaisLiberados({})).toContain('comprasnet')
    expect(filtrosParaConsulta(f, {'portal-oportunidades-caixa':'liberado'}).portais).toContain('caixa')
    expect(filtrosParaConsulta(f, {'portal-oportunidades-caixa':'oculto'}).portais).not.toContain('caixa')
  })
  it('não transforma uma seleção antiga só da Caixa em busca de todos', () => {
    expect(aplicarLiberacao({...f,portais:['caixa']},{}).portais).toEqual([])
    expect(filtrosParaConsulta({...f,portais:['caixa']},{}).portais).toEqual(['-1'])
    expect(filtrosParaConsulta({...f,portais:['caixa','comprasnet']},{}).portais).toEqual(['comprasnet'])
  })
  it('Em breve aparece como indisponível e Plano/cliente só entra se resolvido como liberado', () => {
    expect(estadoPortal({'portal-oportunidades-licitacoes-e':'em_breve'},'licitacoes-e')).toBe('em_breve')
    expect(portaisLiberados({'portal-oportunidades-licitacoes-e':'em_breve'})).not.toContain('licitacoes-e')
    expect(portaisLiberados({'portal-oportunidades-licitacoes-e':'teste'})).not.toContain('licitacoes-e')
    expect(portaisLiberados({'portal-oportunidades-licitacoes-e':'liberado'})).toContain('licitacoes-e')
  })
  it('oculta editais da Caixa em registros antigos classificados como outros', () => {
    const compra = {orgaoEntidade:{cnpj:'00360305000104'}, linkSistemaOrigem:null} as CompraPNCP
    expect(compraEmPortalLiberado(compra,{})).toBe(false)
    expect(compraEmPortalLiberado(compra,{'portal-oportunidades-caixa':'liberado'})).toBe(true)
  })
})
