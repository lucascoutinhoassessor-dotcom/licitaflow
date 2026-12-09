import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes } from 'react-router-dom'
import { StaticRouter } from 'react-router-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import OportunidadeDetalhe from '@/pages/app/OportunidadeDetalhe'
import { combinarEstadoMonitor, RECURSOS_OPORTUNIDADES_PROCESSOS, recursosDosSelosAtivos } from './recursosOportunidadesProcessos'

const dados = vi.hoisted(() => ({ estados: {} as Record<string, string>, consultas: new Map<string, boolean>() }))
const estado = (id: string) => dados.estados[id] ?? 'liberado'
vi.mock('@/hooks/useModulos', () => ({ useModulos: () => ({ estado }), useRecursos: () => ({ estado }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: ({ queryKey, enabled }: {queryKey: string[]; enabled: boolean}) => {
  dados.consultas.set(queryKey[0], enabled)
  return { data: queryKey[0] === 'itens-edital-cobertura' ? { itens: [{ numeroItem: 1, temResultado: true }] } : undefined, isSuccess: true }
} }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ podeEditar: true }) }))
vi.mock('@/hooks/useDados', () => ({ useLista: () => ({ data: [] }) }))
vi.mock('@/hooks/useAdicionarOportunidade', () => ({ useAdicionarOportunidade: () => ({ ocupado: false }) }))
vi.mock('@/components/Situacoes', () => ({ useEmpresaPadrao: () => 'empresa-teste', SeletorEmpresa: () => null }))
vi.mock('@/components/AnotacoesOportunidade', () => ({ AnotacoesOportunidade: () => null }))
vi.mock('@/components/TarefasProcesso', () => ({ TarefasProcesso: () => null }))
vi.mock('@/components/EnviarAosMentorados', () => ({ EnviarAosMentorados: () => null }))
vi.mock('@/components/CodigoComprasnet', () => ({ default: () => null }))
vi.mock('@/components/CategoriasObjeto', () => ({ default: () => null }))
vi.mock('@/components/EmpresasDisputa', () => ({ default: () => <div>Empresas de teste na disputa</div> }))
vi.mock('@/components/ArquivosEdital', () => ({ BotaoArquivos: () => <button>Edital e arquivos</button>, default: () => <div>Arquivos oficiais de teste</div> }))
vi.mock('@/components/ContagemDisputa', () => ({ default: () => null }))
vi.mock('@/components/Termometro', () => ({ CartaoTermometro: () => <div>Termômetro de teste</div> }))
vi.mock('@/components/ItensAcordeao', () => ({ default: () => <div>Itens publicados de teste</div> }))
vi.mock('@/components/EnviarAta', () => ({ default: () => <div>Enviar ata de teste</div> }))
vi.mock('@/components/ConcorrentesItem', () => ({ PropostasDaCompra: ({ children }: { children: React.ReactNode }) => children }))

function detalhe() {
  const compra = {
    numeroControlePNCP: '00000000000000-1-1/2026', anoCompra: 2026, sequencialCompra: 1, numeroCompra: '01',
    modalidadeNome: 'Pregão', modalidadeId: 6, objetoCompra: 'Compra teste',
    dataEncerramentoProposta: '2000-01-01T10:00:00', linkSistemaOrigem: 'https://compras.example.org/edital',
    orgaoEntidade: { cnpj: '00000000000000', razaoSocial: 'Órgão Teste' },
    unidadeOrgao: { municipioNome: 'São Gonçalo', ufSigla: 'RJ' },
  }
  return renderToStaticMarkup(<StaticRouter location={{ pathname: '/00000000000000/2026/1', state: { compra } }}>
    <Routes><Route path="/:cnpj/:ano/:seq" element={<OportunidadeDetalhe />} /></Routes>
  </StaticRouter>)
}

beforeEach(() => { dados.estados = {}; dados.consultas.clear() })

it('mantém como liberados os recursos de oportunidade e processo já existentes', () => {
  expect(new Set(RECURSOS_OPORTUNIDADES_PROCESSOS.map(r => r.id)).size).toBe(RECURSOS_OPORTUNIDADES_PROCESSOS.length)
  expect(RECURSOS_OPORTUNIDADES_PROCESSOS.every(r => r.padrao === 'liberado')).toBe(true)
})

it('aplica controles separados de concorrência, arquivos, portal e leitor de IA ao detalhe', () => {
  const liberado = detalhe()
  for (const texto of ['Empresas de teste na disputa', 'Edital e arquivos', 'Arquivos oficiais de teste', 'Ler edital com IA', 'Acessar no portal']) {
    expect(liberado).toContain(texto)
  }
  dados.estados['recurso-concorrentes-edital'] = 'oculto'
  dados.estados['recurso-arquivos-edital'] = 'oculto'
  dados.estados['recurso-abrir-edital-portal'] = 'em_breve'
  const parcial = detalhe()
  for (const texto of ['Empresas de teste na disputa', 'Edital e arquivos', 'Arquivos oficiais de teste', 'Acessar no portal']) {
    expect(parcial).not.toContain(texto)
  }
  expect(parcial).toContain('Ler edital com IA')
  expect(parcial).toContain('Itens publicados de teste')
  expect(dados.consultas.get('resultados-edital')).toBe(false)
  expect(dados.consultas.get('atas-compra')).toBe(false)
  expect(dados.consultas.get('atas-enviadas')).toBe(false)
  dados.estados['recurso-agente-leitor'] = 'oculto'
  expect(detalhe()).not.toContain('Ler edital com IA')
})

it('cruza liberação do monitoramento com a Sentinela e filtra cada selo independentemente', () => {
  expect(combinarEstadoMonitor('liberado', 'liberado')).toBe('liberado')
  expect(combinarEstadoMonitor('liberado', 'em_breve')).toBe('em_breve')
  expect(combinarEstadoMonitor('em_breve', 'oculto')).toBe('oculto')
  dados.estados = { 'recurso-agente-radar': 'oculto', 'recurso-agente-sentinela': 'em_breve' }
  expect(recursosDosSelosAtivos(estado)).toEqual(['leitor-editais', 'cotador'])
})


it('mostra apenas os tipos de documento habilitados sem reabrir o estúdio quando ambos estão ocultos', () => {
  expect(detalhe()).toContain('Preparar proposta e declarações')
  dados.estados['recurso-modelos-declaracao'] = 'oculto'
  expect(detalhe()).toContain('Preparar proposta<')
  expect(detalhe()).not.toContain('Preparar proposta e declarações')
  dados.estados['recurso-modelo-proposta'] = 'oculto'
  expect(detalhe()).not.toContain('Preparar proposta')
  expect(detalhe()).not.toContain('Preparar declarações')
})
