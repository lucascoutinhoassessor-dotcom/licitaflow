import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useConferenciaHabilitacao as renderizarHook } from './useConferenciaHabilitacao'
import type { LeituraEdital } from '@/lib/leitor'

const { stub, chain } = vi.hoisted(() => {
  const chain = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), abortSignal: vi.fn(),
  }
  return { stub: {
    chave: '', org: { id: 'org' }, empresa: { id: 'empresa', org_id: 'org' },
    estados: { documentos: 'liberado' }, useQuery: vi.fn(), from: vi.fn().mockReturnValue(chain),
  }, chain }
})
vi.mock('react', () => ({ useState: () => [stub.chave, (v: string) => { stub.chave = v }] }))
vi.mock('@tanstack/react-query', () => ({ useQuery: stub.useQuery }))
vi.mock('@/hooks/useModulos', () => ({ useModulos: () => ({ estados: stub.estados, estado: () => stub.estados?.documentos }) }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ org: stub.org, empresa: stub.empresa }) }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: stub.from } }))

const leitura: LeituraEdital = {
  controle: '123-1-000001/2026', objeto: 'Objeto', modelo: '', created_at: '2026-12-10T10:00:00Z',
  documentos: [{ id: 'd', lido: true, titulo: 'Edital', url: 'https://pncp.gov.br' }],
  resultado: {
    resumo: '', datas: [], proposta: [], participacao: [], riscos: [],
    habilitacao: [{
      categoria: 'fiscal_trabalhista', exigencia: 'CNDT', detalhe: '',
      trecho: { texto: '6.2. Apresentar CNDT.', documento: 'd', conferido: true, pagina: 2 },
    }],
  },
}
function opts() { return stub.useQuery.mock.lastCall![0] }
beforeEach(() => {
  vi.clearAllMocks()
  stub.useQuery.mockReturnValue({ refetch: vi.fn() })
  stub.chave = ''
  stub.estados = { documentos: 'liberado' }
  stub.empresa = { id: 'empresa', org_id: 'org' }
})
describe('vínculo do cofre no Leitor', () => {
  it('não consulta sem solicitação ou ao trocar empresa/editais', () => {
    renderizarHook(leitura).iniciar()
    expect(opts().enabled).toBe(false)
    renderizarHook(leitura)
    expect(opts().enabled).toBe(true)
    renderizarHook({ ...leitura, controle: 'outro-edital' })
    expect(opts().enabled).toBe(false)
    stub.empresa.id = 'segunda'
    renderizarHook(leitura)
    expect(opts().enabled).toBe(false)
    expect(stub.from).not.toHaveBeenCalled()
  })
  it('não compara quando o módulo não estiver liberado ou empresa não for da org', () => {
    renderizarHook(leitura).iniciar()
    for (const estados of [{ documentos: 'oculto' }, { documentos: 'em_breve' }, undefined]) {
      stub.estados = estados
      expect(renderizarHook(leitura).permitido).toBe(false)
      expect(opts().enabled).toBe(false)
    }
    stub.estados = { documentos: 'liberado' }
    stub.empresa.org_id = 'alheia'
    expect(renderizarHook(leitura).empresa).toBeNull()
    expect(opts().enabled).toBe(false)
  })
  it('consulta certificados organizacionais no CNPJ ativo, sem baixar arquivos e com limite', async () => {
    renderizarHook(leitura).iniciar()
    renderizarHook(leitura)
    expect(opts().enabled).toBe(true)
    chain.abortSignal.mockResolvedValue({ data: Array.from({ length: 501 }, () => ({
      org_id: 'org', empresa_id: 'empresa', processo_id: null, categoria: 'certidao', nome: 'CNDT', validade: null, storage_path: 'orig.pdf',
    })) })
    const resultado = await opts().queryFn({ signal: new AbortController().signal })
    expect(stub.from).toHaveBeenCalledWith('documentos')
    expect(chain.eq.mock.calls).toEqual([['org_id', 'org'], ['empresa_id', 'empresa'], ['categoria', 'certidao']])
    expect(chain.is).toHaveBeenCalledWith('processo_id', null)
    expect(chain.limit).toHaveBeenCalledWith(501)
    expect(resultado.parcial).toBe(true)
    expect(resultado.referencias[2].situacao).toBe('sem_validade')
    expect(JSON.stringify(resultado)).not.toContain('orig.pdf')
  })
})
