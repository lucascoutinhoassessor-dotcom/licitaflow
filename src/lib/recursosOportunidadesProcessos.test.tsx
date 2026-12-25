import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes } from 'react-router-dom'
import { StaticRouter } from 'react-router-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import CompraDetalhe from '@/pages/app/CompraDetalhe'
import LocalizarEdital from '@/components/LocalizarEdital'
import { BotaoEditalProcesso } from '@/components/BotaoEditalProcesso'
import OportunidadeDetalhe from '@/pages/app/OportunidadeDetalhe'
import { combinarEstadoMonitor, RECURSOS_OPORTUNIDADES_PROCESSOS, recursosDosSelosAtivos } from './recursosOportunidadesProcessos'

const dados = vi.hoisted(() => ({ estados: {} as Record<string, string>, consultas: new Map<string, boolean>(), dados: {} as Record<string, unknown>, falhouPncp: false }))
const estado = (id: string) => dados.estados[id] ?? 'liberado'
vi.mock('@/hooks/useModulos', () => ({
  useModulos: () => ({ estado, estados: dados.estados }),
  useRecursos: () => ({ estado, estados: dados.estados }),
  useEtiquetasFuncionalidades: () => () => undefined,
}))
vi.mock('@tanstack/react-query', () => ({ useQuery: ({ queryKey, enabled }: {queryKey: string[]; enabled: boolean}) => {
  dados.consultas.set(queryKey[0], enabled)
  return { isError: queryKey[0] === 'oportunidade' && dados.falhouPncp, error: new Error('Fonte temporariamente indisponível'), data: enabled === false ? undefined : (dados.dados[queryKey[0]] ?? (queryKey[0] === 'itens-edital-cobertura' ? { itens: [{ numeroItem: 1, temResultado: true }] } : undefined)), isSuccess: true }
} }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ podeEditar: true }) }))
vi.mock('@/components/PedidoConcorrentesApp', () => ({ PedidoConcorrentesApp: () => null }))
vi.mock('@/hooks/useDados', () => ({ useLista: () => ({ data: [] }) }))
vi.mock('@/hooks/useAdicionarOportunidade', () => ({ useAdicionarOportunidade: () => ({ ocupado: false }) }))
vi.mock('@/components/Situacoes', () => ({ useEmpresaPadrao: () => 'empresa-teste', SeletorEmpresa: () => null }))
vi.mock('@/components/AnotacoesOportunidade', () => ({ AnotacoesOportunidade: () => null }))
vi.mock('@/components/TarefasProcesso', () => ({ TarefasProcesso: () => null }))
vi.mock('@/components/EnviarAosMentorados', () => ({ EnviarAosMentorados: () => null }))
vi.mock('@/components/CodigoComprasnet', () => ({ default: () => null }))
vi.mock('@/components/CategoriasObjeto', () => ({ default: () => null }))
vi.mock('@/components/ArquivosEdital', () => ({ BotaoArquivos: () => <button>Edital e arquivos</button>, default: () => <div>Arquivos oficiais de teste</div> }))
vi.mock('@/components/ContagemDisputa', () => ({ default: () => null }))
vi.mock('@/components/Termometro', () => ({ CartaoTermometro: () => <div>Termômetro de teste</div> }))
vi.mock('@/components/ItensAcordeao', () => ({ default: () => <div>Itens publicados de teste</div> }))

function detalhe({ encerramento = '2000-01-01T10:00:00', portal = 'https://compras.example.org/edital', oficial = {} as Record<string, unknown> } = {}) {
  const compra = {
    numeroControlePNCP: '00000000000000-1-1/2026', anoCompra: 2026, sequencialCompra: 1, numeroCompra: '01',
    modalidadeNome: 'Pregão', modalidadeId: 6, objetoCompra: 'Compra teste',
    dataEncerramentoProposta: encerramento, linkSistemaOrigem: portal,
    orgaoEntidade: { cnpj: '00000000000000', razaoSocial: 'Órgão Teste' },
    unidadeOrgao: { municipioNome: 'São Gonçalo', ufSigla: 'RJ' },
    ...oficial,
  }
  return renderToStaticMarkup(<StaticRouter location={{ pathname: `/${compra.orgaoEntidade.cnpj}/${compra.anoCompra}/${compra.sequencialCompra}`, state: { compra } }}>
    <Routes><Route path="/:cnpj/:ano/:seq" element={<OportunidadeDetalhe />} /></Routes>
  </StaticRouter>)
}

beforeEach(() => { dados.estados = {}; dados.dados = {}; dados.falhouPncp = false; dados.consultas.clear() })

it('mantém como liberados os recursos de oportunidade e processo já existentes', () => {
  expect(new Set(RECURSOS_OPORTUNIDADES_PROCESSOS.map(r => r.id)).size).toBe(RECURSOS_OPORTUNIDADES_PROCESSOS.length)
  expect(RECURSOS_OPORTUNIDADES_PROCESSOS.every(r => r.padrao === 'liberado')).toBe(true)
})

it('aplica controles separados de concorrência, arquivos, portal e leitor de IA ao detalhe', () => {
  const liberado = detalhe()
  for (const texto of ['Empresas identificadas na compra', 'Edital e arquivos', 'Arquivos oficiais de teste', 'Ler edital com IA', 'Acessar no portal']) {
    expect(liberado).toContain(texto)
  }
  dados.estados['recurso-concorrentes-edital'] = 'oculto'
  dados.estados['recurso-arquivos-edital'] = 'oculto'
  dados.estados['recurso-abrir-edital-portal'] = 'em_breve'
  const parcial = detalhe()
  for (const texto of ['Empresas identificadas na compra', 'Edital e arquivos', 'Arquivos oficiais de teste', 'Acessar no portal']) {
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

it('mostra na oportunidade empresas vindas de PDF e propostas salvas antes de haver homologação, sem extensão', () => {
  dados.dados['itens-edital-cobertura'] = { itens: [] }
  const empresa = (cnpj: string, nome: string) => ({ cnpj, nome, valor: null, motivo: null, situacao: 'classificada' })
  dados.dados['atas-enviadas'] = [{ resultado: { itens: [
    { tipo: 'item', numero: 1, empresas: [empresa('11222333000181', 'Empresa do PDF')] },
    { tipo: 'item', numero: 2, fonte: 'portal', empresas: [empresa('10020030000108', 'Empresa da proposta salva')] },
  ] } }]
  // Sessão já ocorreu (prazo de propostas passado), sem homologação.
  const html = detalhe({ encerramento: '2020-01-01T10:00:00', portal: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra?compra=12345678901234567' })
  for (const texto of ['href="#empresas-identificadas"', 'Empresa do PDF', 'Empresa da proposta salva', 'Classificada', 'Lista parcial']) expect(html).toContain(texto)
  expect(html).not.toMatch(/Complementar a lista|Sincronizar propostas|Baixe a extensão|Importar ata|Enviar ata|<iframe/)
})

it('quadros sem dados não desaparecem e nem afirmam que não houve concorrentes', () => {
  dados.dados['itens-edital-cobertura'] = { itens: [] }
  const html = detalhe({ encerramento: '2020-01-01T10:00:00' })
  expect(html).toContain('Ainda não há empresas identificadas')
  expect(html).toContain('Isso não significa que não houve concorrentes')
  expect(html).not.toContain('Cadastro de reserva')
})

it('oportunidade recebendo propostas não mostra concorrentes, classificação nem consulta propostas; avisa discretamente', () => {
  dados.dados['itens-edital-cobertura'] = { itens: [{ numeroItem: 1, situacaoCompraItemNome: 'Em andamento', temResultado: false }] }
  dados.dados['oportunidade'] = { numeroControlePNCP: '00000000000000-1-1/2026', situacaoCompraId: 1, situacaoCompraNome: 'Divulgada no PNCP', existeResultado: false,
    dataAberturaProposta: '2020-01-01T10:00:00', dataEncerramentoProposta: '2099-01-01T10:00:00' }
  const html = detalhe({ encerramento: '2099-01-01T10:00:00' })
  expect(html).toContain('Recebendo propostas')
  expect(html).toContain('As propostas e a classificação dos participantes serão disponibilizadas conforme a divulgação oficial da contratação.')
  for (const texto of ['Empresas identificadas na compra', 'Classificação dos concorrentes', 'Ainda não há empresas identificadas', 'href="#empresas-identificadas"']) expect(html).not.toContain(texto)
  expect(dados.consultas.get('atas-compra')).toBe(false)
  expect(dados.consultas.get('atas-enviadas')).toBe(false)
  // Edital, arquivos e itens continuam disponíveis.
  for (const texto of ['Arquivos oficiais de teste', 'Itens publicados de teste', 'Edital e arquivos']) expect(html).toContain(texto)
})

it('situação oficial prevalece sobre a cópia da lista: revogada antes da disputa não mostra concorrentes', () => {
  dados.dados['itens-edital-cobertura'] = { itens: [] }
  dados.dados['oportunidade'] = { numeroControlePNCP: '00000000000000-1-1/2026', situacaoCompraId: 2, situacaoCompraNome: 'Revogada', dataEncerramentoProposta: '2099-01-01T10:00:00' }
  const html = detalhe({ encerramento: '2099-01-01T10:00:00' })
  expect(html).toContain('Revogada, anulada ou cancelada')
  expect(html).not.toContain('Empresas identificadas na compra')
})

it('pela rota padrão sem compra= usa o controle do PNCP e encontra empresas por ata e resultado', () => {
  dados.dados['atas-compra'] = { documentos: [], ocorrencias: [], itens: [{
    tipo: 'item', numero: 1, empresas: [{ cnpj: '10020030000108', nome: 'Empresa do PNCP', situacao: 'inabilitacao', motivo: 'Motivo documentado' }],
  }] }
  dados.dados['resultados-edital'] = [{ item: 1, cnpj: '11222333000181', nome: 'Empresa homologada', ordem: 1, valorTotal: 120 }]
  const html = detalhe()
  expect(dados.consultas.get('atas-enviadas')).toBe(false)
  expect(dados.consultas.get('atas-compra')).toBe(true)
  for (const texto of ['Empresa do PNCP', 'Empresa homologada', 'Motivo documentado', 'Inabilitada', 'Lista parcial']) expect(html).toContain(texto)
})

it('sem compra= do Comprasnet, carrega propostas pelo controle confirmado só no resumo, sem atribuir o número do item à força', () => {
  dados.dados['compra-id-por-controle'] = '93284507000302025'
  dados.dados['atas-enviadas'] = [{ resultado: { itens: [{ tipo: 'item', numero: 999, fonte: 'portal',
    empresas: [{ cnpj: '10020030000108', nome: 'Empresa da proposta localizada', situacao: 'inabilitacao', motivo: 'Motivo do portal' }],
  }] } }]
  const html = detalhe({ portal: 'https://www.compras.gov.br/' })
  expect(dados.consultas.get('compra-id-por-controle')).toBe(true)
  expect(dados.consultas.get('atas-enviadas')).toBe(true)
  expect(html).toContain('Empresa da proposta localizada')
  expect(html).toContain('Item 999 do Compras.gov.br')
  expect(html).not.toMatch(/Sincronizar propostas|Baixe a extensão|Importar ata|Enviar ata|<iframe/)
})

const controlePae = '59593430000107-1-000047/2025'
const compraPae = '93284507000302025'
const nomePae = 'PAE EDITORA E DISTRIBUIDORA DE LIVROS LTDA'
const cnpjPae = '01146871000180'
const fontePae = 'https://www.pncp.gov.br/app/editais/59593430000107/2025/47'
const pncpPae = { numeroControlePNCP: controlePae, anoCompra: 2025, sequencialCompra: 47, modalidadeId: 9, modalidadeNome: 'Inexigibilidade', modoDisputaId: 5,
  dataEncerramentoProposta: null, dataAberturaProposta: null, orgaoEntidade: { cnpj: '59593430000107', razaoSocial: 'Órgão contratante' } }

it('Localizar aponta PAE para documentos/resultado sem indicar que recebe propostas', () => {
  dados.dados['localizar-edital'] = { data: [{ ...pncpPae, numeroCompra: '30', unidadeOrgao: { ufSigla: 'SP' } }], total: 1 }
  vi.stubGlobal('sessionStorage', { getItem: () => JSON.stringify({ termos: ['932845'], uf: '' }) })
  let html: string
  try { html = renderToStaticMarkup(<StaticRouter location="/app/oportunidades"><LocalizarEdital /></StaticRouter>) }
  finally { vi.unstubAllGlobals() }
  expect(html).toContain('/app/oportunidades/59593430000107/2025/47#contratacao')
  expect(html).toContain('Ver documentos e resultado')
  expect(html).not.toMatch(/Recebendo propostas|Sessão encerrada/)
})

it('oportunidade confirma modalidade e mostra documentos e fornecedor da PAE sem consultar concorrentes', () => {
  dados.estados['recurso-concorrentes-edital'] = 'oculto'
  dados.dados['resultados-edital'] = [{ item: 1, cnpj: cnpjPae, nome: nomePae, ordem: null, valorTotal: 974550 }]
  const html = detalhe({ oficial: pncpPae })
  for (const texto of ['id="contratacao"', 'Arquivos oficiais de teste', 'Resultado publicado', nomePae, '974.550,00', fontePae]) expect(html).toContain(texto)
  expect(html).not.toMatch(/Ver empresas identificadas|Itens e concorrentes|Ver disputa no portal|Preparar proposta/)
  expect(dados.consultas.get('resultados-edital')).toBe(true)
  expect(dados.consultas.get('atas-compra')).toBe(false)
  expect(dados.consultas.get('atas-enviadas')).toBe(false)
})

it('se o PNCP falhar, oferece o mesmo controle oficial identificado pelo Compras.gov; não inventa modalidade', () => {
  dados.falhouPncp = true
  dados.dados['compra-id-por-controle'] = compraPae
  const html = renderToStaticMarkup(<StaticRouter location="/59593430000107/2025/47"><Routes>
    <Route path="/:cnpj/:ano/:seq" element={<OportunidadeDetalhe />} />
  </Routes></StaticRouter>)
  expect(html).toContain(`/app/compras/${compraPae}`)
  expect(html).toContain(fontePae)
  expect(html).not.toContain('Contratação direta')
})

function compraFederal(modalidade: Record<string, unknown> = {}) {
  dados.dados['compra-federal'] = {
    idCompra: compraPae, controle: controlePae, modalidade: 'Inexigibilidade', modalidadeIdPncp: 9, modoDisputaIdPncp: 5,
    numero: '30', ano: 2025, orgao: 'Órgão contratante',
    itens: [974550, 811680, 811680].map((valorTotal, i) => ({ numero: i + 1, descricao: 'Livro', resultados: [{ fornecedor: nomePae, cnpj: cnpjPae, valorTotal }] })), ...modalidade,
  }
  return renderToStaticMarkup(<StaticRouter location={`/app/compras/${compraPae}`}><Routes>
    <Route path="/app/compras/:idCompra" element={<CompraDetalhe />} />
  </Routes></StaticRouter>)
}

it('Ver compra da PAE mostra três resultados e documentos e aponta ao PNCP exato, não à disputa', () => {
  const html = compraFederal()
  expect(html).toContain(fontePae)
  expect(html).toContain('href="#contratacao"')
  expect(html).toContain('Arquivos oficiais de teste')
  expect(html.split(nomePae)).toHaveLength(4)
  expect(html).not.toMatch(/acompanhamento-compra|Ver disputa no portal|Classificação dos concorrentes/)
  expect(dados.consultas.get('atas-compra')).toBe(false)
  expect(dados.consultas.get('atas-enviadas')).toBe(false)
})

it('pregão, dispensa com disputa e dispensa sem modo informado preservam acompanhamento e concorrentes', () => {
  for (const [modalidadeIdPncp, modalidade, modoDisputaIdPncp] of [[6, 'Pregão', 1], [8, 'Dispensa', 4], [8, 'Dispensa', null]]) {
    const html = compraFederal({ modalidadeIdPncp, modalidade, modoDisputaIdPncp })
    expect(html).toContain('Ver disputa no portal')
    expect(html).toContain(`acompanhamento-compra?compra=${compraPae}`)
    expect(html).toContain('Empresas identificadas na compra')
    expect(html).not.toContain('Contratação direta')
  }
})

it('dispensa explicitamente sem disputa usa a vista direta e a permissão para arquivos segue em vigor', () => {
  dados.estados['recurso-arquivos-edital'] = 'oculto'
  const html = compraFederal({ modalidadeIdPncp: 8, modalidade: 'Dispensa', modoDisputaIdPncp: 5 })
  expect(html).toContain('Ver contratação no PNCP')
  expect(html).not.toContain('Arquivos oficiais de teste')
  expect(html).not.toContain('acompanhamento-compra')
})

it('Edital do processo abre a oportunidade no LicitaForce e só sai para o portal quando não há alternativa', () => {
  const botao = (pncp_controle: string | null, link_edital: string | null) => renderToStaticMarkup(<StaticRouter location="/"><BotaoEditalProcesso processo={{ id: 'p1', pncp_controle, link_edital }} /></StaticRouter>)
  const pncp = 'https://pncp.gov.br/app/editais/59593430000107/2025/47'
  for (const html of [botao(controlePae, pncp), botao(controlePae, null), botao(null, pncp)]) {
    expect(html).toContain('href="/app/oportunidades/59593430000107/2025/47"')
    expect(html).not.toContain('_blank')
  }
  const outro = 'https://portal.example.org/edital/1'
  expect(botao(null, outro)).toContain(`href="${outro}"`)
  dados.estados['/app/oportunidades'] = 'oculto'
  expect(botao(controlePae, pncp)).toContain(`href="${pncp}"`)
  dados.estados['recurso-abrir-edital-portal'] = 'oculto'
  expect(botao(controlePae, pncp)).toBe('')
})

it('quem chega pelo processo volta ao processo, inclusive se o PNCP falhar', () => {
  const abrir = (state?: object) => renderToStaticMarkup(<StaticRouter location={{ pathname: '/59593430000107/2025/47', state }}><Routes>
    <Route path="/:cnpj/:ano/:seq" element={<OportunidadeDetalhe />} />
  </Routes></StaticRouter>)
  for (const oficial of [pncpPae, { ...pncpPae, modalidadeId: 6, modalidadeNome: 'Pregão', modoDisputaId: 1 }]) {
    dados.dados['oportunidade'] = { ...oficial, numeroCompra: '30', objetoCompra: 'Livros', unidadeOrgao: { municipioNome: 'São Paulo', ufSigla: 'SP' } }
    expect(abrir({ processo: 'p1' })).toContain('href="/app/processos/p1"')
    expect(abrir({ processo: 'p1' })).not.toContain('Voltar às oportunidades')
    expect(abrir()).toContain('Voltar às oportunidades')
  }
  dados.dados = {}
  dados.falhouPncp = true
  expect(abrir({ processo: 'p1' })).toContain('Voltar ao processo')
})
