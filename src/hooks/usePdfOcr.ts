import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { aguardarOcr, criarLeitorOcr, PAGINAS_POR_LOTE_OCR, textoNativoPdf, type TextoReconhecidoPdf } from '@/lib/pdfOcr'

export function usePdfOcr(doc: PDFDocumentProxy) {
  const [registros, setRegistros] = useState<ReadonlyMap<number, TextoReconhecidoPdf>>(new Map())
  const [status, setStatus] = useState('')
  const [progresso, setProgresso] = useState<number | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [proximaPagina, setProximaPagina] = useState<number | null>(null)
  const atual = useRef<AbortController | null>(null)

  useEffect(() => () => {
    const c = atual.current
    atual.current = null
    c?.abort()
  }, [])

  async function executar(inicio: number, lote: boolean, rotacao: number) {
    if (atual.current || !Number.isInteger(inicio) || inicio < 1 || inicio > doc.numPages) return
    const c = new AbortController()
    atual.current = c
    const registrarProgresso = (p: number | null) => { if (atual.current === c) setProgresso(p) }
    const leitor = criarLeitorOcr(c.signal, registrarProgresso)
    const fim = Math.min(doc.numPages, inicio + (lote ? PAGINAS_POR_LOTE_OCR - 1 : 0))
    let reconhecidas = 0
    let vazias = 0
    let falhas = 0
    let nativas = 0
    let prazo = false
    let pendente = inicio
    const limite = window.setTimeout(() => { prazo = true; c.abort() }, 120_000)
    setOcupado(true)
    setStatus('Preparando a leitura local…')
    try {
      for (let n = inicio; n <= fim && !c.signal.aborted; n++) {
        if (lote && registros.get(n)?.texto) { pendente = n + 1; continue }
        setStatus(`Reconhecendo página ${n} de ${fim}…`)
        setProgresso(null)
        try {
          const pg = await aguardarOcr(doc.getPage(n), c.signal)
          if ((await aguardarOcr(textoNativoPdf(pg), c.signal)).trim()) { nativas++; pendente = n + 1; continue }
          const leitura = await leitor.ler(pg, rotacao)
          if (c.signal.aborted || atual.current !== c) break
          setRegistros(anteriores => new Map(anteriores).set(n, leitura))
          if (leitura.texto) reconhecidas++
          else vazias++
          pendente = n + 1
        } catch {
          if (c.signal.aborted) break
          falhas++
          // Se o motor/worker falhou, não tente iniciar novamente em todas as páginas do lote.
          break
        }
      }
      if (atual.current === c) {
        if (c.signal.aborted) setStatus(prazo ? 'Tempo limite atingido. Tente reconhecer uma página por vez.' : 'Reconhecimento cancelado. O texto já lido foi mantido.')
        else if (falhas) setStatus('O reconhecimento local não pôde terminar. Tente novamente ou reconheça uma página por vez.')
        else {
          const resumo = [
            reconhecidas > 0 && `${reconhecidas} ${reconhecidas === 1 ? 'página com texto reconhecido' : 'páginas com texto reconhecido'}`,
            vazias > 0 && `${vazias} sem texto reconhecível`,
            nativas > 0 && `${nativas} com texto nativo preservado`,
          ].filter(Boolean)
          setStatus(resumo.length ? resumo.join(' · ') + '.' : 'O texto das páginas deste lote já está no leitor.')
        }
      }
    } finally {
      window.clearTimeout(limite)
      leitor.encerrar()
      if (atual.current === c) {
        atual.current = null
        setOcupado(false)
        setProximaPagina(pendente <= doc.numPages ? pendente : null)
        setProgresso(null)
      }
    }
  }


  async function reconhecerBusca(paginas: number[], rotacao: number, sinal: AbortSignal) {
    const encontrados = new Map<number, TextoReconhecidoPdf>()
    if (atual.current || sinal.aborted || !paginas.length) return encontrados
    const c = new AbortController()
    atual.current = c
    const cancelarBusca = () => c.abort()
    sinal.addEventListener('abort', cancelarBusca, { once: true })
    const prazo = window.setTimeout(cancelarBusca, 120_000)
    const leitor = criarLeitorOcr(c.signal, p => { if (atual.current === c) setProgresso(p) })
    setOcupado(true)
    try {
      for (const n of paginas.slice(0, PAGINAS_POR_LOTE_OCR)) {
        if (c.signal.aborted) break
        setStatus(`Reconhecendo página ${n} para a busca…`)
        setProgresso(null)
        try {
          const pg = await aguardarOcr(doc.getPage(n), c.signal)
          const leitura = await leitor.ler(pg, rotacao)
          if (c.signal.aborted || atual.current !== c) break
          encontrados.set(n, leitura)
          setRegistros(a => new Map(a).set(n, leitura))
        } catch {
          // Preserve o texto nativo e o OCR já lido; o próximo lote pode retomar.
          break
        }
      }
      if (atual.current === c) setStatus(encontrados.size
        ? `${encontrados.size} página(s) processada(s) para a busca.`
        : 'Não foi possível reconhecer estas páginas agora.')
      return encontrados
    } finally {
      clearTimeout(prazo)
      sinal.removeEventListener('abort', cancelarBusca)
      leitor.encerrar()
      if (atual.current === c) {
        atual.current = null
        setOcupado(false)
        setProgresso(null)
      }
    }
  }

  return { registros, status, progresso, ocupado, proximaPagina, executar, reconhecerBusca, cancelar: () => atual.current?.abort() }

}
