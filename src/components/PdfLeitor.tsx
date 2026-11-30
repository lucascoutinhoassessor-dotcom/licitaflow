import {useEffect,useRef,useState} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {ChevronLeft,ChevronRight,Download,Highlighter,Maximize2,MessageSquare,RotateCw,Search,Trash2,X,ZoomIn,ZoomOut} from 'lucide-react'
import {toast} from 'sonner'
import type {PDFDocumentProxy,PDFPageProxy,PageViewport,TextLayer as CamadaTexto,RenderTask} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import {useOrg} from '@/providers/OrgProvider'
import {useAuth} from '@/providers/AuthProvider'
import {supabase} from '@/lib/supabase'
import {useQuery} from '@tanstack/react-query'
import {usePdfAnotacoes} from '@/hooks/usePdfAnotacoes'
import {Button,Input,Select,Textarea} from '@/components/ui'
import {baixarBlob,chaveDocumento,CORES_PDF,ocorrenciasTexto,paginaValida,retanguloPdf,retanguloTela,type AnotacaoPdf,type OcorrenciaPdf,type RetanguloPdf} from '@/lib/pdfLeitor'
import {cn} from '@/lib/utils'

interface Selecao {texto:string;retangulos:RetanguloPdf[]}
interface Preferencias {pagina:number;escala:number;ajustar_largura:boolean;rotacao:number}
interface DadosPdf {doc:PDFDocumentProxy;chave:string}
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
 const[pagina,setPagina]=useState(1),[escala,setEscala]=useState(1),[ajustar,setAjustar]=useState(true),[rotacao,setRotacao]=useState(0),[pronto,setPronto]=useState(false),[telaCheia,setTelaCheia]=useState(false),[painel,setPainel]=useState(false),[busca,setBusca]=useState(''),[resultados,setResultados]=useState<OcorrenciaPdf[]>([]),[resultado,setResultado]=useState(0),[procurando,setProcurando]=useState(0),[limitado,setLimitado]=useState(false),[erroBusca,setErroBusca]=useState(''),[buscaConcluida,setBuscaConcluida]=useState(false),[cor,setCor]=useState<string>(CORES_PDF[0]),[modoArea,setModoArea]=useState(false),[selecao,setSelecao]=useState<Selecao|null>(null),[nota,setNota]=useState(''),[editorNota,setEditorNota]=useState(false),[exportando,setExportando]=useState(false),[posicaoErro,setPosicaoErro]=useState(false)
 const buscaRef=useRef<HTMLInputElement>(null),geracaoBusca=useRef(0),marcas=usePdfAnotacoes(org,usuario,pdf.chave)
 const pref=useQuery({queryKey:['pdf-leitura',org,usuario,pdf.chave],queryFn:async()=>{const{data,error}=await supabase.from('documento_leituras').select('*').eq('org_id',org).eq('usuario_id',usuario).eq('documento_chave',pdf.chave).maybeSingle();if(error)throw error;return data as Preferencias|null}})
 useEffect(()=>{if(pronto||!pref.isSuccess&&!pref.isError)return;if(pref.data){setPagina(paginaValida(pref.data.pagina,pdf.doc.numPages));setEscala(Number(pref.data.escala)||1);setAjustar(pref.data.ajustar_largura);setRotacao(pref.data.rotacao)}setPronto(true)},[pref.data,pref.isSuccess,pref.isError,pronto,pdf.doc.numPages])
 useEffect(()=>{if(!pronto)return;const t=setTimeout(()=>{void(async()=>{const{error}=await supabase.from('documento_leituras').upsert({org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina,escala,ajustar_largura:ajustar,rotacao,updated_at:new Date().toISOString()});setPosicaoErro(!!error)})()},600);return()=>clearTimeout(t)},[pronto,pagina,escala,ajustar,rotacao,org,usuario,pdf.chave])
 useEffect(()=>()=>{geracaoBusca.current++},[])
 async function pesquisar(){const geracao=++geracaoBusca.current;if(!busca.trim()){setResultados([]);return}setErroBusca('');setBuscaConcluida(false);setLimitado(false);const lista:OcorrenciaPdf[]=[]
  try{for(let p=1;p<=pdf.doc.numPages;p++){if(geracao!==geracaoBusca.current)return;setProcurando(p);const pg=await pdf.doc.getPage(p),tc=await pg.getTextContent();const texto=tc.items.filter(i=>'str'in i).map(i=>'str'in i?i.str:'').join(' ');lista.push(...ocorrenciasTexto(texto,busca,p));if(lista.length>=10000){setLimitado(true);lista.splice(10000);break}}
   if(geracao!==geracaoBusca.current)return;setResultados(lista);setResultado(0);setBuscaConcluida(true);if(lista[0])setPagina(lista[0].pagina)
  }catch{if(geracao===geracaoBusca.current)setErroBusca('Não foi possível terminar a busca. Tente novamente.')}finally{if(geracao===geracaoBusca.current)setProcurando(0)}
 }
 function irResultado(delta:number){if(!resultados.length)return;const n=(resultado+delta+resultados.length)%resultados.length;setResultado(n);setPagina(resultados[n].pagina)}
 async function salvar(tipo:AnotacaoPdf['tipo'],escolha=selecao){if(tipo!=='nota'&&!escolha?.retangulos.length)return
  await marcas.salvar({id:crypto.randomUUID(),org_id:org,usuario_id:usuario,documento_chave:pdf.chave,pagina,tipo,cor,texto:(escolha?.texto??'').slice(0,5000),nota:nota.slice(0,5000),retangulos:escolha?.retangulos??[]});setSelecao(null);setNota('');setEditorNota(false);window.getSelection()?.removeAllRanges()
 }
 async function exportar(){setExportando(true);try{const{PDFDocument,rgb}=await import('pdf-lib');const doc=await PDFDocument.load(bytes.slice());for(const a of marcas.anotacoes){const pg=doc.getPage(a.pagina-1);if(!pg)continue;const hex=a.cor.slice(1),c=rgb(parseInt(hex.slice(0,2),16)/255,parseInt(hex.slice(2,4),16)/255,parseInt(hex.slice(4,6),16)/255);for(const r of a.retangulos)pg.drawRectangle({x:r[0],y:r[1],width:r[2]-r[0],height:r[3]-r[1],color:c,opacity:.32})}const data=await doc.save();baixarBlob(new Blob([data.slice()],{type:'application/pdf'}),`${normalizarNome(nome)}-grifado.pdf`)}catch{toast.error('Não foi possível exportar este PDF com grifos. Suas anotações continuam salvas na conta.')}finally{setExportando(false)}}
 const abrirNota=()=>{setEditorNota(true);setPainel(true)}
 const conteudo=<div className={cn('lf-pdf flex min-h-0 min-w-0 flex-col bg-muted/30 text-foreground',expandido||telaCheia?'h-full':'h-[78dvh] min-h-[420px] max-h-[950px]')} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();buscaRef.current?.focus()}}}>
  <div className="shrink-0 space-y-2 border-b bg-card p-2">
   <div className="flex flex-wrap items-center gap-1.5"><Button tamanho="icone" variante="contorno" aria-label="Página anterior" disabled={pagina===1} onClick={()=>setPagina(p=>p-1)}><ChevronLeft className="h-4 w-4"/></Button><Input aria-label="Página do PDF" type="number" min={1} max={pdf.doc.numPages} className="w-16" value={pagina} onChange={e=>setPagina(paginaValida(Number(e.target.value),pdf.doc.numPages))}/><span className="mr-1 text-xs">de {pdf.doc.numPages}</span><Button tamanho="icone" variante="contorno" aria-label="Próxima página" disabled={pagina===pdf.doc.numPages} onClick={()=>setPagina(p=>p+1)}><ChevronRight className="h-4 w-4"/></Button>
    <Button tamanho="icone" variante="contorno" aria-label="Diminuir zoom" onClick={()=>{setAjustar(false);setEscala(v=>Math.max(.25,v-.25))}}><ZoomOut className="h-4 w-4"/></Button><Select aria-label="Zoom do PDF" className="w-28" value={ajustar?'largura':String(escala)} onChange={e=>{setAjustar(e.target.value==='largura');if(e.target.value!=='largura')setEscala(Number(e.target.value))}}><option value="largura">Largura</option>{Array.from({length:16},(_,i)=>(i+1)/4).map(v=><option key={v} value={v}>{v*100}%</option>)}</Select><Button tamanho="icone" variante="contorno" aria-label="Aumentar zoom" onClick={()=>{setAjustar(false);setEscala(v=>Math.min(4,v+.25))}}><ZoomIn className="h-4 w-4"/></Button><Button tamanho="icone" variante="contorno" aria-label="Girar página" onClick={()=>setRotacao(v=>(v+90)%360)}><RotateCw className="h-4 w-4"/></Button>
    {!expandido&&<Button tamanho="icone" variante="contorno" aria-label="Tela cheia do PDF" onClick={()=>setTelaCheia(true)}><Maximize2 className="h-4 w-4"/></Button>}
    <Button tamanho="icone" variante="contorno" aria-label="Baixar PDF original" onClick={()=>baixarBlob(new Blob([bytes.slice()],{type:'application/pdf'}),`${normalizarNome(nome)}.pdf`)}><Download className="h-4 w-4"/></Button><Button tamanho="sm" variante="contorno" carregando={exportando} onClick={()=>void exportar()}>Baixar com grifos</Button>
   </div>
   <form className="flex flex-wrap items-center gap-1.5" onSubmit={e=>{e.preventDefault();void pesquisar()}}><Input ref={buscaRef} aria-label="Pesquisar no PDF" placeholder="Pesquisar palavras no documento" className="min-w-0 flex-1 basis-40" value={busca} maxLength={200} onChange={e=>{geracaoBusca.current++;setBusca(e.target.value);setResultados([]);setBuscaConcluida(false);setProcurando(0)}}/><Button tamanho="icone" variante="contorno" aria-label="Pesquisar palavras no PDF" type="submit"><Search className="h-4 w-4"/></Button><Button tamanho="icone" variante="contorno" aria-label="Ocorrência anterior" disabled={!resultados.length} onClick={()=>irResultado(-1)}><ChevronLeft className="h-4 w-4"/></Button><Button tamanho="icone" variante="contorno" aria-label="Próxima ocorrência" disabled={!resultados.length} onClick={()=>irResultado(1)}><ChevronRight className="h-4 w-4"/></Button><span role="status" className="text-xs">{procurando?`Buscando: página ${procurando}/${pdf.doc.numPages}`:resultados.length?`${resultado+1} de ${resultados.length}${limitado?' ou mais':''}`:erroBusca||(buscaConcluida?'Nenhuma ocorrência':'Busca no documento inteiro')}</span></form>
   <div className="flex flex-wrap items-center gap-2"><Select aria-label="Cor do grifo" value={cor} onChange={e=>setCor(e.target.value)} className="w-28"><option value="#facc15">Amarelo</option><option value="#4ade80">Verde</option><option value="#fb7185">Rosa</option><option value="#38bdf8">Azul</option></Select><Button tamanho="sm" variante="contorno" disabled={!selecao?.retangulos.length} onPointerDown={e=>e.preventDefault()} onClick={()=>void salvar('grifo')}><Highlighter className="h-4 w-4"/>Grifar seleção</Button><Button tamanho="sm" variante={modoArea?'primario':'contorno'} aria-pressed={modoArea} onClick={()=>setModoArea(v=>!v)}>Marcar área</Button><Button tamanho="sm" variante="contorno" onClick={abrirNota}><MessageSquare className="h-4 w-4"/>Adicionar nota</Button><Button tamanho="sm" variante="contorno" aria-expanded={painel} onClick={()=>setPainel(v=>!v)}>Anotações ({marcas.anotacoes.length})</Button></div>
   <p role="status" className={cn('text-xs',marcas.erro||marcas.pendentes.length?'text-amber-700 dark:text-amber-300':'text-muted-foreground')}>{marcas.salvando?'Salvando anotações…':marcas.carregando?'Carregando suas anotações…':marcas.pendentes.length?(marcas.localOk?'Rascunho neste aparelho; sincronização pendente.':'Ainda não salvo. Mantenha o leitor aberto e tente novamente.'):marcas.erro||'Grifos e notas salvos na sua conta; o original é preservado.'} {marcas.pendentes.length>0&&<button className="underline" onClick={()=>void marcas.sincronizar()}>Tentar salvar novamente</button>}{posicaoErro&&' Posição de leitura ainda não sincronizada.'}</p>
  </div>
  <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
   <PaginaPdf doc={pdf.doc} pagina={pagina} escala={escala} ajustar={ajustar} rotacao={rotacao} marcas={marcas.anotacoes.filter(a=>a.pagina===pagina)} ocorrencia={resultados[resultado]?.pagina===pagina?resultados[resultado]:null} modoArea={modoArea} aoSelecionar={setSelecao} aoMarcarArea={s=>void salvar('area',s)}/>
   {painel&&<aside className="max-h-[40%] min-w-0 shrink-0 space-y-3 overflow-y-auto border-t bg-card p-3 md:max-h-none md:w-72 md:border-l md:border-t-0" aria-label="Anotações do PDF">{editorNota&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();if(nota.trim())void salvar('nota')}}><Textarea aria-label="Texto da nota" value={nota} maxLength={5000} rows={3} onChange={e=>setNota(e.target.value)} autoFocus/><Button tamanho="sm" disabled={!nota.trim()}>Salvar nota</Button></form>}{!marcas.anotacoes.length&&<p className="text-sm text-muted-foreground">Selecione texto para grifar ou marque uma área da página. Você também pode salvar uma nota.</p>}{marcas.anotacoes.map(a=><div key={a.id} className="space-y-1 rounded-lg border p-2 text-sm" style={{borderLeft:`4px solid ${a.cor}`}}><button className="text-xs font-semibold text-primary underline" onClick={()=>setPagina(a.pagina)}>Página {a.pagina}</button><p className="whitespace-pre-wrap break-words">{a.texto||a.nota||'Área marcada'}</p>{a.texto&&a.nota&&<p className="whitespace-pre-wrap break-words">{a.nota}</p>}<Button tamanho="sm" variante="fantasma" aria-label={`Excluir anotação da página ${a.pagina}`} disabled={marcas.salvando} onClick={()=>void marcas.excluir(a.id)}><Trash2 className="h-3.5 w-3.5"/>Excluir</Button></div>)}</aside>}
  </div>
 </div>
 return <>{!telaCheia&&conteudo}<Dialog.Root open={telaCheia} onOpenChange={setTelaCheia}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/70"/><Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex min-h-0 flex-col bg-card pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"><header className="flex shrink-0 items-center gap-3 border-b px-3 py-2"><Dialog.Title className="min-w-0 flex-1 truncate text-sm font-semibold">{nome}</Dialog.Title><Dialog.Close className="rounded-lg p-2" aria-label="Fechar tela cheia do PDF"><X className="h-5 w-5"/></Dialog.Close></header><div className="min-h-0 flex-1">{telaCheia&&conteudo}</div></Dialog.Content></Dialog.Portal></Dialog.Root></>
}

function PaginaPdf({doc,pagina,escala,ajustar,rotacao,marcas,ocorrencia,modoArea,aoSelecionar,aoMarcarArea}:{doc:PDFDocumentProxy;pagina:number;escala:number;ajustar:boolean;rotacao:number;marcas:AnotacaoPdf[];ocorrencia:OcorrenciaPdf|null;modoArea:boolean;aoSelecionar:(s:Selecao|null)=>void;aoMarcarArea:(s:Selecao)=>void}){
 const area=useRef<HTMLDivElement>(null),folha=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),texto=useRef<HTMLDivElement>(null)
 const[largura,setLargura]=useState(700),[view,setView]=useState<PageViewport|null>(null),[carregando,setCarregando]=useState(true),[erro,setErro]=useState(''),[semTexto,setSemTexto]=useState(false),[textoPronto,setTextoPronto]=useState<{divs:HTMLElement[];itens:string[]}|null>(null),[destaques,setDestaques]=useState<{left:number;top:number;width:number;height:number}[]>([]),[arrasto,setArrasto]=useState<{left:number;top:number;width:number;height:number}|null>(null)
 const inicioArea=useRef<{x:number;y:number}|null>(null)
 useEffect(()=>{const el=area.current;if(!el)return;const medir=()=>setLargura(Math.max(180,el.clientWidth-24));medir();const ro=new ResizeObserver(medir);ro.observe(el);return()=>ro.disconnect()},[])
 useEffect(()=>{let cancelado=false,tarefa:RenderTask|undefined,camada:CamadaTexto|undefined;setCarregando(true);setErro('');setTextoPronto(null);setDestaques([]);setArrasto(null);inicioArea.current=null;aoSelecionar(null)
  void(async()=>{try{const pg:PDFPageProxy=await doc.getPage(pagina);if(cancelado||!canvas.current||!texto.current)return
   const base=pg.getViewport({scale:1,rotation:(pg.rotate+rotacao)%360}),v=pg.getViewport({scale:ajustar?largura/base.width:escala*96/72,rotation:(pg.rotate+rotacao)%360});setView(v)
   const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(12000000/(v.width*v.height)),8192/Math.max(v.width,v.height))
   canvas.current.width=Math.max(1,Math.ceil(v.width*ratio));canvas.current.height=Math.max(1,Math.ceil(v.height*ratio));canvas.current.style.width=`${v.width}px`;canvas.current.style.height=`${v.height}px`
   tarefa=pg.render({canvas:canvas.current,viewport:v,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0]})
   void tarefa.promise.catch(()=>{})
   const tc=await pg.getTextContent();if(cancelado)return;texto.current.replaceChildren();texto.current.style.setProperty('--scale-factor',String(v.scale));texto.current.style.setProperty('--user-unit',String(pg.userUnit));texto.current.style.setProperty('--total-scale-factor',String(v.scale*pg.userUnit))
   const{TextLayer}=await import('pdfjs-dist/legacy/build/pdf.mjs');if(cancelado)return;camada=new TextLayer({textContentSource:tc,container:texto.current,viewport:v});await Promise.all([tarefa.promise,camada.render()]);if(cancelado)return
   setTextoPronto({divs:camada.textDivs,itens:camada.textContentItemsStr});setSemTexto(!camada.textContentItemsStr.some(t=>t.trim()));setCarregando(false)
  }catch{if(!cancelado){setErro('Não foi possível renderizar esta página. Tente outro zoom ou baixe o original.');setCarregando(false)}}})()
  return()=>{cancelado=true;tarefa?.cancel();camada?.cancel()}
 },[doc,pagina,escala,ajustar,rotacao,largura,aoSelecionar])
 useEffect(()=>{const selecionar=()=>{const sel=window.getSelection(),el=folha.current;if(!sel||!sel.rangeCount||!el||!view)return;const r=sel.getRangeAt(0);if(!el.contains(r.commonAncestorContainer)||sel.isCollapsed||modoArea)return
   const b=el.getBoundingClientRect(),rs:Array<RetanguloPdf>=[]
   for(const rect of r.getClientRects()){const x=Math.max(b.left,rect.left),y=Math.max(b.top,rect.top),x2=Math.min(b.right,rect.right),y2=Math.min(b.bottom,rect.bottom);if(x2-x>1&&y2-y>1)rs.push(retanguloPdf(view,(x-b.left)*view.width/b.width,(y-b.top)*view.height/b.height,(x2-b.left)*view.width/b.width,(y2-b.top)*view.height/b.height));if(rs.length>=100)break}
   if(rs.length)aoSelecionar({texto:sel.toString().slice(0,5000),retangulos:rs})
  };document.addEventListener('selectionchange',selecionar);return()=>document.removeEventListener('selectionchange',selecionar)
 },[view,aoSelecionar,modoArea])
 useEffect(()=>{if(!ocorrencia||!textoPronto||!folha.current||!view){setDestaques([]);return}const b=folha.current.getBoundingClientRect(),rs:{left:number;top:number;width:number;height:number}[]=[];let inicio=0
  for(let i=0;i<textoPronto.itens.length;i++){const str=textoPronto.itens[i],div=textoPronto.divs[i],fim=inicio+str.length
   if(div?.firstChild&&ocorrencia.inicio<fim&&ocorrencia.fim>inicio){const r=document.createRange();r.setStart(div.firstChild,Math.max(0,ocorrencia.inicio-inicio));r.setEnd(div.firstChild,Math.min(str.length,ocorrencia.fim-inicio));for(const c of r.getClientRects())rs.push({left:(c.left-b.left)*view.width/b.width,top:(c.top-b.top)*view.height/b.height,width:c.width*view.width/b.width,height:c.height*view.height/b.height})}
   inicio=fim+1
  }setDestaques(rs);if(rs[0]&&area.current)area.current.scrollTo({top:Math.max(0,folha.current.offsetTop+rs[0].top-60),left:Math.max(0,rs[0].left-area.current.clientWidth/3),behavior:'smooth'})
 },[ocorrencia,textoPronto,view])
 const ponto=(e:React.PointerEvent)=>{const b=folha.current!.getBoundingClientRect();return {x:Math.max(0,Math.min(view!.width,(e.clientX-b.left)*view!.width/b.width)),y:Math.max(0,Math.min(view!.height,(e.clientY-b.top)*view!.height/b.height))}}
 return <div ref={area} className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-slate-200 p-0 dark:bg-slate-900" aria-label="Páginas do documento PDF">
  {carregando&&<p role="status" className="sticky left-0 top-0 z-10 bg-card/95 p-2 text-xs">Carregando página {pagina}…</p>}{erro&&<p role="alert" className="p-3 text-sm text-destructive">{erro}</p>}
  <div ref={folha} className="relative mx-auto my-3 bg-white shadow" style={{width:view?.width??0,height:view?.height??0}} data-pdf-pagina={pagina}>
   <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 block"/>
   <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">{view&&marcas.flatMap(a=>a.retangulos.map((r,i)=><div key={`${a.id}:${i}`} data-pdf-grifo={a.id} className="absolute" style={{...retanguloTela(view,r),backgroundColor:a.cor,opacity:.32}}/>))}</div>
   <div ref={texto} className="textLayer absolute inset-0 z-[2]" role="document" aria-label={`Texto da página ${pagina}`}/>
   <div className="pointer-events-none absolute inset-0 z-[3]" aria-hidden="true">{destaques.map((r,i)=><div key={i} className="absolute border border-orange-600 bg-orange-400/40" style={r}/>)}{arrasto&&<div className="absolute border-2 border-primary bg-primary/20" style={arrasto}/>}</div>
   {modoArea&&view&&<div className="absolute inset-0 z-[4] touch-none cursor-crosshair" role="region" aria-label="Arraste para marcar uma área" onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);inicioArea.current=ponto(e)}} onPointerMove={e=>{const a=inicioArea.current;if(!a)return;const p=ponto(e);setArrasto({left:Math.min(a.x,p.x),top:Math.min(a.y,p.y),width:Math.abs(a.x-p.x),height:Math.abs(a.y-p.y)})}} onPointerUp={e=>{const a=inicioArea.current;inicioArea.current=null;setArrasto(null);if(!a)return;const p=ponto(e);if(Math.abs(a.x-p.x)>3&&Math.abs(a.y-p.y)>3)aoMarcarArea({texto:'',retangulos:[retanguloPdf(view,a.x,a.y,p.x,p.y)]})}} onPointerCancel={()=>{inicioArea.current=null;setArrasto(null)}}/>}
  </div>
  {!carregando&&semTexto&&<p className="sticky bottom-0 bg-card/95 p-2 text-xs text-muted-foreground">Esta página é uma imagem digitalizada. Use “Marcar área” e notas; não há texto selecionável nesta página.</p>}
 </div>
}
