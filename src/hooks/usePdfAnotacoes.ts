import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {supabase,mensagemErro} from '@/lib/supabase'
import {CORES_PDF,IMAGEM_PDF_OK,validosRetangulos,validosTracos,type AnotacaoPdf} from '@/lib/pdfLeitor'
import {comAlteracoes,confirmarAlteracoes,enfileirarAlteracoes,historicoVazio,moverHistorico,passoDeAnotacoes,registrarPasso,type AlteracaoPdf} from '@/lib/pdfHistorico'

const ID_PDF=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function lerAnotacao(a:AnotacaoPdf,org:string,usuario:string,chave:string):AnotacaoPdf|null{
 if(!a||!ID_PDF.test(a.id)||typeof a.texto!=='string'||typeof a.nota!=='string'||a.texto.length>5000||a.nota.length>5000||
  !Number.isInteger(a.pagina)||a.pagina<1||a.pagina>50000||!Array.isArray(a.retangulos)||!validosRetangulos(a.retangulos)||
  !CORES_PDF.some(cor=>cor===a.cor)||!['grifo','area','nota','texto','desenho','imagem'].includes(a.tipo)||
  (a.tracos!=null&&!validosTracos(a.tracos))||
  (a.imagem!=null&&(typeof a.imagem!=='string'||a.imagem.length>400000||!IMAGEM_PDF_OK.test(a.imagem))))return null
 return {...a,org_id:org,usuario_id:usuario,documento_chave:chave}
}

function lerFila(local:string,org:string,usuario:string,chave:string):AlteracaoPdf[]{
 try{
  const atual=localStorage.getItem(local+':v2')
  const itens=JSON.parse(atual??localStorage.getItem(local)??'[]')
  if(!Array.isArray(itens))return []
  return enfileirarAlteracoes([],itens.flatMap((v):AlteracaoPdf[]=>{
   if(!v||typeof v.id!=='string'||!ID_PDF.test(v.id))return []
   if(atual!==null&&v.anotacao===null)return [{id:v.id,anotacao:null}]
   const anotacao=lerAnotacao(atual!==null?v.anotacao:v,org,usuario,chave)
   return anotacao?.id===v.id?[{id:v.id,anotacao}]:[]
  }))
 }catch{return []}
}

export function usePdfAnotacoes(org:string,usuario:string,chave:string){
 const qc=useQueryClient(),queryKey=useMemo(()=>['pdf-anotacoes',org,usuario,chave],[org,usuario,chave]),local=`lf-pdf-pendentes:${org}:${usuario}:${chave}`
 const[pendentes,setPendentes]=useState(()=>lerFila(local,org,usuario,chave))
 const[historico,setHistorico]=useState(historicoVazio),passos=useRef(historico)
 const[salvando,setSalvando]=useState(false),[erro,setErro]=useState(''),[localOk,setLocalOk]=useState(true)
 const ocupado=useRef(false),fila=useRef(pendentes)
 const atualizarFila=useCallback((nova:AlteracaoPdf[])=>{
  fila.current=nova;setPendentes(nova)
  try{
   // Grave a fila antes de começar a rede, inclusive o último desfazer feito antes de fechar.
   if(nova.length)localStorage.setItem(local+':v2',JSON.stringify(nova))
   localStorage.removeItem(local)
   if(!nova.length)localStorage.removeItem(local+':v2')
   setLocalOk(true)
  }catch{setLocalOk(false)}
 },[local])
 const q=useQuery({queryKey,enabled:!!org&&!!usuario&&!!chave,refetchInterval:15000,queryFn:async({signal})=>{
  const tudo:AnotacaoPdf[]=[]
  for(let de=0;;de+=500){const{data,error}=await supabase.from('documento_anotacoes').select('*').eq('org_id',org).eq('usuario_id',usuario).eq('documento_chave',chave).order('created_at').order('id').range(de,de+499).abortSignal(signal);if(error)throw error;tudo.push(...(data??[]) as AnotacaoPdf[]);if(!data||data.length<500)break}
  return [...new Map(tudo.map(a=>[a.id,a])).values()]
 }})
 const sincronizar=useCallback(async()=>{
  if(ocupado.current||!org||!usuario||!chave||!fila.current.length)return
  ocupado.current=true;setSalvando(true);setErro('')
  let alterou=false
  try{
   while(fila.current.length){
    const primeira=fila.current[0]
    let confirmadas:AlteracaoPdf[]
    if(primeira.anotacao){
     const a=primeira.anotacao
     const dados={id:a.id,org_id:org,usuario_id:usuario,documento_chave:chave,pagina:a.pagina,tipo:a.tipo,cor:a.cor,texto:a.texto.slice(0,5000),nota:a.nota.slice(0,5000),retangulos:a.retangulos,updated_at:new Date().toISOString(),
      ...(a.created_at&&Number.isFinite(Date.parse(a.created_at))?{created_at:a.created_at}:{}),
      // Colunas opcionais só vão quando usadas; o leitor não exige migração.
      ...(a.tracos?.length?{tracos:a.tracos}:{}),...(a.imagem?{imagem:a.imagem}:{})}
     const{data,error}=await supabase.from('documento_anotacoes').upsert(dados).select().single();if(error)throw error
     confirmadas=[primeira]
     await qc.cancelQueries({queryKey,exact:true})
     qc.setQueryData<AnotacaoPdf[]>(queryKey,l=>comAlteracoes(l??[],[{id:a.id,anotacao:data as AnotacaoPdf}]))
    }else{
     confirmadas=fila.current.filter(o=>!o.anotacao).slice(0,50)
     const{error}=await supabase.from('documento_anotacoes').delete().eq('org_id',org).eq('usuario_id',usuario).eq('documento_chave',chave).in('id',confirmadas.map(o=>o.id));if(error)throw error
     await qc.cancelQueries({queryKey,exact:true})
     qc.setQueryData<AnotacaoPdf[]>(queryKey,l=>comAlteracoes(l??[],confirmadas))
    }
    alterou=true
    atualizarFila(confirmarAlteracoes(fila.current,confirmadas))
   }
  }catch(e){setErro(mensagemErro(e))}finally{
   ocupado.current=false;setSalvando(false)
   if(alterou)void qc.invalidateQueries({queryKey,exact:true})
  }
 },[org,usuario,chave,qc,queryKey,atualizarFila])
 useEffect(()=>{const fn=()=>void sincronizar();window.addEventListener('online',fn);return()=>window.removeEventListener('online',fn)},[sincronizar])
 useEffect(()=>{if(pendentes.length&&!erro&&!salvando)void sincronizar()},[pendentes,erro,salvando,sincronizar])

 const atuais=()=>comAlteracoes(qc.getQueryData<AnotacaoPdf[]>(queryKey)??[],fila.current)
 function aplicar(alteracoes:AlteracaoPdf[]){
  atualizarFila(enfileirarAlteracoes(fila.current,alteracoes))
  return sincronizar()
 }
 function registrar(alteracoes:AlteracaoPdf[],antes=atuais()){
  if(!alteracoes.length)return
  passos.current=registrarPasso(passos.current,passoDeAnotacoes(alteracoes,antes));setHistorico(passos.current)
  return aplicar(alteracoes)
 }
 function salvar(a:AnotacaoPdf){return registrar([{id:a.id,anotacao:{...a,updated_at:new Date().toISOString()}}])}
 function excluir(id:string){
  const antes=atuais()
  if(antes.some(a=>a.id===id))return registrar([{id,anotacao:null}],antes)
 }
 function restaurarOriginal(){
  if(q.isLoading||q.isError)return
  const antes=atuais()
  return registrar(antes.map(({id})=>({id,anotacao:null})),antes)
 }
 function voltar(direcao:'desfazer'|'refazer'){
  const passo=moverHistorico(passos.current,direcao);if(!passo)return
  passos.current=passo.historico;setHistorico(passos.current)
  return aplicar(passo.alteracoes)
 }
 const todos=comAlteracoes(q.data??[],pendentes).sort((a,b)=>a.pagina-b.pagina||(a.created_at??'').localeCompare(b.created_at??''))
 return {anotacoes:todos,pendentes,salvando,erro:erro||(q.isError?'Não foi possível carregar suas anotações. Tente novamente.':''),localOk,salvar,excluir,sincronizar,carregando:q.isLoading,
  podeDesfazer:historico.anteriores.length>0,podeRefazer:historico.proximos.length>0,podeRestaurar:q.isSuccess&&todos.length>0,
  desfazer:()=>voltar('desfazer'),refazer:()=>voltar('refazer'),restaurarOriginal}
}
