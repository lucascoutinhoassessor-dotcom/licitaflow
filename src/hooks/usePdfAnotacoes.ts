import {useCallback,useEffect,useRef,useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {supabase,mensagemErro} from '@/lib/supabase'
import {CORES_PDF,IMAGEM_PDF_OK,validosRetangulos,validosTracos,type AnotacaoPdf} from '@/lib/pdfLeitor'

export function usePdfAnotacoes(org:string,usuario:string,chave:string){
 const qc=useQueryClient(),queryKey=['pdf-anotacoes',org,usuario,chave],local=`lf-pdf-pendentes:${org}:${usuario}:${chave}`
 const[pendentes,setPendentes]=useState<AnotacaoPdf[]>(()=>{try{const l=JSON.parse(localStorage.getItem(local)??'[]');return Array.isArray(l)?l.filter(a=>typeof a.id==='string'&&typeof a.texto==='string'&&typeof a.nota==='string'&&a.texto.length<=5000&&a.nota.length<=5000&&a.pagina>=1&&a.pagina<=50000&&Array.isArray(a.retangulos)&&validosRetangulos(a.retangulos)&&CORES_PDF.includes(a.cor)&&(a.tracos==null||validosTracos(a.tracos))&&(a.imagem==null||(typeof a.imagem==='string'&&a.imagem.length<=400000&&IMAGEM_PDF_OK.test(a.imagem)))).map(a=>({...a,org_id:org,usuario_id:usuario,documento_chave:chave})):[]}catch{return []}})
 const[salvando,setSalvando]=useState(false),[erro,setErro]=useState(''),[localOk,setLocalOk]=useState(true),ocupado=useRef(false),fila=useRef(pendentes)
 fila.current=pendentes
 const q=useQuery({queryKey,enabled:!!org&&!!usuario&&!!chave,refetchInterval:15000,queryFn:async({signal})=>{
  const tudo:AnotacaoPdf[]=[]
  for(let de=0;;de+=500){const{data,error}=await supabase.from('documento_anotacoes').select('*').eq('org_id',org).eq('usuario_id',usuario).eq('documento_chave',chave).order('created_at').order('id').range(de,de+499).abortSignal(signal);if(error)throw error;tudo.push(...(data??[]) as AnotacaoPdf[]);if(!data||data.length<500)break}
  return [...new Map(tudo.map(a=>[a.id,a])).values()]
 }})
 useEffect(()=>{try{if(pendentes.length)localStorage.setItem(local,JSON.stringify(pendentes));else localStorage.removeItem(local);setLocalOk(true)}catch{setLocalOk(false)}},[pendentes,local])
 const sincronizar=useCallback(async()=>{
  if(ocupado.current||!org||!usuario||!chave||!fila.current.length)return
  ocupado.current=true;setSalvando(true);setErro('')
  try{
   for(const a of [...fila.current]){
    const dados={id:a.id,org_id:org,usuario_id:usuario,documento_chave:chave,pagina:a.pagina,tipo:a.tipo,cor:a.cor,texto:a.texto.slice(0,5000),nota:a.nota.slice(0,5000),retangulos:a.retangulos,updated_at:new Date().toISOString(),
     // Colunas novas só vão quando usadas: grifos e notas continuam salvando mesmo antes da atualização do banco.
     ...(a.tracos?.length?{tracos:a.tracos}:{}),...(a.imagem?{imagem:a.imagem}:{})}
    const{data,error}=await supabase.from('documento_anotacoes').upsert(dados).select().single();if(error)throw error
    qc.setQueryData<AnotacaoPdf[]>(['pdf-anotacoes',org,usuario,chave],l=>[...(l??[]).filter(v=>v.id!==a.id),data as AnotacaoPdf])
    setPendentes(l=>l.filter(v=>v.id!==a.id||v.updated_at!==a.updated_at));fila.current=fila.current.filter(v=>v.id!==a.id||v.updated_at!==a.updated_at)
   }
  }catch(e){setErro(mensagemErro(e))}finally{ocupado.current=false;setSalvando(false)}
 },[org,usuario,chave,qc])
 useEffect(()=>{const fn=()=>void sincronizar();window.addEventListener('online',fn);return()=>window.removeEventListener('online',fn)},[sincronizar])
 useEffect(()=>{if(pendentes.length&&!erro&&!salvando)void sincronizar()},[pendentes,erro,salvando,sincronizar])
 async function salvar(a:AnotacaoPdf){a={...a,updated_at:new Date().toISOString()};setErro('');setPendentes(l=>[...l.filter(v=>v.id!==a.id),a]);fila.current=[...fila.current.filter(v=>v.id!==a.id),a];await sincronizar()}
 async function excluir(id:string){if(fila.current.some(a=>a.id===id)){setPendentes(l=>l.filter(a=>a.id!==id));fila.current=fila.current.filter(a=>a.id!==id)}
  const{error}=await supabase.from('documento_anotacoes').delete().eq('id',id).eq('org_id',org).eq('usuario_id',usuario);if(error){setErro(mensagemErro(error));return}qc.setQueryData<AnotacaoPdf[]>(queryKey,l=>(l??[]).filter(a=>a.id!==id))
 }
 const todos=[...new Map([...(q.data??[]),...pendentes].map(a=>[a.id,a])).values()].sort((a,b)=>a.pagina-b.pagina||(a.created_at??'').localeCompare(b.created_at??''))
 return {anotacoes:todos,pendentes,salvando,erro:erro||(q.isError?'Não foi possível carregar suas anotações. Tente novamente.':''),localOk,salvar,excluir,sincronizar,carregando:q.isLoading}
}
