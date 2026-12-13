import { extractText, getDocumentProxy } from 'unpdf'
import { afterEach, expect, it, vi } from 'vitest'
import { baixarRelatorioContratual, gerarRelatorioContratual } from './relatorioContratualPdf'

it('gera PDF financeiro paginado e com o recorte visível, sem perder detalhes de linhas longas', async () => {
  const linhas = Array.from({ length: 90 }, (_, n) => `NF ${n + 1} · Órgão de exemplo · A receber · R$ 1.500,00\nEmissão e vencimento no período selecionado.`)
  linhas.push('Descrição complementar enorme ' + 'Requisito declarado e informação adicional. '.repeat(40) + 'Fim da última NF.')
  const bytes = await gerarRelatorioContratual({
    titulo: 'Relatório Financeiro',
    escopo: 'Empresa: Exemplo | Período: 12/2026 | Faturas: A receber',
    secoes: [{ titulo: 'Faturas conforme o filtro', linhas }],
  })
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
  const { text, totalPages } = await extractText(bytes)
  expect(totalPages).toBeGreaterThan(2)
  expect(text[0]).toContain('Período: 12/2026')
  expect(text.join(' ')).toContain('Fim da última NF.')
  expect(text.join(' ')).toContain('NF 90')
  text.forEach((p, i) => expect(p).toContain(`Página ${i + 1} de ${totalPages}`))
})

it('gera relatório de contrato válido mesmo com texto colado e seções sem dados', async () => {
  const bytes = await gerarRelatorioContratual({
    titulo: 'Relatório do contrato 008/2026',
    escopo: 'Empresa: Exemplo; vigência em dezembro',
    secoes: [{ titulo: 'Identificação', linhas: ['Texto colado de edital — entrega em São Gonçalo. 🚚' + 'X'.repeat(1200)] },
      { titulo: 'Entregas', linhas: [], vazio: 'Sem entregas cadastradas.' }],
  })
  const { text } = await extractText(bytes.slice())
  expect(text.join(' ')).toContain('São Gonçalo')
  expect(text.join(' ')).toContain('Sem entregas cadastradas.')
  const pdf = await getDocumentProxy(bytes)
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const itens = (await (await pdf.getPage(i)).getTextContent()).items
      for (const item of itens) if ('str' in item && item.str.trim()) {
        expect(item.transform[4]).toBeGreaterThanOrEqual(45)
        expect(item.transform[4] + item.width).toBeLessThanOrEqual(550)
        expect(item.transform[5]).toBeGreaterThanOrEqual(30)
      }
    }
  } finally { await pdf.destroy() }
})


it('mantém indicadores separados, repete colunas na paginação e conserva os valores', async () => {
  const valores = ['R$ 120.000,00', 'R$ 60.000,00', 'R$ 0,00']
  const bytes = await gerarRelatorioContratual({
    titulo: 'Relatório Financeiro',
    escopo: 'Empresa: Exemplo',
    metadados: [{ rotulo: 'Empresa', valor: 'Exemplo' }, { rotulo: 'Período', valor: '12/2026' }],
    indicadores: { titulo: 'Resumo', grupos: [valores.map((valor, i) => ({ rotulo: 'Indicador ' + i, valor, detalhe: 'Etapa demonstrativa' }))] },
    notas: { titulo: 'Como interpretar', linhas: ['Não some etapas diferentes.'] },
    secoes: [{ titulo: 'Faturas', tabela: { colunas: [{ rotulo: 'Identificação', peso: 3 }, { rotulo: 'Valor da fatura', peso: 1, alinhar: 'direita' }],
      linhas: Array.from({ length: 75 }, (_, i) => [`Fatura ${i + 1}\nReferência desta fatura\nIdentificador ${i + 1001}`, 'R$ 3.100,72']) } }],
  })
  const { text, totalPages } = await extractText(bytes.slice())
  expect(totalPages).toBeGreaterThan(1)
  valores.forEach(v => expect(text[0]).toContain(v))
  expect(text[0]).toContain('Não some etapas diferentes.')
  expect(text.at(-1)).toContain('Fatura 75')
  text.forEach(p => expect(p).toContain('Valor da fatura'))
  for (let i = 1; i <= 75; i++) expect(text.some(p => new RegExp(`\\bFatura ${i}\\b`).test(p) && p.includes(`Identificador ${i + 1000}`))).toBe(true)
  const doc = await getDocumentProxy(bytes)
  try {
    const first = (await (await doc.getPage(1)).getTextContent()).items
    const marca = first.find(i => 'str' in i && i.str.includes('ACOMPANHAMENTO CONTRATUAL'))
    const titulo = first.find(i => 'str' in i && i.str === 'Relatório Financeiro')
    expect(marca && 'transform' in marca && titulo && 'transform' in titulo && (marca.transform[5] - titulo.transform[5] > titulo.height)).toBe(true)
  } finally { await doc.destroy() }
})

const deExemplo = { titulo: 'Relatório Financeiro', escopo: 'Empresa de teste', secoes: [] }

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

it('entrega os bytes reais ao app Android sem precisar de um clique em blob', async () => {
  const salvar = vi.fn()
  const criar = vi.spyOn(URL, 'createObjectURL')
  vi.stubGlobal('navigator', { userAgent: 'Android LicitaForceApp/1.0.5' })
  vi.stubGlobal('window', { LFSite: { salvar } })
  await baixarRelatorioContratual(deExemplo, 'contrato-ação/008')
  expect(salvar).toHaveBeenCalledTimes(1)
  const [nome, mime, base64] = salvar.mock.calls[0]
  expect(nome).toBe('contrato-acao-008.pdf')
  expect(mime).toBe('application/pdf')
  expect(atob(base64).slice(0, 5)).toBe('%PDF-')
  expect(criar).not.toHaveBeenCalled()
})

it('falha de forma visível quando o WebView não fornece a ponte nativa', async () => {
  vi.stubGlobal('navigator', { userAgent: 'Android LicitaForceApp/1.0.5' })
  vi.stubGlobal('window', {})
  await expect(baixarRelatorioContratual(deExemplo, 'financeiro')).rejects.toThrow('PDF indisponível')
})

it('mantém o download por link no Chrome Android, fora do aplicativo', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Android Chrome/130' })
  const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
  const criar = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf-teste')
  const revogar = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.stubGlobal('document', { createElement: () => link, body: { append: vi.fn() } })
  await baixarRelatorioContratual(deExemplo, 'financeiro-2026-12')
  expect(criar).toHaveBeenCalledWith(expect.objectContaining({ type: 'application/pdf' }))
  expect(link.href).toBe('blob:pdf-teste')
  expect(link.download).toBe('financeiro-2026-12.pdf')
  expect(link.click).toHaveBeenCalledOnce()
  expect(link.remove).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(revogar).toHaveBeenCalledWith('blob:pdf-teste')
})
