import {memo,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {ChevronLeft,ChevronRight,ChevronsRight,Download,ExternalLink,Highlighter,ImagePlus,Maximize2,MessageSquare,Minus,PanelLeft,PenLine,Plus,Redo2,RotateCcw,RotateCw,ScanText,Search,Square,Trash2,Type,Undo2,X} from 'lucide-react'
import {toast} from 'sonner'
import type {PDFDocumentProxy,PDFPageProxy,PageViewport,TextLayer as CamadaTexto,RenderTask} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import {useOrg} from '@/providers/OrgProvider'
import {useAuth} from '@/providers/AuthProvider'
import {supabase} from '@/lib/supabase'
import {useQuery} from '@tanstack/react-query'
import {usePdfAnotacoes} from '@/hooks/usePdfAnotacoes'
import {usePdfOcr} from '@/hooks/usePdfOcr'
import {textoNativoPdf} from '@/lib/pdfOcr'
import {buscarPdfComOcr} from '@/lib/pdfBuscaOcr'
import {PdfOcrPainel} from '@/components/PdfOcrPainel'
import {Button,Input,Select,Textarea} from '@/components/ui'
import {baixarBlob,caixaTexto,chaveDocumento,CORES_CANETA,CORES_GRIFO,CORES_PDF,NOMES_COR,paginaValida,retanguloPdf,retanguloTela,simplificarTraco,TAMANHO_TEXTO_PDF,type AnotacaoPdf,type OcorrenciaPdf,type RetanguloPdf,type TipoAnotacaoPdf} from '@/lib/pdfLeitor'
import {cn} from '@/lib/utils'

interface Selecao {pagina:number;texto:string;retangulos:RetanguloPdf[]}
type ResultadoBuscaPdf=OcorrenciaPdf&{ocr?:boolean}
interface Preferencias {pagina:number;escala:number;ajustar_largura:boolean;rotacao:number}
interface DadosPdf {doc:PDFDocumentProxy;chave:string}
type Ferramenta='selecao'|'grifo'|'area'|'texto'|'desenho'|'imagem'
/** Ponto tocado numa página, já em coordenadas do PDF. */
interface PontoPdf {pagina:number;x:number;y:number}
/** Botão de ícone da barra do leitor (como nos leitores de PDF do celular). */
function Botao({rotulo,ativo=false,children,...props}:{rotulo:string;ativo?:boolean}&React.ButtonHTMLAttributes<HTMLButtonElement>){
 return <button type="button" aria-label={rotulo} title={rotulo} aria-pressed={ativo} className={cn('inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground/80 sm:h-9 sm:w-9 hover:bg-muted disabled:opacity-40',ativo&&'bg-primary/15 text-primary ring-1 ring-primary/40')} {...props}>{children}</button>
}
/** Reduz a imagem (até 900 px no maior lado) e devolve PNG ou JPEG em data URL. */
async function reduzirImagem(f:File):Promise<{url:string;largura:number;altura:number}>{
 const bmp=await createImageBitmap(f),k=Math.min(1,900/Math.max(bmp.width,bmp.height)),c=document.createElement('canvas')
 c.width=Math.max(1,Math.round(bmp.width*k));c.height=Math.max(1,Math.round(bmp.height*k));c.getContext('2d')!.drawImage(bmp,0,0,c.width,c.height);bmp.close?.()
 let url=f.type==='image/png'?c.toDataURL('image/png'):c.toDataURL('image/jpeg',.85)
 if(url.length>390000)url=c.toDataURL('image/jpeg',.6)
 if(url.length>390000)throw new Error('Imagem grande demais. Use uma imagem menor.')
 return {url,largura:c.width,altura:c.height}
}
const normalizarNome=(n:string)=>n.replace(/[\\/:*?"<>|]/g,'-').slice(0,140).replace(/\.pdf$/i,'')

export default function PdfLeitor({bytes,nome,documentoId,expandido=false}:{bytes:Uint8Array;nome:string;documentoId?:string;expandido?:boolean}){
 const{org}=useOrg(),{user}=useAuth(),[pdf,setPdf]=useState<DadosPdf|null>(null),[erro,setErro]=useState(''),[senha,setSenha]=useState(''),[pedidoSenha,setPedidoSenha]=useState(false),senhaFn=useRef<((s:string)=>void)|null>(null)
 useEffect(()=>{let fechado=false;let tarefa:ReturnType<typeof import('pdfjs-dist')['getDocument']>|undefined;setPdf(null);setErro('');setPedidoSenha(false)
  void(async()=>{try{const lib=await import('pdfjs-dist/legacy/build/pdf.mjs');lib.GlobalWorkerOptions.workerSrc=workerUrl
   tarefa=lib.getDocument({data:bytes.slice(),cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/',enableXfa:false})
   tarefa.onPassword=(fn)=>{if(fechado)return;senhaFn.current=fn;setPedidoSenha(true)}
   const doc=await tarefa.promise;const versao=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.slice()))).map(n=>n.toString(16).padStart(2,'0')).join('');const chave=await chaveDocumento(documentoId??'pdf',versao);if(!fechado)setPdf({doc,chave})
  }catch{if(!fechado)setErro('Não foi possível abrir este PDF. Confira o arquivo ou baixe o original.')}})()
  return()=>{fechado=true;senhaFn.current=null;void tarefa?.destroy()}
 },[bytes,documentoId])
 if(erro)return <p role="alert" className="p-4 text-sm text-destructive">{erro} <button className="underline" onClick={()=>baixarBlob(new Blob([bytes.slice()],{type:'application/pdf'}),nome)}>Baixar original</button></p>
 if(pedidoSenha&&!pdf)return <form className="space-y-3 p-4" onSubmit={e=>{e.preventDefault();senhaFn.current?.(senha);setSenha('');setPedidoSenha(false)}}><p>Este PDF pede uma senha.</p><Input aria-label="Senha do PDF" type="password" value={senha} onChange={e=>setSenha(e.target.value)} autoComplete="off"/><Button>Abrir PDF</Button></form>
 if(!pdf||!org||!user)return <p role="status" className="p-4 text-sm text-muted-foreground">Preparando o leitor…</p>
 return <PdfConta key={`${org.id}:${user.id}:${pdf.chave}`} pdf={pdf} bytes={bytes} nome={nome} org={org.id} usuario={user.id} expandido={expandido}/>
}

function PdfConta({pdf,bytes,nome,org,usuario,expandido}:{pdf:DadosPdf;bytes:Uint8Array;nome:string;org:string;usuario:string;expandido:boolean}){
 const[pagina,setPagina]=useState(1),[escala,setEscala]=useState(1),[ajustar,setAjustar]=useState(true),[rotacao,setRotacao]=useState(0),[pronto,setPronto]=useState(false),[telaCheia,setTelaCheia]=useState(false),[painel,setPainel]=useState(false),[busca,setBusca]=useState(''),[resultados,setResultados]=useState<ResultadoBuscaPdf[]>([]),[resultado,setResultado]=useState(0),[procurando,setProcurando]=useState(0),[limitado,setLimitado]=useState(false),[erroBusca,setErroBusca]=useState(''),[buscaConcluida,setBuscaConcluida]=useState(false),[cor,setCor]=useState<string>(CORES_PDF[0]),[ferramenta,setFerramenta]=useState<Ferramenta>('selecao'),[miniaturas,setMiniaturas]=useState(false),[buscaAberta,setBuscaAberta]=useState(false),[mais,setMais]=useState(false),[textoNovo,setTextoNovo]=useState<(PontoPdf&{texto:string})|null>(null),[imagemNova,setImagemNova]=useState<{url:string;largura:number;altura:number}|null>(null),[selecao,setSelecao]=useState<Selecao|null>(null),[nota,setNota]=useState(''),[editorNota,setEditorNota]=useState(false),[exportando,setExportando]=useState(false),[posicaoErro,setPosicaoErro]=useState(false)
 const[confirmarRestauro,setConfirmarRestauro]=useState(false)
 const[ocrAberto,setOcrAberto]=useState(false),[semTextoNaBusca,setSemTextoNaBusca]=useState(0)
 const ocr=usePdfOcr(pdf.doc)
 const [pendentesOcr,setPendentesOcr]=useState(0),[buscandoOcr,setBuscandoOcr]=useState(false)
 const buscaAtiva=useRef<AbortController | null>(null)
 const[destino,setDestino]=useState({pagina:1,sequencia:0})
 const irPagina=useCallback((p:number)=>{setPagina(p);setSelecao(null);setDestino(v=>({pagina:p,sequencia:v.sequencia+1}))},[])
 const aoZoom=useCallback((v:number)=>{setAjustar(false);setEscala(Math.max(.25,Math.min(4,Math.round(v*100)/100)))},[])
 const arquivoImagem=useRef<HTMLInputElement>(null),buscaRef=useRef<HTMLInputElement>(null),geracaoBusca=useRef(0),marcas=usePdfAnotacoes(org,usuario,pdf.chave)
 const pref=useQuery({queryKey:['pdf-leitura',org,usuario,pdf.chave],queryFn:async()=>{const{data,error}=await supabase.from('documento_leituras').select('*').eq('org_id',org).eq('usuario_id',usuario).eq('documento_chave',pdf.chave).maybeSingle();if(error)throw error;return data as Preferencias|null}})
 useEffect(()=>{if(pronto||!pref.isSuccess&&!pref.isError)return;if(pref.data){setPagina(paginaValida(pref.data.pagina,pdf.doc.numPages));setEscala(Number(pref.data.escala)||1);setAjustar(pref.data.ajustar_largura);setRotacao(pref.data.rotacao)}setPronto(true)},[pref.data,pref.isSuccess,pref.isError,pronto,pdf.doc.numPages])
 useEffect(()=>{if(!pronto)return;const t=setTimeout(()=>{void(async()=>{const{error}=await supabase.from('documento_leituras').upsert({org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina,escala,ajustar_largura:ajustar,rotacao,updated_at:new Date().toISOString()});setPosicaoErro(!!error)})()},600);return()=>clearTimeout(t)},[pronto,pagina,escala,ajustar,rotacao,org,usuario,pdf.chave])
 useEffect(()=>()=>{geracaoBusca.current++;buscaAtiva.current?.abort()},[])
 function irOcorrencia(r:ResultadoBuscaPdf){if(r.ocr)setOcrAberto(true);irPagina(r.pagina)}
 async function pesquisar(){
  const geracao=++geracaoBusca.current
  buscaAtiva.current?.abort()
  if(!busca.trim()){setResultados([]);setSemTextoNaBusca(0);setPendentesOcr(0);return}
  const c=new AbortController()
  buscaAtiva.current=c
  setErroBusca('');setBuscaConcluida(false);setLimitado(false);setSemTextoNaBusca(0);setPendentesOcr(0);setBuscandoOcr(false)
  try {
   const r=await buscarPdfComOcr({total:pdf.doc.numPages,termo:busca,sinal:c.signal,cache:ocr.registros,progresso:setProcurando,
    lerTexto:async p=>textoNativoPdf(await pdf.doc.getPage(p)),
    reconhecer:(paginas,sinal)=>{setBuscandoOcr(true);return ocr.reconhecerBusca(paginas,rotacao,sinal)},
   })
   if(geracao!==geracaoBusca.current)return
   setResultados(r.lista);setResultado(0);setSemTextoNaBusca(r.semTexto);setPendentesOcr(r.pendentes);setLimitado(r.limitado);setBuscaConcluida(true);if(r.lista[0])irOcorrencia(r.lista[0])
  }catch{if(!c.signal.aborted&&geracao===geracaoBusca.current)setErroBusca('Não foi possível terminar a busca. Tente novamente.')}finally{if(geracao===geracaoBusca.current){setProcurando(0);setBuscandoOcr(false);buscaAtiva.current=null}}
 }
 function irResultado(delta:number){if(!resultados.length)return;const n=(resultado+delta+resultados.length)%resultados.length;setResultado(n);irOcorrencia(resultados[n])}
 async function salvar(tipo:TipoAnotacaoPdf,escolha=selecao){if(tipo!=='nota'&&!escolha?.retangulos.length)return
  await marcas.salvar({id:crypto.randomUUID(),org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina:escolha?.pagina??pagina,tipo,cor:corDe(tipo),texto:(escolha?.texto??'').slice(0,5000),nota:nota.slice(0,5000),retangulos:escolha?.retangulos??[]});setSelecao(null);setNota('');setEditorNota(false);window.getSelection()?.removeAllRanges()
 }
 /** Grifo e área usam as cores de marca-texto; texto, caneta e imagem, as cores sólidas. */
 const corDe=(tipo:TipoAnotacaoPdf)=>tipo==='grifo'||tipo==='area'||tipo==='nota'?((CORES_GRIFO as readonly string[]).includes(cor)?cor:CORES_GRIFO[0]):((CORES_CANETA as readonly string[]).includes(cor)?cor:CORES_CANETA[0])
 function escolher(f:Ferramenta){const nova=ferramenta===f?'selecao':f;setFerramenta(nova);setTextoNovo(null);if(nova!=='imagem')setImagemNova(null)
  if(nova==='grifo'||nova==='area')setCor(c=>(CORES_GRIFO as readonly string[]).includes(c)?c:CORES_GRIFO[0]);else if(nova!=='selecao')setCor(c=>(CORES_CANETA as readonly string[]).includes(c)?c:CORES_CANETA[0])}
 // Marca-texto ligado: o trecho selecionado é grifado quando o dedo/mouse solta.
 const selecaoRef=useRef(selecao);selecaoRef.current=selecao
 useEffect(()=>{if(ferramenta!=='grifo')return;const soltar=()=>setTimeout(()=>{const s=selecaoRef.current;if(s?.retangulos.length)void salvar('grifo',s)},80);document.addEventListener('pointerup',soltar);document.addEventListener('touchend',soltar);return()=>{document.removeEventListener('pointerup',soltar);document.removeEventListener('touchend',soltar)}})
 async function prepararImagem(f:File){try{setImagemNova(await reduzirImagem(f));setFerramenta('imagem');setCor(c=>(CORES_CANETA as readonly string[]).includes(c)?c:CORES_CANETA[0])}catch(e){toast.error(e instanceof Error&&e.message.startsWith('Imagem')?e.message:'Não foi possível ler esta imagem.')}}
 function aoPonto(p:PontoPdf){
  if(ferramenta==='texto')setTextoNovo({...p,texto:''})
  else if(ferramenta==='imagem'&&imagemNova){const w=Math.min(220,imagemNova.largura*.75),h=w*imagemNova.altura/imagemNova.largura
   void marcas.salvar({id:crypto.randomUUID(),org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina:p.pagina,tipo:'imagem',cor:corDe('imagem'),texto:'',nota:'',retangulos:[[p.x,p.y-h,p.x+w,p.y]],imagem:imagemNova.url});setImagemNova(null);setFerramenta('selecao')}
 }
 async function salvarTexto(){const t=textoNovo;if(!t?.texto.trim())return;const texto=t.texto.trim().slice(0,1000)
  await marcas.salvar({id:crypto.randomUUID(),org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina:t.pagina,tipo:'texto',cor:corDe('texto'),texto,nota:'',retangulos:[caixaTexto(t.x,t.y,texto)]});setTextoNovo(null)}
 function aoTraco(paginaTraco:number,pontos:[number,number][]){const r=simplificarTraco(pontos);if(!r)return
  void marcas.salvar({id:crypto.randomUUID(),org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina:paginaTraco,tipo:'desenho',cor:corDe('desenho'),texto:'',nota:'',retangulos:[r.caixa],tracos:[r.traco]})}
 // Páginas são memorizadas: as funções passadas a elas não mudam a cada desenho da tela.
 const aoPontoRef=useRef(aoPonto),aoTracoRef=useRef(aoTraco);aoPontoRef.current=aoPonto;aoTracoRef.current=aoTraco
 const aoPontoEstavel=useCallback((p:PontoPdf)=>aoPontoRef.current(p),[]),aoTracoEstavel=useCallback((pg:number,pts:[number,number][])=>aoTracoRef.current(pg,pts),[])
 function abrirFora(){const u=URL.createObjectURL(new Blob([bytes.slice()],{type:'application/pdf'}));const w=window.open(u,'_blank','noopener');if(!w)baixarBlob(new Blob([bytes.slice()],{type:'application/pdf'}),`${normalizarNome(nome)}.pdf`);setTimeout(()=>URL.revokeObjectURL(u),60000)}
 async function exportar(){setExportando(true);try{const{PDFDocument,rgb,StandardFonts}=await import('pdf-lib');const doc=await PDFDocument.load(bytes.slice());const fonte=await doc.embedFont(StandardFonts.Helvetica);for(const a of marcas.anotacoes){const pg=doc.getPage(a.pagina-1);if(!pg)continue;const hex=a.cor.slice(1),c=rgb(parseInt(hex.slice(0,2),16)/255,parseInt(hex.slice(2,4),16)/255,parseInt(hex.slice(4,6),16)/255)
   if(a.tipo==='texto'&&a.retangulos[0]){const r=a.retangulos[0];a.texto.split('\n').forEach((linha,i)=>{try{pg.drawText(linha,{x:r[0],y:r[3]-TAMANHO_TEXTO_PDF*(i+1)*1.3+2,size:TAMANHO_TEXTO_PDF,font:fonte,color:c})}catch{/* caractere fora da fonte padrão: a linha fica só no LicitaForce */}});continue}
   if(a.tipo==='desenho'){for(const t of a.tracos??[])for(let i=0;i+3<t.length;i+=2)pg.drawLine({start:{x:t[i],y:t[i+1]},end:{x:t[i+2],y:t[i+3]},thickness:2,color:c});continue}
   if(a.tipo==='imagem'&&a.imagem&&a.retangulos[0]){const r=a.retangulos[0],dados=Uint8Array.from(atob(a.imagem.split(',')[1]),ch=>ch.charCodeAt(0));const img=a.imagem.startsWith('data:image/png')?await doc.embedPng(dados):await doc.embedJpg(dados);pg.drawImage(img,{x:r[0],y:r[1],width:r[2]-r[0],height:r[3]-r[1]});continue}
   if(a.tipo==='grifo'||a.tipo==='area')for(const r of a.retangulos)pg.drawRectangle({x:r[0],y:r[1],width:r[2]-r[0],height:r[3]-r[1],color:c,opacity:.32})}const data=await doc.save();baixarBlob(new Blob([data.slice()],{type:'application/pdf'}),`${normalizarNome(nome)}-anotado.pdf`)}catch{toast.error('Não foi possível exportar este PDF com grifos. Suas anotações continuam salvas na conta.')}finally{setExportando(false)}}
 const abrirNota=()=>{setEditorNota(true);setPainel(true)}
 function restaurar(){
  if(!marcas.podeRestaurar)return
  setConfirmarRestauro(false);setSelecao(null);setTextoNovo(null);setImagemNova(null);setNota('');setEditorNota(false);setFerramenta('selecao');window.getSelection()?.removeAllRanges()
  void marcas.restaurarOriginal()
 }
 function atalhosEdicao(e:React.KeyboardEvent){
  if(!(e.ctrlKey||e.metaKey)||e.altKey)return
  const tecla=e.key.toLowerCase()
  if(tecla==='f'){e.preventDefault();setBuscaAberta(true);setTimeout(()=>buscaRef.current?.focus(),0);return}
  if(!(e.target instanceof HTMLElement)||e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')||confirmarRestauro)return
  if(tecla!=='z'&&tecla!=='y')return
  e.preventDefault()
  if(tecla==='y'||e.shiftKey)void marcas.refazer();else void marcas.desfazer()
 }
 const conteudo=<div className={cn('lf-pdf flex min-h-0 min-w-0 flex-col bg-muted/30 text-foreground',expandido||telaCheia?'h-full':'h-[78dvh] min-h-[420px] max-h-[950px]')} tabIndex={-1} onKeyDown={atalhosEdicao}>
  <div className="shrink-0 space-y-2 border-b bg-card p-2">
   <div className="flex items-center gap-0.5 overflow-x-auto pb-0.5 sm:gap-1" role="toolbar" aria-label="Ferramentas do PDF">
    <Botao rotulo={miniaturas?'Fechar miniaturas':'Miniaturas das páginas'} ativo={miniaturas} onClick={()=>setMiniaturas(v=>!v)}><PanelLeft className="h-5 w-5"/></Botao>
    <Botao rotulo="Texto de PDF digitalizado (OCR)" ativo={ocrAberto} onClick={()=>setOcrAberto(v=>!v)}><ScanText className="h-5 w-5"/></Botao>
    <Botao rotulo="Pesquisar no documento" ativo={buscaAberta} onClick={()=>{setBuscaAberta(v=>!v);setTimeout(()=>buscaRef.current?.focus(),0)}}><Search className="h-5 w-5"/></Botao>
    <Input aria-label="Página do PDF" type="number" min={1} max={pdf.doc.numPages} className="h-8 w-11 shrink-0 px-0.5 text-center sm:h-9 sm:w-14" value={pagina} onChange={e=>irPagina(paginaValida(Number(e.target.value),pdf.doc.numPages))}/><span className="shrink-0 px-0.5 text-sm">de {pdf.doc.numPages}</span>
    <Botao rotulo="Diminuir zoom" onClick={()=>{setAjustar(false);setEscala(v=>Math.max(.25,Math.round((v-.25)*4)/4||.25))}}><Minus className="h-5 w-5"/></Botao>
    <Botao rotulo="Aumentar zoom" onClick={()=>{setAjustar(false);setEscala(v=>Math.min(4,Math.round((v+.25)*4)/4))}}><Plus className="h-5 w-5"/></Botao>
    <span className="mx-0.5 h-6 w-px shrink-0 bg-border" aria-hidden="true"/>
    <Botao rotulo={selecao?.retangulos.length?'Grifar o texto selecionado':'Marca-texto: selecione o texto para grifar'} ativo={ferramenta==='grifo'} onClick={()=>{if(selecao?.retangulos.length&&ferramenta!=='grifo'){void salvar('grifo');return}escolher('grifo')}} onPointerDown={e=>e.preventDefault()}><Highlighter className="h-5 w-5"/></Botao>
    <Botao rotulo="Texto: toque na página onde escrever" ativo={ferramenta==='texto'} onClick={()=>escolher('texto')}><Type className="h-5 w-5"/></Botao>
    <Botao rotulo="Caneta: desenhe na página" ativo={ferramenta==='desenho'} onClick={()=>escolher('desenho')}><PenLine className="h-5 w-5"/></Botao>
    <Botao rotulo="Inserir imagem" ativo={ferramenta==='imagem'} onClick={()=>arquivoImagem.current?.click()}><ImagePlus className="h-5 w-5"/></Botao>
    <input ref={arquivoImagem} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void prepararImagem(f)}}/>
    <Botao rotulo={mais?'Menos opções':'Mais opções'} ativo={mais} onClick={()=>setMais(v=>!v)}><ChevronsRight className={cn('h-5 w-5 transition-transform',mais&&'rotate-90')}/></Botao>
   </div>
   <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Histórico de edição do PDF">
    <Button tamanho="sm" variante="contorno" className="min-h-11 sm:min-h-9" disabled={!marcas.podeDesfazer||confirmarRestauro} onClick={()=>void marcas.desfazer()} aria-keyshortcuts="Control+Z Meta+Z"><Undo2 className="h-4 w-4" aria-hidden="true"/>Desfazer</Button>
    <Button tamanho="sm" variante="contorno" className="min-h-11 sm:min-h-9" disabled={!marcas.podeRefazer||confirmarRestauro} onClick={()=>void marcas.refazer()} aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z"><Redo2 className="h-4 w-4" aria-hidden="true"/>Refazer</Button>
    <Button tamanho="sm" variante="contorno" className="min-h-11 sm:min-h-9" disabled={!marcas.podeRestaurar||confirmarRestauro} aria-expanded={confirmarRestauro} onClick={()=>setConfirmarRestauro(true)}><RotateCcw className="h-4 w-4" aria-hidden="true"/>Restaurar original</Button>
   </div>
   {confirmarRestauro&&<div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2" role="group" aria-label="Confirmar restauração do PDF">
    <p className="min-w-0 basis-full text-sm">Remover suas anotações deste PDF? O arquivo original não muda. Você pode desfazer enquanto este leitor estiver aberto.</p>
    <Button tamanho="sm" variante="contorno" className="min-h-11 sm:min-h-9" autoFocus onClick={()=>setConfirmarRestauro(false)}>Cancelar</Button>
    <Button tamanho="sm" className="min-h-11 sm:min-h-9" disabled={!marcas.podeRestaurar} onClick={restaurar}>Remover minhas anotações</Button>
   </div>}
   {ferramenta!=='selecao'&&<div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-2 py-1.5 text-xs">
    <span className="font-medium">{ferramenta==='grifo'?'Marca-texto: selecione um trecho e solte para grifar.':ferramenta==='texto'?'Texto: toque na página onde o texto deve ficar.':ferramenta==='desenho'?'Caneta: desenhe com o dedo ou o mouse.':ferramenta==='imagem'?'Imagem: toque na página onde a imagem deve ficar.':'Área: arraste para marcar uma região.'}</span>
    <span className="flex items-center gap-1" role="radiogroup" aria-label="Cor">{(ferramenta==='grifo'||ferramenta==='area'?CORES_GRIFO:CORES_CANETA).map(c=><button key={c} type="button" role="radio" aria-checked={cor===c} aria-label={NOMES_COR[c]} onClick={()=>setCor(c)} className={cn('h-6 w-6 rounded-full border-2 ring-1 ring-border',cor===c?'border-foreground':'border-transparent')} style={{backgroundColor:c}}/>)}</span>
    <Button tamanho="sm" variante="fantasma" onClick={()=>escolher('selecao')}>Concluir</Button>
   </div>}
   {textoNovo&&<form className="flex flex-wrap items-start gap-2 rounded-lg border bg-background p-2" onSubmit={e=>{e.preventDefault();void salvarTexto()}}><Textarea aria-label={`Texto para a página ${textoNovo.pagina}`} value={textoNovo.texto} maxLength={1000} rows={2} autoFocus className="min-w-0 flex-1 basis-48" placeholder={`Escreva o texto da página ${textoNovo.pagina}`} onChange={e=>setTextoNovo(t=>t&&{...t,texto:e.target.value})}/><div className="flex gap-1"><Button tamanho="sm" disabled={!textoNovo.texto.trim()}>Inserir</Button><Button tamanho="sm" variante="fantasma" type="button" onClick={()=>setTextoNovo(null)}>Cancelar</Button></div></form>}
   {imagemNova&&ferramenta==='imagem'&&<p className="flex items-center gap-2 text-xs"><img src={imagemNova.url} alt="" className="h-8 w-8 rounded border object-contain"/>Toque na página para colocar a imagem. <button className="underline" onClick={()=>{setImagemNova(null);escolher('selecao')}}>Cancelar</button></p>}
   {mais&&<div className="flex flex-wrap items-center gap-1.5">
    <Select aria-label="Zoom do PDF" className="h-9 w-28" value={ajustar?'largura':String(escala)} onChange={e=>{setAjustar(e.target.value==='largura');if(e.target.value!=='largura')setEscala(Number(e.target.value))}}><option value="largura">Largura</option>{!ajustar&&escala*4%1!==0&&<option value={String(escala)}>{Math.round(escala*100)}%</option>}{Array.from({length:16},(_,i)=>(i+1)/4).map(v=><option key={v} value={v}>{v*100}%</option>)}</Select>
    <Button tamanho="sm" variante="contorno" onClick={()=>setRotacao(v=>(v+90)%360)}><RotateCw className="h-4 w-4"/>Girar</Button>
    <Button tamanho="sm" variante={ferramenta==='area'?'primario':'contorno'} aria-pressed={ferramenta==='area'} onClick={()=>escolher('area')}><Square className="h-4 w-4"/>Marcar área</Button>
    <Button tamanho="sm" variante="contorno" onClick={abrirNota}><MessageSquare className="h-4 w-4"/>Nota</Button>
    <Button tamanho="sm" variante="contorno" aria-expanded={painel} onClick={()=>setPainel(v=>!v)}>Anotações ({marcas.anotacoes.length})</Button>
    {!expandido&&<Button tamanho="sm" variante="contorno" onClick={()=>setTelaCheia(true)}><Maximize2 className="h-4 w-4"/>Tela cheia</Button>}
    <Button tamanho="sm" variante="contorno" onClick={abrirFora}><ExternalLink className="h-4 w-4"/>Abrir fora</Button>
    <Button tamanho="sm" variante="contorno" onClick={()=>baixarBlob(new Blob([bytes.slice()],{type:'application/pdf'}),`${normalizarNome(nome)}.pdf`)}><Download className="h-4 w-4"/>Baixar original</Button>
    <Button tamanho="sm" variante="contorno" carregando={exportando} onClick={()=>void exportar()}>Baixar com anotações</Button>
   </div>}
   {buscaAberta&&<form className="flex flex-wrap items-center gap-1.5" onSubmit={e=>{e.preventDefault();void pesquisar()}}><Input ref={buscaRef} aria-label="Pesquisar no PDF" placeholder="Pesquisar palavras no documento" className="min-w-0 flex-1 basis-40" value={busca} maxLength={200} onChange={e=>{geracaoBusca.current++;buscaAtiva.current?.abort();setBuscandoOcr(false);setPendentesOcr(0);setBusca(e.target.value);setResultados([]);setBuscaConcluida(false);setSemTextoNaBusca(0);setProcurando(0)}}/><Button tamanho="icone" variante="contorno" aria-label="Pesquisar palavras no PDF" type="submit"><Search className="h-4 w-4"/></Button><Button tamanho="icone" variante="contorno" type="button" aria-label="Ocorrência anterior" disabled={!resultados.length} onClick={()=>irResultado(-1)}><ChevronLeft className="h-4 w-4"/></Button><Button tamanho="icone" variante="contorno" type="button" aria-label="Próxima ocorrência" disabled={!resultados.length} onClick={()=>irResultado(1)}><ChevronRight className="h-4 w-4"/></Button><span role="status" className="text-xs">{buscandoOcr?'Reconhecendo texto localmente…':procurando?`Buscando: página ${procurando}/${pdf.doc.numPages}`:resultados.length?`${resultado+1} de ${resultados.length}${limitado?' ou mais':''}`:erroBusca||(buscaConcluida?(pendentesOcr?'Nenhuma ocorrência nas páginas já pesquisadas':'Nenhuma ocorrência'):'Busca no documento inteiro')}</span></form>}
   {buscaAberta&&buscandoOcr&&<button type="button" className="text-xs underline" onClick={()=>ocr.cancelar()}>Parar OCR e manter a busca no texto disponível</button>}
   {buscaAberta&&buscaConcluida&&pendentesOcr>0&&!limitado&&<p className="text-xs text-muted-foreground">{pendentesOcr} página(s) ainda aguardam reconhecimento. <button type="button" className="font-medium underline" disabled={ocr.ocupado} onClick={()=>void pesquisar()}>Continuar busca</button></p>}
   {buscaAberta&&buscaConcluida&&semTextoNaBusca>pendentesOcr&&<p className="text-xs text-muted-foreground">{semTextoNaBusca-pendentesOcr} página(s) foram processadas sem texto reconhecível. <button type="button" className="font-medium underline" onClick={()=>setOcrAberto(true)}>Abrir reconhecimento de texto</button></p>}
   {ocrAberto&&<PdfOcrPainel ocr={ocr} original={bytes} nome={nome} pagina={pagina} total={pdf.doc.numPages} rotacao={rotacao} irPagina={irPagina} termo={resultados[resultado]?.ocr&&resultados[resultado]?.pagina===pagina?busca.trim():undefined}/>}
   <p role="status" className={cn('text-xs',marcas.erro||marcas.pendentes.length?'text-amber-700 dark:text-amber-300':'text-muted-foreground')}>{marcas.salvando?'Salvando anotações…':marcas.carregando?'Carregando suas anotações…':marcas.pendentes.length?(marcas.localOk?'Rascunho neste aparelho; sincronização pendente.':'Ainda não salvo. Mantenha o leitor aberto e tente novamente.'):marcas.erro||'Grifos, textos, desenhos e notas salvos na sua conta; o original é preservado.'} {marcas.pendentes.length>0&&<button className="underline" onClick={()=>void marcas.sincronizar()}>Tentar salvar novamente</button>}{posicaoErro&&' Posição de leitura ainda não sincronizada.'}</p>
  </div>
  <div className="relative flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
   {miniaturas&&<Miniaturas doc={pdf.doc} pagina={pagina} aoIr={p=>{irPagina(p);if(window.matchMedia('(max-width: 767px)').matches)setMiniaturas(false)}}/>}
   {pronto?<DocumentoContinuo doc={pdf.doc} paginaInicial={pagina} destino={destino} escala={escala} ajustar={ajustar} rotacao={rotacao} marcas={marcas.anotacoes} ocorrencia={resultados[resultado]?.ocr?null:resultados[resultado]??null} ferramenta={ferramenta==='imagem'&&!imagemNova?'selecao':ferramenta} cor={corDe(ferramenta==='selecao'?'grifo':ferramenta)} aoSelecionar={setSelecao} aoMarcarArea={s=>void salvar('area',s)} aoPonto={aoPontoEstavel} aoTraco={aoTracoEstavel} aoPagina={setPagina} aoZoom={aoZoom}/>:<p className="p-4">Preparando páginas…</p>}
   {painel&&<aside className="max-h-[40%] min-w-0 shrink-0 space-y-3 overflow-y-auto border-t bg-card p-3 md:max-h-none md:w-72 md:border-l md:border-t-0" aria-label="Anotações do PDF">{editorNota&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();if(nota.trim())void salvar('nota')}}><Textarea aria-label="Texto da nota" value={nota} maxLength={5000} rows={3} onChange={e=>setNota(e.target.value)} autoFocus/><Button tamanho="sm" disabled={!nota.trim()}>Salvar nota</Button></form>}{!marcas.anotacoes.length&&<p className="text-sm text-muted-foreground">Selecione texto para grifar ou marque uma área da página. Você também pode salvar uma nota.</p>}{marcas.anotacoes.map(a=><div key={a.id} className="space-y-1 rounded-lg border p-2 text-sm" style={{borderLeft:`4px solid ${a.cor}`}}><button className="text-xs font-semibold text-primary underline" onClick={()=>irPagina(a.pagina)}>Página {a.pagina}</button><p className="whitespace-pre-wrap break-words">{a.tipo==='desenho'?'Desenho à caneta':a.tipo==='imagem'?'Imagem inserida':a.texto||a.nota||'Área marcada'}</p>{a.texto&&a.nota&&<p className="whitespace-pre-wrap break-words">{a.nota}</p>}<Button tamanho="sm" variante="fantasma" aria-label={`Excluir anotação da página ${a.pagina}`} disabled={marcas.salvando} onClick={()=>void marcas.excluir(a.id)}><Trash2 className="h-3.5 w-3.5"/>Excluir</Button></div>)}</aside>}
  </div>
 </div>
 return <>{!telaCheia&&conteudo}<Dialog.Root open={telaCheia} onOpenChange={setTelaCheia}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/70"/><Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex min-h-0 flex-col bg-card pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"><header className="flex shrink-0 items-center gap-3 border-b px-3 py-2"><Dialog.Title className="min-w-0 flex-1 truncate text-sm font-semibold">{nome}</Dialog.Title><Dialog.Close className="rounded-lg p-2" aria-label="Fechar tela cheia do PDF"><X className="h-5 w-5"/></Dialog.Close></header><div className="min-h-0 flex-1">{telaCheia&&conteudo}</div></Dialog.Content></Dialog.Portal></Dialog.Root></>
}

/** Todas as folhas têm lugar na rolagem; só as próximas da tela mantêm canvas em memória. */
interface Interacao {ferramenta:Ferramenta;cor:string;aoSelecionar:(s:Selecao|null)=>void;aoMarcarArea:(s:Selecao)=>void;aoPonto:(p:PontoPdf)=>void;aoTraco:(pagina:number,pontos:[number,number][])=>void}
function DocumentoContinuo({doc,paginaInicial,destino,escala,ajustar,rotacao,marcas,ocorrencia,ferramenta,cor,aoSelecionar,aoMarcarArea,aoPonto,aoTraco,aoPagina,aoZoom}:{doc:PDFDocumentProxy;paginaInicial:number;destino:{pagina:number;sequencia:number};escala:number;ajustar:boolean;rotacao:number;marcas:AnotacaoPdf[];ocorrencia:OcorrenciaPdf|null;aoPagina:(p:number)=>void;aoZoom:(v:number)=>void}&Interacao){
 const gesto=useRef<{distancia:number;escala:number}|null>(null)
 const raiz=useRef<HTMLDivElement>(null),inicial=useRef(paginaInicial),ancora=useRef({pagina:paginaInicial,fracao:0}),visiveis=useRef(new Map<number,HTMLElement>())
 const[largura,setLargura]=useState(700),[ativas,setAtivas]=useState(()=>new Set([paginaInicial]))
 const ir=useCallback((p:number,fracao=0)=>{const r=raiz.current,el=r?.querySelector<HTMLElement>(`[data-pdf-pagina="${p}"]`);if(r&&el)r.scrollTop+=el.getBoundingClientRect().top-r.getBoundingClientRect().top+fracao*el.offsetHeight},[])
 useEffect(()=>{const r=raiz.current;if(!r)return;const medir=()=>setLargura(Math.max(160,r.clientWidth-24));medir();const ro=new ResizeObserver(medir);ro.observe(r);return()=>ro.disconnect()},[])
 useEffect(()=>{const r=raiz.current;if(!r)return;const folhas=[...r.querySelectorAll<HTMLElement>('[data-pdf-pagina]')],mapaVisivel=visiveis.current
  const perto=new IntersectionObserver(es=>setAtivas(antes=>{const proxima=new Set(antes);for(const e of es){const p=Number((e.target as HTMLElement).dataset.pdfPagina);if(e.isIntersecting)proxima.add(p);else proxima.delete(p)}return proxima}),{root:r,rootMargin:'500px 0px'})
  const visivel=new IntersectionObserver(es=>{for(const e of es){const el=e.target as HTMLElement,p=Number(el.dataset.pdfPagina);if(e.isIntersecting)mapaVisivel.set(p,el);else mapaVisivel.delete(p)}r.dispatchEvent(new Event('scroll'))},{root:r})
  for(const f of folhas){perto.observe(f);visivel.observe(f)}
  return()=>{perto.disconnect();visivel.disconnect();mapaVisivel.clear()}
 },[doc])
 useLayoutEffect(()=>{ir(inicial.current)},[ir])
 useLayoutEffect(()=>{ir(ancora.current.pagina,ancora.current.fracao)},[escala,ajustar,rotacao,largura,ir])
 useEffect(()=>{if(destino.sequencia){ancora.current={pagina:destino.pagina,fracao:0};ir(destino.pagina);aoPagina(destino.pagina)}},[destino,ir,aoPagina])
 useEffect(()=>{const r=raiz.current;if(!r)return;let frame=0
  const atualizar=()=>{frame=0;const topo=r.getBoundingClientRect().top;const lista=[...visiveis.current].filter(([,e])=>e.getBoundingClientRect().bottom>topo+20).sort((a,b)=>a[0]-b[0]);const atual=lista[0];if(atual){const[p,el]=atual;ancora.current={pagina:p,fracao:Math.max(0,(topo-el.getBoundingClientRect().top)/el.offsetHeight)};aoPagina(p)}}
  const scroll=()=>{if(!frame)frame=requestAnimationFrame(atualizar)};r.addEventListener('scroll',scroll,{passive:true});return()=>{r.removeEventListener('scroll',scroll);cancelAnimationFrame(frame)}
 },[aoPagina])
 useEffect(()=>{const r=raiz.current;if(!r)return
  const zoomAtual=()=>Number(r.querySelector<HTMLElement>(`[data-pdf-pagina="${ancora.current.pagina}"] [data-pdf-escala]`)?.dataset.pdfEscala)||(ajustar?largura/595*.75:escala)
  const distancia=(e:TouchEvent)=>Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY)
  const inicio=(e:TouchEvent)=>{if(e.touches.length===2)gesto.current={distancia:distancia(e),escala:zoomAtual()}}
  const mover=(e:TouchEvent)=>{if(gesto.current&&e.touches.length===2){e.preventDefault();aoZoom(gesto.current.escala*distancia(e)/Math.max(1,gesto.current.distancia))}}
  const fim=(e:TouchEvent)=>{if(e.touches.length<2)gesto.current=null}
  const roda=(e:WheelEvent)=>{if(e.ctrlKey||e.metaKey){e.preventDefault();aoZoom(zoomAtual()*Math.exp(-e.deltaY*.005))}}
  r.addEventListener('touchstart',inicio,{passive:true});r.addEventListener('touchmove',mover,{passive:false});r.addEventListener('touchend',fim);r.addEventListener('touchcancel',fim);r.addEventListener('wheel',roda,{passive:false})
  return()=>{r.removeEventListener('touchstart',inicio);r.removeEventListener('touchmove',mover);r.removeEventListener('touchend',fim);r.removeEventListener('touchcancel',fim);r.removeEventListener('wheel',roda)}
 },[escala,ajustar,largura,aoZoom])
 const porPagina=useMemo(()=>{const m=new Map<number,AnotacaoPdf[]>();for(const a of marcas){const l=m.get(a.pagina)??[];l.push(a);m.set(a.pagina,l)}return m},[marcas])
 return <div ref={raiz} data-pdf-rolagem style={{touchAction:'pan-x pan-y'}} className="relative min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain bg-slate-200 dark:bg-slate-900" aria-label="Páginas do documento PDF, rolagem contínua" tabIndex={0}>
  {Array.from({length:doc.numPages},(_,i)=><FolhaPdf key={i+1} doc={doc} pagina={i+1} escala={escala} ajustar={ajustar} rotacao={rotacao} largura={largura} ativa={ativas.has(i+1)} marcas={porPagina.get(i+1)??SEM_MARCAS} ocorrencia={ocorrencia?.pagina===i+1?ocorrencia:null} ferramenta={ferramenta} cor={cor} aoSelecionar={aoSelecionar} aoMarcarArea={aoMarcarArea} aoPonto={aoPonto} aoTraco={aoTraco}/>)}
 </div>
}
const SEM_MARCAS:AnotacaoPdf[]=[]

function PaginaPdf({doc,pagina,escala,ajustar,rotacao,largura,ativa,marcas,ocorrencia,ferramenta,cor,aoSelecionar,aoMarcarArea,aoPonto,aoTraco}:{doc:PDFDocumentProxy;pagina:number;escala:number;ajustar:boolean;rotacao:number;largura:number;ativa:boolean;marcas:AnotacaoPdf[];ocorrencia:OcorrenciaPdf|null}&Interacao){
 const modoArea=ferramenta==='area',[traco,setTraco]=useState<[number,number][]|null>(null)
 const folha=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),texto=useRef<HTMLDivElement>(null)
 const[pg,setPg]=useState<PDFPageProxy|null>(null),[carregando,setCarregando]=useState(true),[erro,setErro]=useState(''),[semTexto,setSemTexto]=useState(false),[textoPronto,setTextoPronto]=useState<{divs:HTMLElement[];itens:string[]}|null>(null),[destaques,setDestaques]=useState<{left:number;top:number;width:number;height:number}[]>([]),[arrasto,setArrasto]=useState<{left:number;top:number;width:number;height:number}|null>(null)
 const inicioArea=useRef<{x:number;y:number}|null>(null)
 useEffect(()=>{if(!ativa||pg)return;let cancelado=false;void doc.getPage(pagina).then(p=>{if(!cancelado)setPg(p)}).catch(()=>{if(!cancelado)setErro('Não foi possível abrir esta página.')});return()=>{cancelado=true}},[ativa,doc,pagina,pg])
 const view=useMemo(()=>{if(!pg)return null;const base=pg.getViewport({scale:1,rotation:(pg.rotate+rotacao)%360});return pg.getViewport({scale:ajustar?largura/base.width:escala*96/72,rotation:(pg.rotate+rotacao)%360})},[pg,rotacao,escala,ajustar,largura])
 const altura=view?.height??(ajustar?largura*842/595:842*escala*96/72),larguraFolha=view?.width??(ajustar?largura:595*escala*96/72)
 useEffect(()=>{if(!ativa||!pg||!view)return;let cancelado=false,tarefa:RenderTask|undefined,camada:CamadaTexto|undefined;setCarregando(true);setErro('');setTextoPronto(null);setDestaques([]);setArrasto(null);inicioArea.current=null
  void(async()=>{try{const v=view;if(!canvas.current||!texto.current)return
   const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(4000000/(v.width*v.height)),8192/Math.max(v.width,v.height))
   canvas.current.width=Math.max(1,Math.ceil(v.width*ratio));canvas.current.height=Math.max(1,Math.ceil(v.height*ratio));canvas.current.style.width=`${v.width}px`;canvas.current.style.height=`${v.height}px`
   tarefa=pg.render({canvas:canvas.current,viewport:v,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0]})
   void tarefa.promise.catch(()=>{})
   const tc=await pg.getTextContent();if(cancelado)return;texto.current.replaceChildren();texto.current.style.setProperty('--scale-factor',String(v.scale));texto.current.style.setProperty('--user-unit',String(pg.userUnit));texto.current.style.setProperty('--total-scale-factor',String(v.scale*pg.userUnit))
   const{TextLayer}=await import('pdfjs-dist/legacy/build/pdf.mjs');if(cancelado)return;camada=new TextLayer({textContentSource:tc,container:texto.current,viewport:v});await Promise.all([tarefa.promise,camada.render()]);if(cancelado)return
   setTextoPronto({divs:camada.textDivs,itens:camada.textContentItemsStr});setSemTexto(!camada.textContentItemsStr.some(t=>t.trim()));setCarregando(false)
  }catch{if(!cancelado){setErro('Não foi possível renderizar esta página. Tente outro zoom ou baixe o original.');setCarregando(false)}}})()
  return()=>{cancelado=true;tarefa?.cancel();camada?.cancel()}
 },[ativa,pg,view,pagina])
 useEffect(()=>{const selecionar=()=>{const sel=window.getSelection(),el=folha.current;if(!sel||!sel.rangeCount||!el||!view||!ativa)return;const r=sel.getRangeAt(0);if(!el.contains(r.commonAncestorContainer)||sel.isCollapsed||modoArea)return
   const b=el.getBoundingClientRect(),rs:Array<RetanguloPdf>=[]
   for(const rect of r.getClientRects()){const x=Math.max(b.left,rect.left),y=Math.max(b.top,rect.top),x2=Math.min(b.right,rect.right),y2=Math.min(b.bottom,rect.bottom);if(x2-x>1&&y2-y>1)rs.push(retanguloPdf(view,(x-b.left)*view.width/b.width,(y-b.top)*view.height/b.height,(x2-b.left)*view.width/b.width,(y2-b.top)*view.height/b.height));if(rs.length>=100)break}
   if(rs.length)aoSelecionar({pagina,texto:sel.toString().slice(0,5000),retangulos:rs})
  };document.addEventListener('selectionchange',selecionar);return()=>document.removeEventListener('selectionchange',selecionar)
 },[view,aoSelecionar,modoArea,ativa,pagina])
 useEffect(()=>{if(!ocorrencia||!textoPronto||!folha.current||!view){setDestaques([]);return}const b=folha.current.getBoundingClientRect(),rs:{left:number;top:number;width:number;height:number}[]=[];let inicio=0
  for(let i=0;i<textoPronto.itens.length;i++){const str=textoPronto.itens[i],div=textoPronto.divs[i],fim=inicio+str.length
   if(div?.firstChild&&ocorrencia.inicio<fim&&ocorrencia.fim>inicio){const r=document.createRange();r.setStart(div.firstChild,Math.max(0,ocorrencia.inicio-inicio));r.setEnd(div.firstChild,Math.min(str.length,ocorrencia.fim-inicio));for(const c of r.getClientRects())rs.push({left:(c.left-b.left)*view.width/b.width,top:(c.top-b.top)*view.height/b.height,width:c.width*view.width/b.width,height:c.height*view.height/b.height})}
   inicio=fim+1
  }setDestaques(rs);if(rs[0]&&folha.current){const raiz=folha.current.closest('[data-pdf-rolagem]') as HTMLElement|null;if(raiz){const top=folha.current.getBoundingClientRect().top-raiz.getBoundingClientRect().top+raiz.scrollTop;raiz.scrollTo({top:Math.max(0,top+rs[0].top-40),left:Math.max(0,rs[0].left-raiz.clientWidth/3)})}}
 },[ocorrencia,textoPronto,view])
 const ponto=(e:React.PointerEvent)=>{const b=folha.current!.getBoundingClientRect();return {x:Math.max(0,Math.min(view!.width,(e.clientX-b.left)*view!.width/b.width)),y:Math.max(0,Math.min(view!.height,(e.clientY-b.top)*view!.height/b.height))}}
 return <section data-pdf-pagina={pagina} aria-label={`Página ${pagina}`} className="relative mx-auto py-3" style={{height:altura+24,minWidth:larguraFolha}}>
  {!ativa&&<div className="mx-auto bg-white p-3 text-xs text-slate-500 shadow" style={{width:larguraFolha,height:altura}}>Página {pagina}</div>}
  {ativa&&<>
  {carregando&&<p role="status" className="sticky left-0 top-0 z-10 bg-card/95 p-2 text-xs">Carregando página {pagina}…</p>}{erro&&<p role="alert" className="p-3 text-sm text-destructive">{erro}</p>}
  <div ref={folha} className="relative mx-auto my-3 bg-white shadow" style={{width:larguraFolha,height:altura}} data-pdf-folha={pagina} data-pdf-escala={view?view.scale*.75:escala}>
   <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 block"/>
   <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">{view&&marcas.filter(a=>a.tipo==='grifo'||a.tipo==='area').flatMap(a=>a.retangulos.map((r,i)=><div key={`${a.id}:${i}`} data-pdf-grifo={a.id} className="absolute" style={{...retanguloTela(view,r),backgroundColor:a.cor,opacity:.32}}/>))}</div>
   {view&&<MarcasDesenhadas view={view} marcas={marcas} traco={traco} cor={cor}/>}
   <div ref={texto} className="textLayer absolute inset-0 z-[2]" role="document" aria-label={`Texto da página ${pagina}`}/>
   <div className="pointer-events-none absolute inset-0 z-[3]" aria-hidden="true">{destaques.map((r,i)=><div key={i} className="absolute border border-orange-600 bg-orange-400/40" style={r}/>)}{arrasto&&<div className="absolute border-2 border-primary bg-primary/20" style={arrasto}/>}</div>
   {(ferramenta==='texto'||ferramenta==='imagem')&&view&&<div className="absolute inset-0 z-[4] cursor-copy" role="region" aria-label={ferramenta==='texto'?'Toque onde o texto deve ficar':'Toque onde a imagem deve ficar'} onClick={e=>{const p=ponto(e as unknown as React.PointerEvent),q=view.convertToPdfPoint(p.x,p.y);aoPonto({pagina,x:q[0],y:q[1]})}}/>}
   {ferramenta==='desenho'&&view&&<div className="absolute inset-0 z-[4] touch-none cursor-crosshair" role="region" aria-label="Desenhe com o dedo ou o mouse"
    onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);const p=ponto(e);setTraco([[p.x,p.y]])}}
    onPointerMove={e=>{if(!traco)return;const p=ponto(e);setTraco(t=>t&&t.length<3000?[...t,[p.x,p.y]]:t)}}
    onPointerUp={()=>{const t=traco;setTraco(null);if(t&&t.length>1)aoTraco(pagina,t.map(([x,y])=>{const q=view.convertToPdfPoint(x,y);return [q[0],q[1]] as [number,number]}))}}
    onPointerCancel={()=>setTraco(null)}/>}
   {modoArea&&view&&<div className="absolute inset-0 z-[4] touch-none cursor-crosshair" role="region" aria-label="Arraste para marcar uma área" onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);inicioArea.current=ponto(e)}} onPointerMove={e=>{const a=inicioArea.current;if(!a)return;const p=ponto(e);setArrasto({left:Math.min(a.x,p.x),top:Math.min(a.y,p.y),width:Math.abs(a.x-p.x),height:Math.abs(a.y-p.y)})}} onPointerUp={e=>{const a=inicioArea.current;inicioArea.current=null;setArrasto(null);if(!a)return;const p=ponto(e);if(Math.abs(a.x-p.x)>3&&Math.abs(a.y-p.y)>3)aoMarcarArea({pagina,texto:'',retangulos:[retanguloPdf(view,a.x,a.y,p.x,p.y)]})}} onPointerCancel={()=>{inicioArea.current=null;setArrasto(null)}}/>}
  </div>
  {!carregando&&semTexto&&<p className="sticky bottom-0 bg-card/95 p-2 text-xs text-muted-foreground">Esta página não tem texto selecionável. Abra “Texto de PDF digitalizado (OCR)” na barra para ler a imagem.</p>}
 </>}
 </section>
}

const FolhaPdf=memo(PaginaPdf)

/** Texto livre, traços da caneta e imagens, desenhados por cima da página (posições guardadas em pontos do PDF). */
function MarcasDesenhadas({view,marcas,traco,cor}:{view:PageViewport;marcas:AnotacaoPdf[];traco:[number,number][]|null;cor:string}){
 const linhas=marcas.filter(a=>a.tipo==='desenho'),textos=marcas.filter(a=>a.tipo==='texto'),imagens=marcas.filter(a=>a.tipo==='imagem'&&a.imagem)
 const pts=(t:number[])=>{const o:string[]=[];for(let i=0;i+1<t.length;i+=2){const v=view.convertToViewportPoint(t[i],t[i+1]);o.push(`${v[0].toFixed(1)},${v[1].toFixed(1)}`)}return o.join(' ')}
 return <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">
  {imagens.map(a=>a.retangulos[0]&&<img key={a.id} src={a.imagem!} alt="" className="absolute object-fill" style={retanguloTela(view,a.retangulos[0])}/>)}
  {textos.map(a=>a.retangulos[0]&&<div key={a.id} className="absolute whitespace-pre font-sans leading-[1.3]" style={{...retanguloTela(view,a.retangulos[0]),width:'auto',height:'auto',color:a.cor,fontSize:TAMANHO_TEXTO_PDF*view.scale}}>{a.texto}</div>)}
  {(linhas.length>0||traco)&&<svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${view.width} ${view.height}`}>
   {linhas.flatMap(a=>(a.tracos??[]).map((t,i)=><polyline key={`${a.id}:${i}`} points={pts(t)} fill="none" stroke={a.cor} strokeWidth={2*view.scale} strokeLinecap="round" strokeLinejoin="round"/>))}
   {traco&&<polyline points={traco.map(p=>p.join(',')).join(' ')} fill="none" stroke={cor} strokeWidth={2*view.scale} strokeLinecap="round" strokeLinejoin="round"/>}
  </svg>}
 </div>
}

/** Coluna de miniaturas: cada página é desenhada pequena só quando aparece na coluna. */
function Miniaturas({doc,pagina,aoIr}:{doc:PDFDocumentProxy;pagina:number;aoIr:(p:number)=>void}){
 const raiz=useRef<HTMLDivElement>(null),[visiveis,setVisiveis]=useState(()=>new Set<number>([1,2,3,4]))
 useEffect(()=>{const r=raiz.current;if(!r)return;const o=new IntersectionObserver(es=>setVisiveis(v=>{const n=new Set(v);for(const e of es)if(e.isIntersecting)n.add(Number((e.target as HTMLElement).dataset.miniatura));return n}),{root:r,rootMargin:'300px 0px'});for(const el of r.querySelectorAll('[data-miniatura]'))o.observe(el);return()=>o.disconnect()},[doc])
 useEffect(()=>{raiz.current?.querySelector(`[data-miniatura="${pagina}"]`)?.scrollIntoView({block:'nearest'})},[pagina])
 return <nav ref={raiz} aria-label="Miniaturas das páginas" className="absolute inset-y-0 left-0 z-20 w-32 shrink-0 space-y-3 overflow-y-auto border-r bg-card p-2 shadow-lg md:static md:shadow-none">
  {Array.from({length:doc.numPages},(_,i)=>i+1).map(p=><button key={p} type="button" data-miniatura={p} onClick={()=>aoIr(p)} aria-current={p===pagina?'page':undefined} className={cn('block w-full rounded-md p-1 text-center text-xs',p===pagina?'bg-primary/15 ring-2 ring-primary':'hover:bg-muted')}>
   <Miniatura doc={doc} pagina={p} visivel={visiveis.has(p)}/><span className="mt-1 block">{p}</span></button>)}
 </nav>
}
function Miniatura({doc,pagina,visivel}:{doc:PDFDocumentProxy;pagina:number;visivel:boolean}){
 const canvas=useRef<HTMLCanvasElement>(null),[pronta,setPronta]=useState(false)
 useEffect(()=>{if(!visivel||pronta)return;let cancelado=false,tarefa:RenderTask|undefined
  void doc.getPage(pagina).then(pg=>{if(cancelado||!canvas.current)return;const base=pg.getViewport({scale:1}),v=pg.getViewport({scale:200/base.width});canvas.current.width=Math.ceil(v.width);canvas.current.height=Math.ceil(v.height);tarefa=pg.render({canvas:canvas.current,viewport:v});return tarefa.promise.then(()=>{if(!cancelado)setPronta(true)})}).catch(()=>{})
  return()=>{cancelado=true;tarefa?.cancel()}},[doc,pagina,visivel,pronta])
 return <canvas ref={canvas} aria-hidden="true" className={cn('mx-auto block w-full bg-white shadow-sm',!pronta&&'aspect-[3/4] animate-pulse bg-muted')}/>
}
