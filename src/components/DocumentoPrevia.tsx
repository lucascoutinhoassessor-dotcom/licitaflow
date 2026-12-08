import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { Button, Select } from '@/components/ui'

/** Prévia do PDF final, sem gravar preferências ou anotações no cliente. */
export function DocumentoPrevia({ bytes, salvo = false }: { bytes: Uint8Array; salvo?: boolean }) {
  const [tentativa, setTentativa] = useState(0)
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [pagina, setPagina] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [largura, setLargura] = useState(500)
  const [erro, setErro] = useState('')
  const [renderizando, setRenderizando] = useState(true)
  const area = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const el = area.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setLargura(Math.max(160, entry.contentRect.width - 32)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let fechado = false
    let tarefa: ReturnType<typeof import('pdfjs-dist')['getDocument']> | undefined
    setPdf(null); setErro(''); setPagina(1); setRenderizando(true)
    void (async () => {
      try {
        const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
        if (fechado) return
        lib.GlobalWorkerOptions.workerSrc = workerUrl
        tarefa = lib.getDocument({ data: bytes.slice(), isEvalSupported: false, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' })
        const doc = await tarefa.promise
        if (!fechado) setPdf(doc)
      } catch (e) {
        if (!fechado) {
          setRenderizando(false)
          setErro(e instanceof Error && e.name === 'PasswordException'
            ? 'Este PDF é protegido por senha. Baixe o arquivo original para abri-lo com a senha.'
            : 'Não foi possível abrir a prévia. Você pode tentar novamente ou baixar o PDF.')
        }
      }
    })()
    return () => { fechado = true; void tarefa?.destroy() }
  }, [bytes, tentativa])

  useEffect(() => {
    if (!pdf || !canvas.current) return
    let fechado = false
    let tarefa: RenderTask | undefined
    const el = canvas.current
    setRenderizando(true)
    void (async () => {
      try {
        const pg = await pdf.getPage(pagina)
        if (fechado) return
        const escala = largura / pg.getViewport({ scale: 1 }).width * zoom
        const viewport = pg.getViewport({ scale: escala })
        const densidade = Math.min(window.devicePixelRatio || 1, 2)
        el.width = Math.ceil(viewport.width * densidade); el.height = Math.ceil(viewport.height * densidade)
        el.style.width = `${viewport.width}px`; el.style.height = `${viewport.height}px`
        tarefa = pg.render({ canvas: el, viewport, transform: [densidade, 0, 0, densidade, 0, 0] })
        await tarefa.promise
        if (!fechado) { setErro(''); setRenderizando(false) }
      } catch { if (!fechado) { setErro('Não foi possível mostrar esta página. Tente novamente ou baixe o PDF.'); setRenderizando(false) } }
    })()
    return () => { fechado = true; tarefa?.cancel() }
  }, [pdf, pagina, largura, zoom])

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
      <Button tamanho="sm" variante="contorno" disabled={!pdf || pagina <= 1} onClick={() => setPagina(p => p - 1)}>Anterior</Button>
      <span aria-live="polite" className="text-sm">Página {pagina} de {pdf?.numPages ?? '…'}</span>
      <Button tamanho="sm" variante="contorno" disabled={!pdf || pagina >= pdf.numPages} onClick={() => setPagina(p => p + 1)}>Próxima</Button>
      <Select aria-label="Zoom da prévia" className="w-auto sm:ml-auto" value={zoom} onChange={e => setZoom(Number(e.target.value))}><option value={1}>Ajustar à largura</option><option value={1.25}>Ampliar 125%</option><option value={1.5}>Ampliar 150%</option></Select>
    </div>
    <div ref={area} className="max-h-[42rem] min-h-64 overflow-auto rounded-xl border bg-slate-200 p-4">
      {erro && <div className="mb-3 space-y-2"><p role="alert" className="text-sm text-destructive">{erro}</p><Button tamanho="sm" variante="contorno" onClick={() => setTentativa(t => t + 1)}>Tentar abrir novamente</Button></div>}
      {renderizando && !erro && <p role="status" className="mb-3 text-sm text-slate-600">Preparando página…</p>}
      <canvas ref={canvas} aria-label={`Prévia da página ${pagina} do PDF ${salvo ? 'salvo' : 'final'}`} className="mx-auto bg-white shadow-lg" />
    </div>
    <p className="text-xs text-muted-foreground">{salvo ? 'Você está vendo o PDF salvo. O download mantém o arquivo original.' : 'Esta é a página do PDF final, com as mesmas quebras, margens e numeração do arquivo exportado.'}</p>
  </div>
}
