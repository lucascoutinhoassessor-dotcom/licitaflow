import type { PDFPageProxy } from 'pdfjs-dist'
import type { Worker as TesseractWorker } from 'tesseract.js'

export const PAGINAS_POR_LOTE_OCR = 8
const MAXIMO_OCR_PIXELS = 3_600_000
const MAXIMO_OCR_LADO = 2400
const MAXIMO_TEXTO_OCR = 32_000

export interface TextoReconhecidoPdf {
  texto: string
  confianca: number
  limitado: boolean
}

export function escalaParaOcr(largura: number, altura: number) {
  if (!(largura > 0 && altura > 0 && Number.isFinite(largura) && Number.isFinite(altura))) throw new Error('A página tem dimensões inválidas.')
  return Math.min(3.2, MAXIMO_OCR_LADO / Math.max(largura, altura), Math.sqrt(MAXIMO_OCR_PIXELS / (largura * altura)))
}

export async function textoNativoPdf(pagina: PDFPageProxy) {
  const conteudo = await pagina.getTextContent()
  return conteudo.items.flatMap(i => 'str' in i ? [i.str] : []).join(' ')
}

export function textoParaBuscaPdf(nativo: string, leitura?: TextoReconhecidoPdf) {
  if (nativo.trim()) return { texto: nativo, ocr: false }
  return { texto: leitura?.texto ?? '', ocr: Boolean(leitura?.texto) }
}

const abortado = () => new DOMException('Reconhecimento cancelado.', 'AbortError')
export function aguardarOcr<T>(promessa: Promise<T>, sinal: AbortSignal): Promise<T> {
  if (sinal.aborted) { void promessa.catch(() => {}); return Promise.reject(abortado()) }
  return new Promise((ok, falha) => {
    const abortar = () => falha(abortado())
    sinal.addEventListener('abort', abortar, { once: true })
    void promessa.then(ok, falha).finally(() => sinal.removeEventListener('abort', abortar))
  })
}

/** Um worker por lote de páginas, carregado só ao encontrar uma página sem texto nativo. */
export function criarLeitorOcr(sinal: AbortSignal, progresso: (p: number | null) => void) {
  let worker: Promise<TesseractWorker> | undefined
  let fechado = false
  const obterWorker = () => (worker ??= import('tesseract.js').then(async ({ createWorker, OEM }) => {
    if (sinal.aborted || fechado) throw abortado()
    // Todos os GETs de código/modelo são do próprio domínio. O Worker recebe só pixels em memória.
    const origem = new URL('/assets/ocr-por-7.0.0-1/', window.location.origin).href
    const w = await createWorker('por', OEM.LSTM_ONLY, {
      workerPath: `${origem}worker.min.js`,
      corePath: origem,
      langPath: origem,
      cacheMethod: 'none',
      workerBlobURL: false,
      logger: m => { if (!fechado && !sinal.aborted && m.status === 'recognizing text') progresso(m.progress) },
      errorHandler: () => { /* O erro é tratado na promessa da operação. */ },
    })
    if (sinal.aborted || fechado) { await w.terminate(); throw abortado() }
    return w
  }))

  async function ler(pg: PDFPageProxy, rotacao: number): Promise<TextoReconhecidoPdf> {
    if (fechado || sinal.aborted) throw abortado()
    const w = await aguardarOcr(obterWorker(), sinal)
    const giro = (pg.rotate + rotacao) % 360
    const base = pg.getViewport({ scale: 1, rotation: giro })
    const viewport = pg.getViewport({ scale: escalaParaOcr(base.width, base.height), rotation: giro })
    const imagem = document.createElement('canvas')
    imagem.width = Math.max(1, Math.floor(viewport.width))
    imagem.height = Math.max(1, Math.floor(viewport.height))
    const tarefa = pg.render({ canvas: imagem, viewport, background: '#ffffff' })
    const cancelarRender = () => tarefa.cancel()
    sinal.addEventListener('abort', cancelarRender, { once: true })
    try {
      await aguardarOcr(tarefa.promise, sinal)
      const { data } = await aguardarOcr(w.recognize(imagem), sinal)
      const texto = data.text.trim()
      return { texto: texto.slice(0, MAXIMO_TEXTO_OCR), confianca: data.confidence, limitado: texto.length > MAXIMO_TEXTO_OCR }
    } finally {
      imagem.width = 0
      imagem.height = 0
      sinal.removeEventListener('abort', cancelarRender)
    }
  }

  function encerrar() {
    fechado = true
    void worker?.then(w => w.terminate()).catch(() => {})
  }

  return { ler, encerrar }
}
