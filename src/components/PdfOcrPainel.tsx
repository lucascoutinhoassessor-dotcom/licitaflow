import { useRef, useState } from 'react'
import { ClipboardCopy, FileDown, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Textarea } from '@/components/ui'
import { PAGINAS_POR_LOTE_OCR } from '@/lib/pdfOcr'
import { baixarBlob } from '@/lib/pdfLeitor'
import type { usePdfOcr } from '@/hooks/usePdfOcr'

const nomeBase = (n: string) => n.replace(/[\\/:*?"<>|]/g, '-').slice(0, 140).replace(/\.pdf$/i, '') || 'documento'

export function PdfOcrPainel({ ocr, pagina, total, rotacao, termo, irPagina, original, nome }: { ocr: ReturnType<typeof usePdfOcr>; pagina: number; total: number; rotacao: number; termo?: string; irPagina: (pagina: number) => void; original: Uint8Array; nome: string }) {
  const campo = useRef<HTMLTextAreaElement>(null)
  const [salvando, setSalvando] = useState(false)
  const lidas = [...ocr.registros].filter(([, r]) => r.texto).map(([n]) => n)
  const leitura = ocr.registros.get(pagina)
  const fimLote = Math.min(total, pagina + PAGINAS_POR_LOTE_OCR - 1)
  const proxima = ocr.proximaPagina

  async function copiar() {
    if (!leitura?.texto) return
    try {
      await navigator.clipboard.writeText(leitura.texto)
      toast.success('Texto copiado.')
    } catch {
      campo.current?.focus()
      campo.current?.select()
      toast.info('O texto foi selecionado. Use Copiar no seu dispositivo.')
    }
  }

  async function salvarCopia() {
    setSalvando(true)
    try {
      const { criarPdfPesquisavel, descreverPaginas } = await import('@/lib/pdfPesquisavel')
      const r = await criarPdfPesquisavel(original, ocr.registros)
      baixarBlob(new Blob([r.bytes.slice()], { type: 'application/pdf' }), `${nomeBase(nome)}-pesquisavel.pdf`)
      toast.success(`Cópia pesquisável baixada com o texto ${r.paginas.length === 1 ? 'da página' : 'das páginas'} ${descreverPaginas(r.paginas)}. O original não foi alterado.`)
    } catch {
      toast.error('Não foi possível gerar a cópia pesquisável deste PDF (ele pode estar protegido). O texto continua disponível para copiar ou baixar em .txt.')
    } finally {
      setSalvando(false)
    }
  }

  async function baixarTexto() {
    const { textoOcrDoDocumento } = await import('@/lib/pdfPesquisavel')
    baixarBlob(new Blob([textoOcrDoDocumento(ocr.registros)], { type: 'text/plain;charset=utf-8' }), `${nomeBase(nome)}-texto.txt`)
  }

  return <section className="space-y-2 rounded-lg border bg-background p-2 text-sm" aria-label="Reconhecimento de texto do PDF">
    <p className="text-xs text-muted-foreground">O reconhecimento em português roda neste aparelho. O PDF e o texto não são enviados a nenhum servidor; confira números e trechos importantes no original.</p>
    {total > 1 && <p className="text-xs text-muted-foreground">Documentos longos são lidos em lotes de até {PAGINAS_POR_LOTE_OCR} páginas. Ao terminar, continue pela próxima página.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <Button tamanho="sm" variante="contorno" disabled={ocr.ocupado} onClick={() => void ocr.executar(pagina, false, rotacao)}>Reconhecer página {pagina}</Button>
      {fimLote > pagina && <Button tamanho="sm" variante="contorno" disabled={ocr.ocupado} onClick={() => void ocr.executar(pagina, true, rotacao)}>Reconhecer páginas {pagina}–{fimLote}</Button>}
      {!ocr.ocupado && proxima != null && proxima !== pagina && <Button tamanho="sm" variante="contorno" onClick={() => {
        irPagina(proxima)
        void ocr.executar(proxima, true, rotacao)
      }}>Continuar da página {proxima}</Button>}
      {ocr.ocupado && <Button tamanho="sm" variante="fantasma" onClick={ocr.cancelar}>Cancelar leitura</Button>}
    </div>
    {ocr.status && <p role="status" className="text-xs text-muted-foreground">{ocr.status}{ocr.ocupado && ocr.progresso !== null ? ` ${Math.round(ocr.progresso * 100)}%` : ''}</p>}
    {leitura?.texto && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium">Texto reconhecido · página {pagina}</p>
        <Button tamanho="sm" variante="fantasma" onClick={() => void copiar()}><ClipboardCopy className="h-4 w-4" />Copiar texto</Button>
      </div>
      {termo && <p className="text-xs text-muted-foreground">A busca encontrou “{termo}” no texto reconhecido desta página.</p>}
      <Textarea ref={campo} value={leitura.texto} readOnly rows={4} className="max-h-32" aria-label={`Texto reconhecido da página ${pagina}`} />
      {(leitura.confianca < 65 || leitura.limitado) && <p className="text-xs text-muted-foreground">{leitura.limitado ? 'O texto reconhecido foi limitado nesta página. ' : ''}{leitura.confianca < 65 ? 'Leitura incerta: compare com a imagem original.' : ''}</p>}
    </>}
    {lidas.length > 0 && <div className="space-y-1.5 rounded-md border border-dashed p-2">
      <p className="text-xs font-medium">Salvar o que foi reconhecido</p>
      <p className="text-xs text-muted-foreground">A cópia pesquisável é o mesmo PDF, com o texto gravado de forma invisível sob a imagem: dá para buscar (Ctrl+F) e selecionar trechos em qualquer leitor. O arquivo original continua igual e pode ser baixado em “Baixar original”.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button tamanho="sm" variante="contorno" carregando={salvando} disabled={ocr.ocupado} onClick={() => void salvarCopia()}><FileDown className="h-4 w-4" />Salvar cópia pesquisável (PDF)</Button>
        <Button tamanho="sm" variante="fantasma" disabled={ocr.ocupado} onClick={() => void baixarTexto()}><FileText className="h-4 w-4" />Baixar texto (.txt)</Button>
      </div>
      <p className="text-xs text-muted-foreground">{lidas.length === 1 ? '1 página reconhecida' : `${lidas.length} páginas reconhecidas`} até agora{!ocr.ocupado && proxima != null ? `. Para incluir as demais, continue a leitura da página ${proxima} antes de salvar.` : '.'}</p>
    </div>}
    {leitura && !leitura.texto && <p className="text-xs text-muted-foreground">Não foi possível reconhecer texto na página {pagina}. Confira se a imagem está nítida e na orientação correta.</p>}
  </section>
}
