import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ResumoRadar, SugestaoRadar } from '@/lib/radar'

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } }, mensagemErro: (e: unknown) => String(e), semDados: () => new Error('sem dados') }))
const org = { id: 'o1', nome: 'Org' }
vi.mock('@/providers/OrgProvider', () => ({
  useOrg: () => ({ org, organizacoes: [org], trocarOrg: vi.fn(), podeEditar: true, podeAdministrar: true, empresa: null, empresas: [] }),
  useOrgOpcional: () => ({ org }),
}))
const estados: Record<string, string> = { 'recurso-fornecedores-ia': 'liberado', 'recurso-radar-automatico': 'oculto' }
vi.mock('@/hooks/useModulos', () => ({ useRecursos: () => ({ estados: {}, estado: (id: string) => estados[id] ?? 'liberado' }) }))
vi.mock('@/hooks/useTermometro', () => ({ useTermometroLiberado: () => false, useCapag: () => ({ data: undefined }), notaDe: () => null }))

const { default: Radar } = await import('./Radar')

const resumo: ResumoRadar = {
  limite: { limite: 3 },
  empresas: [{ empresa_id: 'e1', razao_social: 'Empresa Um', nome_fantasia: null, monitorada: true, motivo: null, palavras_chave: ['ventilador'], pendentes: 2, ultima_busca: null }],
} as unknown as ResumoRadar
const sugestao = (id: number, extra: Partial<SugestaoRadar> = {}): SugestaoRadar => ({
  id, org_id: 'o1', empresa_id: 'e1', controle: `00000000000191-1-00000${id}/2026`, objeto: `Aquisição de ventiladores ${id}`, orgao: 'Prefeitura X', uf: 'SP',
  modalidade: 6, valor: 10000, encerramento: '2099-01-01T10:00:00Z', pontuacao: 80, motivos: ['Palavra-chave: ventilador'], status: 'nova', processo_id: null,
  compra: null, created_at: '2026-12-18T00:00:00Z', decidido_em: null, ...extra,
} as unknown as SugestaoRadar)

function render(lista: SugestaoRadar[], total = lista.length) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  qc.setQueryData(['radar-resumo', 'o1'], resumo)
  qc.setQueryData(['radar-perfis', 'o1'], [])
  qc.setQueryData(['radar-contagens', 'o1', ''], { nova: 2, recomendada: 1, todas: 5, adicionada: 1, arquivada: 1, excluida: 1 })
  qc.setQueryData(['radar-sugestoes', 'o1', 'nova', '', 1, null], { lista, total })
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/app/agentes/radar']}><QueryClientProvider client={qc}><Radar /></QueryClientProvider></MemoryRouter>)
}

describe('Radar: visões, seleção e ações', () => {
  it('mostra as seis visões com as contagens do banco', () => {
    const html = render([sugestao(1), sugestao(2, { recomendada: true })])
    for (const v of ['Novas', 'Recomendadas', 'Todas', 'No funil', 'Arquivadas', 'Lixeira']) expect(html).toContain(v)
    expect(html).toMatch(/Recomendadas<span[^>]*>1</)
    expect(html).toMatch(/Todas<span[^>]*>5</)
  })

  it('cada oportunidade tem caixa de seleção, justificativa, menu e as ações rápidas', () => {
    const html = render([sugestao(1), sugestao(2, { recomendada: true })])
    expect(html).toContain('Selecionar esta página')
    expect((html.match(/aria-label="Selecionar oportunidade"/g) ?? []).length).toBe(2)
    expect(html).toContain('Por que o Radar sugeriu:')
    expect(html).toContain('Palavra-chave: ventilador')
    expect((html.match(/aria-label="Mais ações"/g) ?? []).length).toBe(2)
    expect(html).toContain('Adicionar ao funil')
    expect(html).toContain('Arquivar')
    expect(html).toContain('>Recomendada<')
  })

  it('lista vazia explica o que fazer, sem barra de seleção', () => {
    const html = render([])
    expect(html).toContain('Nenhuma oportunidade para avaliar agora')
    expect(html).not.toContain('Selecionar esta página')
  })
})
