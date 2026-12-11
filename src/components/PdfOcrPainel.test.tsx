import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PdfOcrPainel } from './PdfOcrPainel'
import type { usePdfOcr } from '@/hooks/usePdfOcr'
import type { TextoReconhecidoPdf } from '@/lib/pdfOcr'

function ocr(registros: [number, TextoReconhecidoPdf][], proximaPagina: number | null = null) {
  return { registros: new Map(registros), status: '', progresso: null, ocupado: false, proximaPagina, executar: async () => {}, reconhecerBusca: async () => new Map(), cancelar: () => {} } as unknown as ReturnType<typeof usePdfOcr>
}
const render = (o: ReturnType<typeof usePdfOcr>, pagina = 1) => renderToStaticMarkup(<PdfOcrPainel ocr={o} pagina={pagina} total={20} rotacao={0} irPagina={() => {}} original={new Uint8Array()} nome="edital.pdf" />)

it('só oferece salvar depois que alguma página foi reconhecida', () => {
  const vazio = render(ocr([]))
  expect(vazio).not.toContain('Salvar cópia pesquisável')
  expect(vazio).toContain('não são enviados a nenhum servidor')
})

it('oferece a cópia pesquisável e o .txt, preservando o original e avisando as páginas que faltam', () => {
  const html = render(ocr([[1, { texto: 'Edital', confianca: 90, limitado: false, linhas: [] }], [2, { texto: '', confianca: 0, limitado: false }]], 9))
  expect(html).toContain('Salvar cópia pesquisável (PDF)')
  expect(html).toContain('Baixar texto (.txt)')
  expect(html).toContain('O arquivo original continua igual')
  expect(html).toContain('1 página reconhecida até agora. Para incluir as demais, continue a leitura da página 9 antes de salvar.')
})
