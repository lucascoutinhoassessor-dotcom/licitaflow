import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import Financeiro, { useFinanceiro, type ResumoFinanceiro } from './Financeiro'

const mock = vi.hoisted(() => ({ query: vi.fn(), user: vi.fn(), rpc: vi.fn(), abortSignal: vi.fn() }))
vi.mock('@tanstack/react-query', () => ({ useQuery: mock.query }))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: mock.user }))
vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: mock.rpc },
  mensagemErro: (e: { message?: string } | null) => e?.message ?? '',
  semDados: () => new Error('Resposta vazia'),
}))
vi.mock('react-router-dom', () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }))
vi.mock('@/components/ui', () => {
  const Bloco = ({ children }: { children: React.ReactNode }) => <div>{children}</div>
  return { Aviso: Bloco, Badge: Bloco, Card: Bloco, Carregando: () => <span>Carregando</span>,
    CabecalhoPagina: ({ titulo }: { titulo: string }) => <h1>{titulo}</h1> }
})

const resumo: ResumoFinanceiro = {
  mrr: 19900, arr: 238800, ticket_medio: 19900, mrr_em_risco: 0,
  assinaturas: { ativas: 1, atrasadas: 0, pendentes: 0, canceladas_30d: 0, novas_30d: 0 },
  recebido_mes: 0, liquido_mes: 0, a_receber: 0, inadimplente: 0, clientes_inadimplentes: 0,
  suspensas_por_atraso: 0, receita_12m: [], por_plano: [], trials: { ativos: 0, vencendo_7d: 0, vencidos_sem_plano: 0 },
  gateway: { ativo: true, ambiente: 'production', dias_tolerancia: 0, bloquear_inadimplente: false },
}
const timeout = { message: 'A conexão foi interrompida ou demorou demais. Tente novamente.' }
const draw = (overrides = {}) => {
  mock.user.mockReturnValue({ user: { id: 'master-fixture' } })
  mock.query.mockReturnValue({ data: undefined, dataUpdatedAt: 0, failureCount: 0, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(), error: null, ...overrides })
  return renderToStaticMarkup(<Financeiro />)
}

describe('/master/financeiro', () => {
  it('expõe tentativa automática sem acusar uma migração ausente ou inventar valores', () => {
    const html = draw({ isError: true, error: timeout })
    expect(html).toContain('A consulta ao servidor demorou')
    expect(html).toContain('Tentar novamente')
    expect(html).not.toMatch(/migração|MRR/)
    expect(draw({ isLoading: true, isFetching: true, failureCount: 1 })).toContain('Tentando carregar')
  })
  it('distingue uma falha temporária com último resumo confirmado de uma perda de acesso', () => {
    const html = draw({ data: resumo, dataUpdatedAt: 1234000, isError: true, error: timeout })
    expect(html).toContain('Mostrando o último resumo confirmado')
    expect(html).toContain('MRR (receita recorrente)')
    const negado = draw({ data: resumo, isError: true, error: { status: 403, message: 'Acesso negado' } })
    expect(negado).toContain('Acesso negado')
    expect(negado).not.toMatch(/último resumo|MRR/)
  })
  it('limita retry a um para falhas temporárias, separa cache e usa a RPC com cancelamento', async () => {
    mock.user.mockReturnValue({ user: { id: 'master-fixture' } })
    mock.rpc.mockReturnValue({ abortSignal: mock.abortSignal })
    useFinanceiro()
    const opts = mock.query.mock.lastCall![0]
    expect(opts.queryKey).toEqual(['admin-financeiro', 'master-fixture'])
    expect(opts.retry(0, timeout)).toBe(true)
    expect(opts.retry(0, { status: 500 })).toBe(true)
    expect(opts.retry(1, timeout)).toBe(false)
    expect(opts.retry(0, { status: 403, code: '42501' })).toBe(false)
    expect(opts.retry(0, { status: 500, code: '42P01' })).toBe(false)
    const signal = new AbortController().signal
    mock.abortSignal.mockResolvedValue({ data: resumo, status: 200, error: null })
    await expect(opts.queryFn({ signal })).resolves.toBe(resumo)
    expect(mock.rpc).toHaveBeenCalledWith('admin_financeiro')
    expect(mock.abortSignal).toHaveBeenCalledWith(signal)
    mock.user.mockReturnValue({ user: null })
    useFinanceiro()
    expect(mock.query.mock.lastCall![0].enabled).toBe(false)
  })
})
