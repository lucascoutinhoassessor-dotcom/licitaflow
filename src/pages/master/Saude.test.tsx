import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Saude from './Saude'

const { consulta } = vi.hoisted(() => ({ consulta: vi.fn() }))
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQuery: consulta, useQueryClient: () => ({}) }))
vi.mock('@/components/master/RotinasEBases', () => ({ default: () => null }))

const html = () => renderToStaticMarkup(<MemoryRouter><Saude /></MemoryRouter>)
const CAMPO = 'aria-label="Chave de acesso do Supabase"'
const resposta = (chave: object | null) => ({
  config: { tabela: true, chave, autocorrecao: false, ref: null, verificado_em: null, corrigido_em: null, correcao: null, faltas: [] },
  diagnostico: { modo: 'parcial', verificado_em: '2027-01-01T00:00:00Z', migracoes: { total: 0, aplicadas: 0, sem_verificacao: 0, problemas: [] }, plano: { aplicar: [], bloqueio: null }, configuracoes: [], resumo: { falhas: 0, atencao: 0 } },
  correcao: null,
})

it.each([
  ['sem chave', null, 'Salvar chave'],
  ['ativa', { origem: 'painel', final: 'a1a1' }, 'Chave ativa'],
  ['recusada', { origem: 'painel', final: 'a1a1', recusada: true }, 'Chave recusada'],
])('o campo da chave aparece com a chave %s', (_nome, chave, texto) => {
  consulta.mockReturnValue({ data: resposta(chave) })
  expect(html()).toContain(CAMPO)
  expect(html()).toContain(texto)
})

it('o campo da chave aparece mesmo quando a verificação falha', () => {
  consulta.mockReturnValue({ isError: true, error: new Error('A chave foi recusada') })
  expect(html()).toContain(CAMPO)
  expect(html()).toContain('A chave foi recusada')
})
