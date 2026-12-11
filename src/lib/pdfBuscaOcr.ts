import { aguardarOcr, PAGINAS_POR_LOTE_OCR, textoParaBuscaPdf, type TextoReconhecidoPdf } from './pdfOcr'
import { ocorrenciasTexto, type OcorrenciaPdf } from './pdfLeitor'

type Resultado = OcorrenciaPdf & { ocr?: boolean }
type Pagina = { numero: number; nativo: string }
interface Opcoes {
  total: number; termo: string; sinal: AbortSignal
  lerTexto: (pagina: number) => Promise<string>
  cache: ReadonlyMap<number, TextoReconhecidoPdf>
  progresso: (pagina: number) => void
  reconhecer: (paginas: number[], sinal: AbortSignal) => Promise<ReadonlyMap<number, TextoReconhecidoPdf>>
}
const MAX_OCORRENCIAS = 10000

/** Primeiro texto disponível, depois um lote pequeno de páginas sem texto. Nunca inicia no carregamento do PDF. */
export async function buscarPdfComOcr({ total, termo, sinal, lerTexto, cache, progresso, reconhecer }: Opcoes) {
  if (!termo.trim() || sinal.aborted) return { lista: [], pendentes: 0, semTexto: 0, limitado: false }
  const novas: number[] = []
  const resultados = new Map<number, Resultado[]>()
  let contador = 0
  const semTexto = new Set<number>()
  function adicionar({numero,nativo}: Pagina, registro?:TextoReconhecidoPdf) {
    const { texto, ocr } = textoParaBuscaPdf(nativo, registro)
    if (!texto.trim()) { semTexto.add(numero); return }
    semTexto.delete(numero)
    const achados = ocorrenciasTexto(texto, termo, numero)
    if (!achados.length) return
    contador += achados.length
    resultados.set(numero, achados.map(x=>ocr?{...x,ocr:true}:x))
  }
  for(let p=1;p<=total;p++) {
    if(sinal.aborted) throw new DOMException('Busca cancelada.', 'AbortError')
    progresso(p)
    const nativo=await aguardarOcr(lerTexto(p),sinal)
    const registro = cache.get(p)
    if (!nativo.trim() && !registro) novas.push(p)
    adicionar({numero:p,nativo},registro)
    if (contador>=MAX_OCORRENCIAS) break
  }
  // Se o índice nativo atingiu o teto, não converta páginas só para mostrar mais ocorrências.
  const tentativa = contador>=MAX_OCORRENCIAS || novas.length===0 ? new Map<number,TextoReconhecidoPdf>()
    : await aguardarOcr(reconhecer(novas.slice(0,PAGINAS_POR_LOTE_OCR),sinal),sinal)
  for(const [p,reg] of tentativa) adicionar({numero:p,nativo:''},reg)
  return {
    lista:[...resultados].sort(([a],[b])=>a-b).flatMap(([,r])=>r).slice(0,MAX_OCORRENCIAS),
    pendentes: novas.filter(p=>!tentativa.has(p)).length,
    semTexto: semTexto.size,
    limitado: contador>=MAX_OCORRENCIAS,
  }
}
