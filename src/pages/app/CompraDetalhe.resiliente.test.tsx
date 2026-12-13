import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes } from 'react-router-dom'
import { StaticRouter } from 'react-router-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import CompraDetalhe from './CompraDetalhe'
import OportunidadeDetalhe from './OportunidadeDetalhe'

const dados = vi.hoisted(() => ({ liberar: true, historico: true, leituras: new Map<string, boolean>(), fonte: {} as Record<string, unknown> }))
const estado = (id: string) => id === '/app/compras' && !dados.historico ? 'oculto' : id === 'recurso-concorrentes-edital' && !dados.liberar ? 'oculto' : 'liberado'
vi.mock('@/hooks/useModulos', () => ({ useModulos: () => ({ estado }), useRecursos: () => ({ estado }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: ({ queryKey: [k], enabled }: { queryKey: string[]; enabled: boolean }) => {
  if (enabled !== false || !dados.leituras.has(k)) dados.leituras.set(k, enabled)
  return { data: enabled === false ? undefined : dados.fonte[k], isError: k === 'oportunidade', isLoading: false, fetchStatus: 'idle', error: new Error('Timeout') }
} }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ podeEditar: true }) }))
vi.mock('@/components/PedidoConcorrentesApp', () => ({ PedidoConcorrentesApp: () => null }))
vi.mock('@/hooks/useDados', () => ({ useLista: () => ({ data: [] }) }))
vi.mock('@/hooks/useAdicionarOportunidade', () => ({ useAdicionarOportunidade: () => ({ ocupado: false }) }))
vi.mock('@/components/Situacoes', () => ({ useEmpresaPadrao: () => 'empresa-teste', SeletorEmpresa: () => null }))
vi.mock('@/components/ArquivosEdital', () => ({ BotaoArquivos: () => null, default: () => <p>Documentos oficiais acessíveis</p> }))

const id = '92663705900382025', controle = '03288908000483-1-000039/2025'
const fornecedor = 'PAPELARIA TRIBUTARIA LTDA'
const local = '/app/oportunidades/03288908000483/2025/39'
function render(path: string) {
  return renderToStaticMarkup(<StaticRouter location={path}><Routes>
    <Route path="/app/compras/:idCompra" element={<CompraDetalhe />} />
    <Route path="/app/oportunidades/:cnpj/:ano/:seq" element={<OportunidadeDetalhe />} />
  </Routes></StaticRouter>)
}
beforeEach(() => {
  dados.leituras.clear(); dados.liberar = true; dados.historico = true
  dados.fonte = { 'compra-federal': {
    controle, orgao: 'SESC-DF', modalidade: 'Pregão - Eletrônico', modalidadeIdPncp: 6,
    consulta: { contratacao: true, itens: false, resultados: true },
    itens: [{ numero: 143, descricao: 'Material publicado', resultados: [{ fornecedor, cnpj: '00905760000300', ordem: 1, valorTotal: 900 }] }],
  } }
})
it('o timeout do PNCP preserva documentos e oferece a compra oficialmente vinculada sem redirecionar', () => {
  dados.fonte['compra-id-por-controle'] = id
  const html = render(local)
  for (const t of ['Consulta da compra demorando', 'Documentos oficiais acessíveis', controle, `href="/app/compras/${id}"`, 'Ver registro no PNCP']) expect(html).toContain(t)
  expect(html).not.toMatch(/não foi encontrada|Ver disputa no portal/i)
  expect(dados.leituras.get('compra-id-por-controle')).toBe(true)
  delete dados.fonte['compra-id-por-controle']
  expect(render(local)).not.toContain('Abrir compra no sistema')
})
it('compra parcial mostra corretamente o fornecedor verificável e aviso, sem esperar marcas', () => {
  const html = render(`/app/compras/${id}?item=143`)
  for (const t of [fornecedor, 'Mostrando os dados disponíveis', 'por completo: itens', 'Ver documentos no PNCP']) expect(html).toContain(t)
  expect(dados.leituras.get('compra-marcas')).toBe(false)
})
it('sem autorização de concorrentes a compra mantém descrição, mas não exibe empresa, nem busca atas ou proposta', () => {
  dados.liberar = false
  const html = render(`/app/compras/${id}?item=143`)
  expect(html).toContain('Itens da compra')
  expect(html).toContain('Material publicado')
  expect(html).not.toMatch(/Classificação dos concorrentes|PAPELARIA TRIBUTARIA|Ver empresas identificadas/)
  for (const k of ['compra-marcas', 'atas-enviadas', 'atas-compra']) expect(dados.leituras.get(k)).toBe(false)
})

it('não consulta nem exibe o atalho de recuperação quando a compra federal não foi liberada', () => {
  dados.historico = false
  dados.fonte['compra-id-por-controle'] = id
  const html = render(local)
  expect(html).toContain('Documentos oficiais acessíveis')
  expect(html).not.toContain('Abrir compra no sistema')
  expect(dados.leituras.get('compra-id-por-controle')).toBe(false)
})
