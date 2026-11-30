import {useEffect,useState} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {X} from 'lucide-react'
import {useQuery} from '@tanstack/react-query'
import {supabase,mensagemErro} from '@/lib/supabase'
import {useOrg} from '@/providers/OrgProvider'
import {useAuth} from '@/providers/AuthProvider'
import {Visor} from './ArquivosEdital'
import {detectarFormato} from '@/lib/arquivosEdital'

export default function ArquivoConta(){
 const{org}=useOrg(),{user}=useAuth(),[arquivo,setArquivo]=useState<{path:string;nome:string}|null>(null)
 useEffect(()=>{const abrir=(e:Event)=>{const ev=e as CustomEvent<{path:string;nome?:string}>;if(!org||!user||!ev.detail.path.startsWith(org.id+'/'))return;ev.preventDefault();setArquivo({path:ev.detail.path,nome:ev.detail.nome||ev.detail.path.split('/').pop()||'Documento'})};window.addEventListener('lf-abrir-arquivo',abrir);return()=>window.removeEventListener('lf-abrir-arquivo',abrir)},[org,user])
 useEffect(()=>setArquivo(null),[org?.id,user?.id])
 const q=useQuery({queryKey:['arquivo-conta',org?.id,user?.id,arquivo?.path],enabled:!!arquivo,gcTime:0,retry:1,queryFn:async()=>{const{data,error}=await supabase.storage.from('arquivos').download(arquivo!.path);if(error)throw error;if(data.size>50*1024*1024)throw Error('Arquivo acima de 50 MB.');return new Uint8Array(await data.arrayBuffer())}})
 return <Dialog.Root open={!!arquivo} onOpenChange={v=>{if(!v)setArquivo(null)}}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/70"/><Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex min-h-0 min-w-0 flex-col overflow-hidden bg-card md:inset-4 md:rounded-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"><header className="flex shrink-0 items-center gap-2 border-b p-3"><Dialog.Title className="min-w-0 flex-1 truncate font-semibold">{arquivo?.nome}</Dialog.Title><Dialog.Close aria-label="Fechar documento" className="p-2"><X/></Dialog.Close></header><div className="min-h-0 min-w-0 flex-1 overflow-y-auto">{q.isLoading?<p className="p-4">Abrindo documento…</p>:q.isError?<p role="alert" className="p-4">{mensagemErro(q.error)} <button className="underline" onClick={()=>q.refetch()}>Tentar novamente</button></p>:q.data&&arquivo?<Visor bytes={q.data} nome={arquivo.nome} formato={detectarFormato(q.data,arquivo.nome)} emModal fonte={`storage:${arquivo.path}`}/>:null}</div></Dialog.Content></Dialog.Portal></Dialog.Root>
}
