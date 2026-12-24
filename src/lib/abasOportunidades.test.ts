import { describe, expect, it, vi } from 'vitest'
import { abaOportunidadesDaUrl, abasOportunidadesLiberadas, parametrosDaAba, ROTA_OPORTUNIDADES } from './abasOportunidades'
import { filtrarGrupos } from './modulos'
import { comAtalhosOportunidades, GRUPOS_NAV, itemNavAtivo, NAV_PRINCIPAL, rotaAtiva } from './navegacao'

const grupo = GRUPOS_NAV.find(g => g.id === 'oportunidades')!
const permissoes = {
  'recurso-sem-vencedor': 'liberado',
  'recurso-sem-propostas': 'liberado',
  'recurso-localizar-edital': 'liberado',
  'recurso-atas-registro-preco': 'liberado',
  'portal-oportunidades-pcp': 'liberado',
}
const rota = ROTA_OPORTUNIDADES

describe('atalhos de Oportunidades', () => {
  it('expõe cinco links e ícones distintos, sem criar novos módulos', () => {
    const { itens } = comAtalhosOportunidades(grupo, permissoes)
    expect(itens.map(i => i.rotulo)).toEqual(['Encontrar oportunidades', 'Itens sem vencedor', 'Sem propostas', 'Atas de registro de preço', 'Localizar edital'])
    expect(new Set(itens.map(i => i.icone)).size).toBe(5)
    expect(NAV_PRINCIPAL.filter(i => i.rota.startsWith(rota)).map(i => i.rota)).toEqual([rota])
  })

  it.each(['abertas', 'desertas', 'iminencia', 'atas', 'localizar'] as const)('abre e marca apenas a opção %s', aba => {
    const { itens } = comAtalhosOportunidades(grupo, permissoes)
    const params = parametrosDaAba(new URLSearchParams(), aba)
    expect(abaOportunidadesDaUrl(params)).toBe(aba)
    expect(itens.filter(i => itemNavAtivo(i, rota, params.toString(), itens)).map(i => i.rota)).toEqual([rota + '?' + params])
  })

  it('preserva os parâmetros de filtros e a URL antiga de publicadas hoje', () => {
    const anterior = new URLSearchParams('publicadas=hoje&uf=RJ')
    expect(abaOportunidadesDaUrl(anterior)).toBe('abertas')
    expect(parametrosDaAba(anterior, 'localizar').toString()).toBe('publicadas=hoje&uf=RJ&aba=localizar')
    expect(anterior.toString()).toBe('publicadas=hoje&uf=RJ')
  })

  it('recupera a aba de sessão legada apenas quando a URL não determina uma aba', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => 'desertas' })
    try {
      expect(abaOportunidadesDaUrl(new URLSearchParams())).toBe('desertas')
      expect(abaOportunidadesDaUrl(new URLSearchParams('aba=abertas'))).toBe('abertas')
      expect(abaOportunidadesDaUrl(new URLSearchParams('aba=nao-existe'))).toBe('abertas')
    } finally { vi.unstubAllGlobals() }
  })

  it('protege o módulo pai e mantém o estado em breve', () => {
    expect(filtrarGrupos([grupo], null)).toEqual([])
    const futuro = { ...grupo, itens: [{ ...grupo.itens[0], fase: 'em breve' }] }
    expect(comAtalhosOportunidades(futuro, permissoes)).toBe(futuro)
  })

  it('reusa a regra de liberação da aba e o requisito do portal para Sem propostas', () => {
    const estados = { ...permissoes, 'recurso-sem-vencedor': 'oculto', 'recurso-atas-registro-preco': 'oculto', 'recurso-localizar-edital': 'em_breve', 'portal-oportunidades-pcp': 'oculto' }
    expect(abasOportunidadesLiberadas(estados).map(([id]) => id)).toEqual(['abertas'])
    const { itens } = comAtalhosOportunidades(grupo, estados)
    expect(itens).toHaveLength(1)
    expect(itemNavAtivo(itens[0], rota, '?aba=iminencia', itens)).toBe(true)
  })

  it('mantém o grupo ativo no detalhe sem marcar uma de suas abas', () => {
    const { itens } = comAtalhosOportunidades(grupo, permissoes)
    const detalhe = rota + '/12345678901234/2026/1'
    expect(rotaAtiva(itens[0].rota, detalhe)).toBe(true)
    expect(itens.some(i => itemNavAtivo(i, detalhe, '', itens))).toBe(false)
  })
})
