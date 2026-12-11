import { useEffect, useId, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { Button } from '@/components/ui'
import { indiciosNaPagina } from '@/lib/conferenciaOcorrenciasPdf'
import { aguardarOcr, criarLeitorOcr, PAGINAS_POR_LOTE_OCR, textoNativoPdf } from '@/lib/pdfOcr'

const MAXIMO_BYTES = 50 * 1024 * 1024

export function ConferenciaOcorrenciasPdf({ cnpj }: { cnpj: string }) {
  const id = useId()
  const revisaoArquivo = useRef(0)
  const [selecionado, setSelecionado] = useState<{ arquivo: File; revisao: number } | null>(null)
  const [erro, setErro] = useState('')
  return <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-xl border p-4">
    <h2 id={id} className="font-semibold">Conferir ata ou termo em PDF</h2>
    <p className="text-sm text-muted-foreground">Escolha um PDF de julgamento ou habilitação, inclusive digitalizado. A leitura é local e não envia nem salva o arquivo ou o texto. Confira no original a decisão, o item e o vínculo com este CNPJ. Esta ferramenta não registra ocorrências.</p>
    <label className="block text-sm">
      <span className="mb-1 block">Escolher PDF (até 50 MB)</span>
      <input type="file" accept=".pdf,application/pdf" className="block w-full max-w-full text-sm"
        onChange={e => {
          const novo = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!novo) return
          setSelecionado(null)
          if (!novo.size || novo.size > MAXIMO_BYTES) { setErro('Escolha um PDF não vazio de até 50 MB.'); return }
          setErro('')
          setSelecionado({ arquivo: novo, revisao: ++revisaoArquivo.current })
        }} />
    </label>
    {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
    {selecionado && <CarregarPdf key={selecionado.revisao} arquivo={selecionado.arquivo} cnpj={cnpj} limpar={() => setSelecionado(null)} />}
  </section>
}

function CarregarPdf({ arquivo, cnpj, limpar }: { arquivo: File; cnpj: string; limpar: () => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [erro, setErro] = useState('')
  useEffect(() => {
    let encerrado = false
    let tarefa: ReturnType<typeof import('pdfjs-dist')['getDocument']> | undefined
    setDoc(undefined)
    setErro('')
    void (async () => {
      try {
        const bytes = await arquivo.arrayBuffer()
        const [lib, { default: workerUrl }] = await Promise.all([
          import('pdfjs-dist/legacy/build/pdf.mjs'),
          import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
        ])
        if (encerrado) return
        lib.GlobalWorkerOptions.workerSrc = workerUrl
        tarefa = lib.getDocument({ data: bytes, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', enableXfa: false, maxImageSize: 30_000_000 })
        const novoDoc = await tarefa.promise
        if (!encerrado) setDoc(novoDoc)
      } catch (e) {
        if (!encerrado) setErro(typeof e === 'object' && e !== null && 'name' in e && e.name === 'PasswordException'
          ? 'Este PDF está protegido por senha. Use uma cópia que possa ser aberta para leitura.'
          : 'Não foi possível abrir o PDF selecionado. Confira o arquivo.')
      }
    })()
    return () => { encerrado = true; void tarefa?.destroy().catch(() => {}) }
  }, [arquivo])

  return <div className="space-y-2 border-t pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 break-all text-sm font-medium">{arquivo.name}</span>
      <Button variante="contorno" tamanho="sm" type="button" onClick={limpar}>Remover PDF</Button>
    </div>
    {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p>
      : doc ? <LerLote doc={doc} cnpj={cnpj} />
        : <p role="status" className="text-sm">Abrindo o PDF localmente…</p>}
  </div>
}

type PaginaLida = { numero: number; texto: string; usandoOcr: boolean; limitado: boolean }
const MAXIMO_TEXTO_NATIVO = 64_000

function LerLote({ doc, cnpj }: { doc: PDFDocumentProxy; cnpj: string }) {
  const campo = useId()
  const forcarCampo = useId()
  const rodada = useRef<AbortController | null>(null)
  const [inicio, setInicio] = useState('1')
  const [forcarOcr, setForcarOcr] = useState(false)
  const [lidas, setLidas] = useState<PaginaLida[]>([])
  const [status, setStatus] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [faixa, setFaixa] = useState('')
  useEffect(() => () => { const c = rodada.current; rodada.current = null; c?.abort() }, [])

  async function ler() {
    const primeira = Number(inicio)
    if (rodada.current || !Number.isInteger(primeira) || primeira < 1 || primeira > doc.numPages) return
    const ultima = Math.min(doc.numPages, primeira + PAGINAS_POR_LOTE_OCR - 1)
    const c = new AbortController()
    rodada.current = c
    const leitor = criarLeitorOcr(c.signal, () => {})
    let expirou = false
    let proxima = primeira
    let falhou = false
    const timer = window.setTimeout(() => { expirou = true; c.abort() }, 120_000)
    setOcupado(true)
    setLidas([])
    setFaixa(`Páginas ${primeira} a ${ultima} · total de ${doc.numPages}`)
    try {
      for (let n = primeira; n <= ultima && !c.signal.aborted; n++) {
        setStatus(`Lendo página ${n} de ${ultima}…`)
        const pg = await aguardarOcr(doc.getPage(n), c.signal)
        const nativo = (await aguardarOcr(textoNativoPdf(pg), c.signal)).trim()
        const usandoOcr = forcarOcr || nativo.length < 80
        const reconhecido = usandoOcr ? await leitor.ler(pg, 0) : undefined
        // Em páginas de imagem com rodapé selecionável, preserve este texto junto ao OCR.
        const texto = nativo.slice(0, MAXIMO_TEXTO_NATIVO) + (reconhecido?.texto ? `\n${reconhecido.texto}` : '')
        if (rodada.current !== c || c.signal.aborted) break
        setLidas(anteriores => [...anteriores, { numero: n, texto, usandoOcr, limitado: nativo.length > MAXIMO_TEXTO_NATIVO || Boolean(reconhecido?.limitado) }])
        proxima = n + 1
      }
    } catch {
      falhou = true
    } finally {
      window.clearTimeout(timer)
      leitor.encerrar()
      if (rodada.current === c) {
        rodada.current = null
        setOcupado(false)
        if (proxima <= doc.numPages) setInicio(String(proxima))
        setStatus(c.signal.aborted ? (expirou ? 'Tempo limite. A leitura ficou parcial; continue da página indicada.' : 'Leitura cancelada. As páginas já lidas foram mantidas.')
          : falhou ? 'O lote não pôde terminar. Confira o PDF e tente novamente da página indicada.'
          : 'Lote lido. Confira as páginas no PDF original.')
      }
    }
  }

  const marcadas = lidas.map(p => ({ ...p, ...indiciosNaPagina(p.texto, cnpj) }))
  const totalMarcadas = marcadas.filter(p => p.temCnpj && p.temTermo).length
  const numeroValido = /^\d+$/.test(inicio) && Number(inicio) >= 1 && Number(inicio) <= doc.numPages
  return <div className="space-y-2">
    <p className="text-xs text-muted-foreground">Até {PAGINAS_POR_LOTE_OCR} páginas por vez. Use a opção de OCR em todas as páginas se a ata tiver imagens e texto na mesma página.</p>
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="block text-xs" htmlFor={campo}>Começar pela página (1–{doc.numPages})</label>
        <input id={campo} className="h-9 w-20 rounded-md border bg-background px-2" type="number" min={1} max={doc.numPages}
          value={inicio} onChange={e => setInicio(e.target.value)} disabled={ocupado} />
      </div>
      <Button type="button" tamanho="sm" onClick={() => void ler()} disabled={ocupado || !numeroValido}>Ler páginas</Button>
      {ocupado && <Button type="button" tamanho="sm" variante="contorno" onClick={() => rodada.current?.abort()}>Cancelar leitura</Button>}
    </div>
    <div className="flex items-center gap-2 text-sm">
      <input id={forcarCampo} type="checkbox" checked={forcarOcr} disabled={ocupado} onChange={e => setForcarOcr(e.target.checked)} />
      <label htmlFor={forcarCampo}>Aplicar OCR também nas páginas com texto</label>
    </div>
    {faixa && <p className="text-xs text-muted-foreground">{faixa}</p>}
    {status && <p role="status" className="text-sm">{status}</p>}
    {marcadas.length > 0 && <>
      <p className="text-sm text-muted-foreground">{totalMarcadas
        ? `${totalMarcadas} ${totalMarcadas === 1 ? 'página contém' : 'páginas contêm'} o CNPJ e termos de desclassificação ou inabilitação. Eles podem se referir a empresas ou situações diferentes.`
        : 'O CNPJ e um termo de decisão não apareceram juntos no texto lido. Isso não exclui ocorrências.'}</p>
      {[...marcadas].sort((a, b) => Number(b.temCnpj && b.temTermo) - Number(a.temCnpj && a.temTermo) || a.numero - b.numero)
        .map(p => <details key={p.numero} className="rounded border p-2 text-sm">
          <summary className="cursor-pointer">Página {p.numero}{p.usandoOcr ? ' · OCR aplicado' : ' · texto do PDF'}{p.temCnpj ? ' · CNPJ localizado' : ''}{p.temTermo ? ' · termo localizado' : ''}</summary>
          {p.limitado && <p className="my-2 text-xs">O texto exibido está incompleto. Consulte a página no original.</p>}
          <p className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap break-words text-sm">{p.texto.trim() || 'Não foi possível reconhecer texto nesta página.'}</p>
        </details>)}
    </>}
  </div>
}
