import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { CATALOGO_RECURSOS, estadoRecurso } from '@/lib/recursos'
import { estadoPadraoDoItem, liberadoPara } from '@/components/master/Liberacao'
import EmpresasDisputa from '@/components/EmpresasDisputa'
import PotenciaisItem from '@/components/PotenciaisItem'
import type { ItemCompra } from '@/lib/filtrosOportunidades'

const { dados, executarQuery } = vi.hoisted(() => ({
  dados: { estados: {} as Record<string, string> | null | undefined },
  executarQuery: vi.fn(() => ({})),
}))
vi.mock('@/hooks/useModulos', () => ({
  useModulos: () => ({ estados: dados.estados }),
  useRecursos: () => ({ estados: dados.estados, estado: (id: string) => estadoRecurso(dados.estados, id) }),
}))
vi.mock('@tanstack/react-query', () => ({ useQuery: executarQuery }))

const lista = [
  'recurso-analise-participacoes-empresa',
  'recurso-oportunidade-potenciais-empresa',
]
const empresa = { cnpj: '00905760000300', nome: 'Papelaria Tributária', itens: 1, valor: 20 }
const tela = (jsx: React.ReactNode) => renderToStaticMarkup(<StaticRouter location="/">{jsx}</StaticRouter>)

beforeEach(() => { dados.estados = {}; executarQuery.mockClear() })

describe('controles explícitos para análise de empresas e oportunidades', () => {
  it.each(lista)('cadastra %s uma vez, mas começa oculto', id => {
    expect(CATALOGO_RECURSOS.filter(r => r.id === id)).toHaveLength(1)
    expect(estadoPadraoDoItem(id)).toBe('oculto')
    for (const e of [undefined, null, {}, { 'recurso-outra': 'liberado' }, { [id]: 'teste' }, { [id]: 'em_breve' }]) {
      expect(estadoRecurso(e, id)).toBe('oculto')
    }
    expect(estadoRecurso({ [id]: 'liberado' }, id)).toBe('liberado')
  })

  it('separa a liberação do cliente isolado e do plano liberado no Master', () => {
    const id = lista[0]
    const reg = { estado: 'teste' as const, orgs_teste: ['cliente-1'], planos: ['pro'] }
    expect(liberadoPara(undefined, { id: 'cliente-1', plano: 'pro' }, id)).toBe(false)
    expect(liberadoPara(reg, { id: 'cliente-1', plano: 'trial' }, id)).toBe(true)
    expect(liberadoPara(reg, { id: 'cliente-2', plano: 'trial' }, id)).toBe(false)
    expect(liberadoPara(reg, { id: 'cliente-2', plano: 'pro' }, id)).toBe(true)
  })

  it('mantém os dados da disputa mas retira o link quando a ficha ou seu módulo está oculto', () => {
    const arg = <EmpresasDisputa vencedoras={[empresa]} />
    for (const estados of [undefined, {}, { 'analise-empresas': 'liberado', 'recurso-analise-detalhes-empresa': 'oculto' }, { 'analise-empresas': 'oculto', 'recurso-analise-detalhes-empresa': 'liberado' }]) {
      dados.estados = estados
      expect(tela(arg)).toContain('Papelaria Tributária')
      expect(tela(arg)).not.toContain('href="/app/analise-empresas/')
      expect(tela(arg)).not.toContain('Selecione uma empresa')
    }
    dados.estados = { 'analise-empresas': 'liberado', 'recurso-analise-detalhes-empresa': 'liberado' }
    expect(tela(arg)).toContain('href="/app/analise-empresas/00905760000300"')
  })

  it('não consulta potenciais concorrentes quando o controle da oportunidade está oculto', () => {
    const item = { numeroItem: 1, descricao: 'papel sulfite' } as ItemCompra
    expect(tela(<PotenciaisItem item={item} />)).toBe('')
    expect(executarQuery).not.toHaveBeenCalled()
    dados.estados = { 'recurso-oportunidade-potenciais-empresa': 'liberado' }
    expect(tela(<PotenciaisItem item={item} />)).toContain('A participação nesta oportunidade não está confirmada.')
    expect(executarQuery).toHaveBeenCalled()
  })
})
