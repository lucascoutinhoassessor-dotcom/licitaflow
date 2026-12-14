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

it('abre o funil após salvar, embora os dados do edital ainda estejam sendo buscados', async () => {
  let concluir!: (valor: object) => void
  m.preencher.mockReturnValue(new Promise(resolve => { concluir = resolve }))
  const pedido = useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  await expect(pedido).resolves.toBe(processo)
  expect(m.mutateAsync).toHaveBeenCalledWith({ dados: { empresa_id: 'empresa-teste', etapa: 'captacao' } })
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos')
  expect(m.navigate.mock.invocationCallOrder[0]).toBeLessThan(m.preencher.mock.invocationCallOrder[0])
  expect(m.preencher).toHaveBeenCalledWith(processo, compra, { itens: undefined })
  expect(m.invalidateQueries).not.toHaveBeenCalled()
  expect(m.success).toHaveBeenCalledTimes(1)
  expect(m.success).toHaveBeenCalledWith(expect.stringContaining('Buscando itens'))
  expect(m.trocarEmpresa).not.toHaveBeenCalled()
  concluir({})
  await vi.waitFor(() => {
    expect(m.success).toHaveBeenLastCalledWith(expect.stringContaining('Itens importados'), { id: 'aviso-teste' })
    for (const tabela of ['processos', 'processo_itens', 'prazos', 'tarefas', 'processo_eventos', 'contagem']) {
      expect(m.invalidateQueries).toHaveBeenCalledWith({ queryKey: [tabela] })
    }
  })
  expect(m.navigate).toHaveBeenCalledTimes(1)
})

it('mantém o filtro se o funil já mostra a empresa escolhida', async () => {
  m.empresa = { id: 'empresa-teste' }
  await useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  expect(m.trocarEmpresa).not.toHaveBeenCalled()
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos')
})

it('mostra o processo quando o filtro estava em outra empresa', async () => {
  m.empresa = { id: 'outra-empresa' }
  await useAdicionarOportunidade().adicionar(compra, 'empresa-teste')
  expect(m.trocarEmpresa).toHaveBeenCalledTimes(1)
  expect(m.trocarEmpresa).toHaveBeenCalledWith('empresa-teste')
  expect(m.trocarEmpresa.mock.invocationCallOrder[0]).toBeLessThan(m.navigate.mock.invocationCallOrder[0])
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos')
})

it('não navega nem troca a empresa se o processo não foi criado', async () => {
  m.empresa = { id: 'outra-empresa' }
  m.mutateAsync.mockRejectedValue(new Error('Não salvo'))
  await expect(useAdicionarOportunidade().adicionar(compra, 'empresa-teste')).rejects.toThrow('Não salvo')
  expect(m.preencher).not.toHaveBeenCalled()
  expect(m.trocarEmpresa).not.toHaveBeenCalled()
  expect(m.navigate).not.toHaveBeenCalled()
})

it('abre o funil se o processo foi criado mesmo que falhe a importação complementar', async () => {
  m.preencher.mockRejectedValue(new Error('Fonte indisponível'))
  await expect(useAdicionarOportunidade().adicionar(compra, 'empresa-teste')).resolves.toBe(processo)
  await vi.waitFor(() => {
    expect(m.warning).toHaveBeenCalledWith(expect.stringContaining('Puxar dados do edital'), { id: 'aviso-teste' })
    expect(m.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['processo_itens'] })
  })
  expect(m.navigate).toHaveBeenCalledTimes(1)
  expect(m.navigate).toHaveBeenCalledWith('/app/processos')
})
