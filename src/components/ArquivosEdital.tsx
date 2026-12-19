import * as Dialog from '@radix-ui/react-dialog'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Download, ExternalLink, FileArchive, FileImage, FileSpreadsheet, FileText, FolderOpen, Maximize2, X } from 'lucide-react'
import { Badge, Button, Card, Carregando } from '@/components/ui'
import { abrirZip, baixarArquivo, FalhaFonteOficial, listarArquivos, mimeDe, nomeParaSalvar, type ArquivoEdital, type Formato } from '@/lib/arquivosEdital'
import { formatarData } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useLeitorPdfComputador } from '@/hooks/useLeitorPdfComputador'

const PdfLeitor = lazy(() => import('./PdfLeitor'))
const PreviaPdfSalvo = lazy(() => import('./DocumentoPrevia').then(m => ({ default: m.DocumentoPrevia })))
const ICONE = { pdf: FileText, zip: FileArchive, rar: FileArchive, word: FileText, planilha: FileSpreadsheet, imagem: FileImage, texto: FileText, outro: FileText }

/**
 * Todos os arquivos do edital (edital, termo de referência, ETP, anexos, esclarecimentos, atas...) abertos dentro do
 * aplicativo: PDF e imagem na própria página, ZIP aberto no navegador, e "Tela cheia" para ler numa aba do navegador.
 */
export default function ArquivosEdital({ cnpj, ano, seq, linkFonte }: { cnpj: string; ano: number | string; seq: number | string; linkFonte?: string }) {
  // retry: false — listarArquivos já tenta o PNCP direto e o repasse oficial; repetir aqui só duplicaria consultas.
  const q = useQuery({ queryKey: ['arquivos-edital', cnpj, ano, seq], staleTime: 10 * 60_000, retry: false, refetchOnWindowFocus: false, queryFn: ({ signal }) => listarArquivos(cnpj, ano, seq, signal) })
  const [aberto, setAberto] = useState<string | null>(null)
  const grupos = useMemo(() => {
    const m = new Map<string, ArquivoEdital[]>()
    for (const a of q.data ?? []) m.set(a.tipo, [...(m.get(a.tipo) ?? []), a])
    return [...m]
  }, [q.data])
  // Abre sozinho o edital quando ele é o primeiro arquivo.
  useEffect(() => { if (q.data?.length && aberto === null && /edital/i.test(q.data[0].tipo)) setAberto(q.data[0].url) }, [q.data, aberto])

  return (
    <Card className="mb-5 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><FolderOpen className="h-4 w-4 text-sky-400" />Edital e arquivos</h2>
        {linkFonte && <a href={linkFonte} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"><ExternalLink className="h-4 w-4" />Abrir na fonte oficial</a>}
      </div>
      {q.isLoading ? <Carregando texto="Buscando os arquivos publicados…" />
        : q.isError ? <FalhaDocumentos erro={q.error} tentar={() => void q.refetch()} tentando={q.isFetching} linkFonte={linkFonte} />
        : !q.data?.length ? <p role="status" className="text-sm text-muted-foreground">Nenhum documento publicado no PNCP para esta contratação até agora. Quando o órgão publicar, ele aparece aqui.</p>
        : <div className="space-y-4">
          {grupos.map(([tipo, lista]) => (
            <section key={tipo}>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tipo} <span className="font-normal">({lista.length})</span></h3>
              <ul className="space-y-2">
                {lista.map((a) => (
                  <li key={a.url} className={cn('overflow-hidden rounded-xl border', aberto === a.url && 'border-primary/40')}>
                    <button type="button" onClick={() => setAberto((v) => (v === a.url ? null : a.url))} aria-expanded={aberto === a.url}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/40">
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{a.titulo}</span>{a.publicadoEm && <span className="block text-xs text-muted-foreground">Publicado em {formatarData(a.publicadoEm)}</span>}</span>
                      <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', aberto === a.url && 'rotate-180')} />
                    </button>
                    {aberto === a.url && <VisorRemoto arquivo={a} />}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>}
    </Card>
  )
}

/** Mensagem da falha para o usuário: nunca o texto técnico (ex.: "Failed to fetch"), que fica no registro do console. */
function mensagemFalhaDocumento(erro: unknown) {
  return erro instanceof FalhaFonteOficial ? erro.message : 'Não foi possível consultar os documentos agora. Tente novamente ou abra a fonte oficial.'
}

function FalhaDocumentos({ erro, tentar, tentando, linkFonte }: { erro: unknown; tentar: () => void; tentando: boolean; linkFonte?: string }) {
  return <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
    <p>{mensagemFalhaDocumento(erro)}</p>
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <Button tamanho="sm" variante="contorno" onClick={tentar} carregando={tentando}>Tentar novamente</Button>
      {linkFonte && <a href={linkFonte} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-primary underline"><ExternalLink className="h-4 w-4" />Abrir na fonte oficial</a>}
    </div>
  </div>
}

function VisorRemoto({ arquivo }: { arquivo: ArquivoEdital }) {
  const q = useQuery({ queryKey: ['arquivo-edital', arquivo.url], staleTime: 10 * 60_000, gcTime: 3 * 60_000, retry: false, refetchOnWindowFocus: false, queryFn: ({ signal }) => baixarArquivo(arquivo.url, arquivo.titulo, signal) })
  if (q.isLoading) return <p role="status" className="border-t p-3 text-sm text-muted-foreground">Baixando o arquivo da fonte oficial…</p>
  if (q.isError) return <div className="border-t p-3"><FalhaDocumentos erro={q.error} tentar={() => void q.refetch()} tentando={q.isFetching} linkFonte={arquivo.url} /></div>
  if (!q.data) return null
  return <Visor nome={arquivo.titulo} bytes={q.data.bytes} formato={q.data.formato} fonte={arquivo.url} />
}

/** Mostra um arquivo já baixado: PDF/imagem/texto na página, ZIP como lista, demais formatos com "Baixar". */
export function Visor({ nome, bytes, formato, fonte, emModal=false }: { nome: string; bytes: Uint8Array; formato: Formato; fonte?: string; emModal?:boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeDe(formato, bytes) }))
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [bytes, formato])
  const tamanho = bytes.length > 1024 * 1024 ? `${(bytes.length / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes.length / 1024))} KB`
  if (formato === 'pdf') return url ? <PdfEmJanela bytes={bytes} nome={nome} fonte={fonte} url={url} emModal={emModal}/> : <p role="status" className="p-4 text-sm">Preparando o PDF…</p>
  if (!url) return null
  const salvar = nomeParaSalvar(nome, formato)
  const acoes = (
    <div className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-sm">
      <Badge>{formato === 'outro' ? 'Arquivo' : formato.toUpperCase()} · {tamanho}</Badge>
      {(formato === 'imagem' || formato === 'texto') && <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><Maximize2 className="h-4 w-4" />Tela cheia</a>}
      <a href={url} download={salvar} className="inline-flex items-center gap-1.5 text-primary hover:underline"><Download className="h-4 w-4" />Baixar</a>
      {fonte?.startsWith('https://') && <a href={fonte} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-muted-foreground hover:underline"><ExternalLink className="h-4 w-4" />Fonte</a>}
    </div>
  )
  if (formato === 'imagem') return <div>{acoes}<img src={url} alt={nome} className="max-h-[75vh] w-full border-t bg-white object-contain" /></div>
  if (formato === 'texto') return <div>{acoes}<iframe title={`Arquivo: ${nome}`} src={url} sandbox="" className="h-[60vh] w-full border-t bg-white" /></div>
  if (formato === 'zip') return <div>{acoes}<ConteudoZip bytes={bytes} /></div>
  const aviso = formato === 'word' ? 'Arquivo do Word: baixe para abrir no Word, LibreOffice ou Google Docs.'
    : formato === 'planilha' ? 'Planilha: baixe para abrir no Excel, LibreOffice ou Google Planilhas.'
    : formato === 'rar' ? 'Arquivo compactado RAR: o navegador não abre esse formato. Baixe e extraia no computador.'
    : 'Formato que o navegador não mostra. Baixe para abrir no computador.'
  return <div>{acoes}<p className="border-t p-3 text-sm text-muted-foreground">{aviso}</p></div>
}

function ConteudoZip({ bytes }: { bytes: Uint8Array }) {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof abrirZip>> | null>(null)
  const [erro, setErro] = useState(false)
  const [arquivoId,setArquivoId]=useState('')
  useEffect(() => {let cancelado=false;setDados(null);setErro(false);void Promise.all([abrirZip(bytes),crypto.subtle.digest('SHA-256',bytes.slice())]).then(([d,hash])=>{if(!cancelado){setArquivoId(Array.from(new Uint8Array(hash)).map(n=>n.toString(16).padStart(2,'0')).join(''));setDados(d)}}).catch(()=>{if(!cancelado)setErro(true)});return()=>{cancelado=true}},[bytes])
  const q = {data:dados,isLoading:!dados&&!erro,isError:erro}
  const [aberto, setAberto] = useState<string | null>(null)
  if (q.isLoading) return <p className="border-t p-3 text-sm text-muted-foreground">Abrindo o ZIP…</p>
  if (q.isError || !q.data) return <p className="border-t p-3 text-sm text-muted-foreground">Não foi possível abrir este ZIP aqui (pode estar protegido ou corrompido). Baixe para extrair no computador.</p>
  return (
    <div className="border-t bg-muted/20 p-2">
      <p className="px-1 pb-2 text-xs text-muted-foreground">{q.data.length} {q.data.length === 1 ? 'arquivo' : 'arquivos'} dentro do ZIP</p>
      <ul className="space-y-1.5">
        {q.data.map((i) => {
          const Icone = ICONE[i.formato]
          return (
            <li key={i.caminho} className="overflow-hidden rounded-lg border bg-card">
              <button type="button" onClick={() => setAberto((v) => (v === i.caminho ? null : i.caminho))} aria-expanded={aberto === i.caminho} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-muted/40">
                <Icone className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate" title={i.caminho}>{i.nome}</span>
                {aberto === i.caminho ? <X className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
              </button>
              {aberto === i.caminho && <Visor nome={i.nome} bytes={i.bytes} formato={i.formato === 'zip' ? 'outro' : i.formato} fonte={`zip:${arquivoId}/${i.caminho}`} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Botão compacto que leva à seção de arquivos da página. */
export function BotaoArquivos() {
  return <Button variante="contorno" tamanho="sm" onClick={() => document.getElementById('arquivos')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><FileText className="h-4 w-4" />Edital e arquivos</Button>
}

/** Mantém abrir/baixar disponíveis e oferece o leitor com ferramentas (miniaturas, busca, grifo, texto, caneta, imagem) em qualquer aparelho. */
function PdfEmJanela({bytes,nome,fonte,url,emModal=false}:{bytes:Uint8Array;nome:string;fonte?:string;url:string;emModal?:boolean}){
 const computador=useLeitorPdfComputador()
 const[aberto,setAberto]=useState(false)
 const acoes=<div className="flex flex-wrap items-center gap-3 border-t p-3 text-sm">
   <Button tamanho="sm" onClick={()=>setAberto(true)}><Maximize2 className="h-4 w-4"/>Visualizar com ferramentas</Button>
   <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><ExternalLink className="h-4 w-4"/>Abrir PDF</a>
   <a href={url} download={nomeParaSalvar(nome,'pdf')} className="inline-flex items-center gap-1.5 text-primary hover:underline"><Download className="h-4 w-4"/>Baixar PDF</a>
   {fonte?.startsWith('https://')&&<a href={fonte} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:underline">Fonte oficial</a>}
 </div>
 const leitor=<Suspense fallback={<p className="p-4">Preparando o leitor…</p>}><PdfLeitor bytes={bytes} nome={nome} documentoId={fonte} expandido/></Suspense>
 if (emModal) return <div className={cn('flex min-h-0 flex-col', aberto && 'h-full')}>
   {acoes}
   {aberto ? <>
     <div className="px-3 pb-2"><Button variante="contorno" tamanho="sm" onClick={() => setAberto(false)}>Voltar à prévia do PDF</Button></div>
     <div className="min-h-0 flex-1">{leitor}</div>
   </> : <div className="min-w-0 p-3 sm:p-4">
     <Suspense fallback={<p role="status" className="text-sm">Preparando a prévia do documento…</p>}>
       <PreviaPdfSalvo bytes={bytes} salvo/>
     </Suspense>
   </div>}
 </div>
 return <Dialog.Root open={aberto} onOpenChange={setAberto}>{acoes}<Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/70"/><Dialog.Content aria-describedby={undefined} className={cn('fixed z-50 flex min-h-0 min-w-0 flex-col overflow-hidden bg-card',computador?'inset-4 rounded-2xl':'inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]')}>
  <header className="flex shrink-0 items-center gap-1 border-b px-3 py-2"><FileText className="h-5 w-5 shrink-0 text-muted-foreground"/><Dialog.Title className="min-w-0 flex-1 truncate text-sm font-semibold">{nome}</Dialog.Title><span className="mr-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold">PDF</span>
   <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Abrir em outra aba" title="Abrir em outra aba" className="rounded-lg p-2 hover:bg-muted"><ExternalLink className="h-5 w-5"/></a>
   <a href={url} download={nomeParaSalvar(nome,'pdf')} aria-label="Baixar PDF" title="Baixar PDF" className="rounded-lg p-2 hover:bg-muted"><Download className="h-5 w-5"/></a>
   <Dialog.Close aria-label="Fechar documento" className="rounded-lg p-2 hover:bg-muted"><X className="h-5 w-5"/></Dialog.Close></header>
  <div className="min-h-0 min-w-0 flex-1">{aberto&&leitor}</div></Dialog.Content></Dialog.Portal></Dialog.Root>
}
