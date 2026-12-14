import { beforeEach, expect, it, vi } from 'vitest'
import type { CompraPNCP } from '@/lib/pncp'
import { useAdicionarOportunidade } from './useAdicionarOportunidade'

const m = vi.hoisted(() => ({
  empresa: null as { id: string } | null,
  mutateAsync: vi.fn(),
  preencher: vi.fn(),
  trocarEmpresa: vi.fn(),
  navigate: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  invalidateQueries: vi.fn(),
}))

vi.mock('react', () => ({ useState: () => [false, vi.fn()] }))
vi.mock('react-router-dom', () => ({ useNavigate: () => m.navigate }))
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ getQueryData: () => undefined, invalidateQueries: m.invalidateQueries }),
}))
vi.mock('sonner', () => ({ toast: { success: m.success, info: vi.fn(), warning: m.warning } }))
vi.mock('@/providers/OrgProvider', () => ({
  useOrg: () => ({ empresa: m.empresa, trocarEmpresa: m.trocarEmpresa }),
}))
vi.mock('@/hooks/useDados', () => ({ useSalvar: () => ({ salvar: { mutateAsync: m.mutateAsync } }) }))
vi.mock('@/lib/pncp', () => ({
  dadosProcesso: (_compra: unknown, empresaId: string) => ({ empresa_id: empresaId, etapa: 'captacao' }),
}))
vi.mock('@/lib/importarOportunidade', () => ({
  preencherProcesso: m.preencher,
  resumoPreenchimento: () => 'Itens importados',
}))

const compra = { numeroControlePNCP: 'compra-teste' } as CompraPNCP
const processo = { id: 'processo-teste', org_id: 'org-teste', empresa_id: 'empresa-teste' }

beforeEach(() => {
  vi.resetAllMocks()
  m.empresa = null
  m.success.mockReturnValue('aviso-teste')
  m.mutateAsync.mockResolvedValue(processo)
  m.preencher.mockResolvedValue({})
})

it('confirma o salvamento sem navegar e mantém Abrir processo no mesmo aviso após importar', async () => {
  let concluir!: (valor: object) => void
  m.preencher.mockReturnValue(new Promise(resolve => { concluir = resolve }))
  const pedido = useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  await expect(pedido).resolves.toBe(processo)
  expect(m.mutateAsync).toHaveBeenCalledWith({ dados: { empresa_id: 'empresa-teste', etapa: 'captacao' } })
  expect(m.navigate).not.toHaveBeenCalled()
  expect(m.preencher).toHaveBeenCalledWith(processo, compra, { itens: undefined })
  expect(m.invalidateQueries).not.toHaveBeenCalled()
  expect(m.success).toHaveBeenCalledTimes(1)
  const { action } = m.success.mock.calls[0][1]
  expect(m.success).toHaveBeenCalledWith(expect.stringContaining('Buscando itens'), { action })
  expect(action.label).toBe('Abrir processo')
  expect(m.trocarEmpresa).not.toHaveBeenCalled()
  concluir({})
  await vi.waitFor(() => {
    expect(m.success).toHaveBeenLastCalledWith(expect.stringContaining('Itens importados'), { id: 'aviso-teste', action })
    for (const tabela of ['processos', 'processo_itens', 'prazos', 'tarefas', 'processo_eventos', 'contagem']) {
      expect(m.invalidateQueries).toHaveBeenCalledWith({ queryKey: [tabela] })
    }
  })
  expect(m.navigate).not.toHaveBeenCalled()
  action.onClick()
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos/processo-teste')
})

it('abre o processo se o cliente clicar no aviso enquanto o edital ainda está carregando', async () => {
  let concluir!: (valor: object) => void
  m.preencher.mockReturnValue(new Promise(resolve => { concluir = resolve }))
  await useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  expect(m.navigate).not.toHaveBeenCalled()
  const { action } = m.success.mock.calls[0][1]
  action.onClick()
  concluir({})
  await vi.waitFor(() => expect(m.success).toHaveBeenCalledTimes(2))
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos/processo-teste')
})

it('mantém a empresa global quando o processo é criado para outra empresa escolhida', async () => {
  m.empresa = { id: 'outra-empresa' }
  await useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  expect(m.mutateAsync).toHaveBeenCalledWith({ dados: { empresa_id: 'empresa-teste', etapa: 'captacao' } })
  expect(m.trocarEmpresa).not.toHaveBeenCalled()
  expect(m.navigate).not.toHaveBeenCalled()
})

it('não navega nem troca a empresa se o processo não foi criado', async () => {
  m.empresa = { id: 'outra-empresa' }
  m.mutateAsync.mockRejectedValue(new Error('Não salvo'))
  await expect(useAdicionarOportunidade().adicionar(compra, 'empresa-teste')).rejects.toThrow('Não salvo')
  expect(m.preencher).not.toHaveBeenCalled()
  expect(m.success).not.toHaveBeenCalled()
  expect(m.trocarEmpresa).not.toHaveBeenCalled()
  expect(m.navigate).not.toHaveBeenCalled()
})

it('não navega se falhar a importação complementar e mantém a ação no aviso de falha', async () => {
  m.preencher.mockRejectedValue(new Error('Fonte indisponível'))
  await expect(useAdicionarOportunidade().adicionar(compra, 'empresa-teste')).resolves.toBe(processo)
  const { action } = m.success.mock.calls[0][1]
  await vi.waitFor(() => {
    expect(m.warning).toHaveBeenCalledWith(expect.stringContaining('Puxar dados do edital'), { id: 'aviso-teste', action })
    expect(m.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['processo_itens'] })
  })
  expect(m.navigate).not.toHaveBeenCalled()
  m.warning.mock.calls[0][1].action.onClick()
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos/processo-teste')
})

it('atualiza o mesmo aviso quando os itens estão parciais, sem confirmar importação completa', async () => {
  m.preencher.mockResolvedValue({ avisoItens: 'Itens ainda indisponíveis.' })
  await useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  const { action } = m.success.mock.calls[0][1]
  await vi.waitFor(() => expect(m.warning).toHaveBeenCalledWith(expect.stringContaining('Itens ainda indisponíveis'), { id: 'aviso-teste', action }))
  expect(m.success).toHaveBeenCalledTimes(1)
  expect(m.navigate).not.toHaveBeenCalled()
})
