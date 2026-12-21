import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Agentes from './Agentes'
import LeitorInicio, { GuardaLeitor, selecionarProcessosDoLeitor } from './LeitorInicio'

const { modulos, useLista } = vi.hoisted(() => ({
  modulos: { estados: {} as Record<string, string> | null, leitor: 'liberado' },
  useLista: vi.fn(),
}))
vi.mock('@/hooks/useModulos', () => ({
  useRecursos: () => ({ estados: modulos.estados, estado: (id: string) => id === 'recurso-agente-leitor' ? modulos.leitor : 'liberado' }),
  useEtiquetasFuncionalidades: () => () => undefined,
}))
vi.mock('@/hooks/useDados', () => ({ useLista }))
vi.mock('@/hooks/useEstadosAgentes', () => ({ useEstadosAgentes: () => ({}) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const processos = [
  { id: '1', numero: '50/2026', objeto: 'Papel A4', orgao_nome: 'Fundação Municipal', pncp_controle: '12345678000190-1-000095/2026', link_edital: null },
  { id: '2', numero: '', objeto: 'Água', orgao_nome: 'Prefeitura', pncp_controle: 'sem controle', link_edital: 'https://pncp.gov.br/app/editais/12345678000190/2026/96' },
  { id: '3', numero: '', objeto: 'Peças', orgao_nome: '', pncp_controle: 'inválido', link_edital: 'https://exemplo.test/oferta' },
]

function tela(location: string) {
  return renderToStaticMarkup(<StaticRouter location={location}><Routes>
    <Route path="/app/agentes" element={<Agentes />} />
    <Route path="/app/agentes/leitor" element={<GuardaLeitor><LeitorInicio /></GuardaLeitor>} />
    <Route path="/app/agentes/leitor/:cnpj/:ano/:seq" element={<GuardaLeitor><p>Detalhe existente</p></GuardaLeitor>} />
  </Routes></StaticRouter>)
}

beforeEach(() => {
  modulos.estados = {}
  modulos.leitor = 'liberado'
  useLista.mockReset()
  useLista.mockReturnValue({ data: processos })
})

describe('entrada própria do Leitor de editais', () => {
  it('faz o cartão abrir a rota própria e não carrega os processos na Central', () => {
    const html = tela('/app/agentes')
    expect(html).toContain('href="/app/agentes/leitor"')
    expect(html).not.toContain('href="#leitor"')
    expect(html).not.toContain('leitor-entrada')
    expect(useLista).not.toHaveBeenCalled()
  })
  it('oferece formulário PNCP e lista somente processos com destino resolvível', () => {
    const html = tela('/app/agentes/leitor')
    expect(html).toContain('Voltar à Central de assistentes')
    expect(html).toContain('href="/app/agentes"')
    expect(html).toContain('Link do edital ou número de controle PNCP')
    expect(html).toContain('href="/app/agentes/leitor/12345678000190/2026/95"')
    expect(html).toContain('href="/app/agentes/leitor/12345678000190/2026/96"')
    expect(html).not.toContain('Peças')
    expect(useLista).toHaveBeenCalledWith('processos', expect.objectContaining({ porEmpresa: false }))
  })
  it('preserva o link direto', () => {
    expect(tela('/app/agentes/leitor/12345678000190/2026/95')).toContain('Detalhe existente')
  })
  it.each(['oculto', 'em_breve'])('respeita %s no cartão, entrada e rota direta', estado => {
    modulos.leitor = estado
    expect(tela('/app/agentes')).not.toContain('href="/app/agentes/leitor"')
    expect(tela('/app/agentes/leitor')).not.toContain('leitor-entrada')
    expect(tela('/app/agentes/leitor/12345678000190/2026/95')).not.toContain('Detalhe existente')
    expect(useLista).not.toHaveBeenCalled()
  })
  it('espera a consulta do Master antes de montar a página', () => {
    modulos.estados = null
    expect(tela('/app/agentes/leitor')).not.toContain('leitor-entrada')
    expect(useLista).not.toHaveBeenCalled()
  })
  it('mantém o formulário se falhar a consulta dos processos', () => {
    useLista.mockReturnValue({ data: null, isError: true, refetch: vi.fn() })
    const html = tela('/app/agentes/leitor')
    expect(html).toContain('Tentar novamente')
    expect(html).toContain('leitor-entrada')
  })
  it('busca sem acentos, por termos em campos diferentes e por número', () => {
    expect(selecionarProcessosDoLeitor(processos, 'fundacao papel').map(p => p.id)).toEqual(['1'])
    expect(selecionarProcessosDoLeitor(processos, '50/2026').map(p => p.id)).toEqual(['1'])
    expect(selecionarProcessosDoLeitor(processos, 'Água').map(p => p.id)).toEqual(['2'])
    expect(selecionarProcessosDoLeitor(processos, 'nada')).toEqual([])
  })
})
