import {useId,useState} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {Paperclip} from 'lucide-react'
import {toast} from 'sonner'
import {useOrg} from '@/providers/OrgProvider'
import {useLista,useSalvar} from '@/hooks/useDados'
import {supabase,mensagemErro} from '@/lib/supabase'
import {abrirArquivo} from './DocumentoForm'
import {Button,Card} from './ui'
import type {Documento} from '@/types/db'

type AnexosProps={chave:string;processoId:string;empresaId?:string|null}

/** Os anexos pertencem às oportunidades acompanhadas no funil de Processos. */
export default function AnexosOportunidade(props:AnexosProps){
 if(!props.processoId)return null
 return <AnexosDoProcesso {...props}/>
}

function AnexosDoProcesso({chave,processoId,empresaId}:AnexosProps){
 const{org,podeEditar}=useOrg(),id=useId(),qc=useQueryClient(),{excluir}=useSalvar('documentos')
 const[enviando,setEnviando]=useState(false),[progresso,setProgresso]=useState('')
 const q=useLista<Documento>('documentos',{porEmpresa:false,chave:['oportunidade',chave,processoId,empresaId],filtro:x=>{const f=processoId?x.or(`processo_id.eq.${processoId},oportunidade_chave.eq.${JSON.stringify(chave)}`):x.eq('oportunidade_chave',chave);return empresaId?f.or(`empresa_id.eq.${empresaId},empresa_id.is.null`):f},ordem:['created_at',false]})
 async function enviar(arquivos:File[]){if(!org||!podeEditar||!arquivos.length)return;setEnviando(true);let feitos=0;const falhas:string[]=[]
  try{for(let i=0;i<arquivos.length;i++){const a=arquivos[i];setProgresso(`Enviando ${i+1} de ${arquivos.length}: ${a.name}`);if(a.size>50*1024*1024){falhas.push(`${a.name}: acima de 50 MB`);continue}
   const ext=a.name.match(/\.([a-z0-9]{1,10})$/i)?.[1].toLowerCase()??'bin',path=`${org.id}/documentos/${crypto.randomUUID()}.${ext}`
   const{error:upload}=await supabase.storage.from('arquivos').upload(path,a,{contentType:a.type||undefined});if(upload){falhas.push(`${a.name}: ${mensagemErro(upload)}`);continue}
   const{error}=await supabase.from('documentos').insert({org_id:org.id,empresa_id:empresaId||null,processo_id:processoId,oportunidade_chave:chave,categoria:'outro',nome:a.name,storage_path:path,tamanho_bytes:a.size,mime_type:a.type||null})
   if(error){await supabase.storage.from('arquivos').remove([path]);falhas.push(`${a.name}: ${mensagemErro(error)}`)}else feitos++
  }}catch(e){falhas.push(mensagemErro(e))}finally{setEnviando(false);setProgresso('');void qc.invalidateQueries({queryKey:['documentos']})}
  if(feitos)toast.success(`${feitos} arquivo(s) anexado(s).`);if(falhas.length)toast.error(falhas.join('\n'),{duration:12000})
 }
 async function remover(d:Documento){try{await excluir.mutateAsync(d.id);if(d.storage_path){const{error}=await supabase.storage.from('arquivos').remove([d.storage_path]);if(error)toast.error('O vínculo foi removido, mas não foi possível remover o arquivo armazenado.')}}catch{/* mutation reports error */}}
 return <Card className="mb-5 space-y-3 p-4"><h2 className="flex items-center gap-2 font-semibold"><Paperclip className="h-4 w-4"/>Meus anexos desta oportunidade</h2><p className="text-sm text-muted-foreground">Envie documentos individuais ou um ZIP. Até 50 MB por arquivo, com acesso privado à sua organização.</p>{podeEditar&&<><label htmlFor={id} className="block text-sm font-medium">Anexar arquivos</label><input id={id} type="file" multiple disabled={enviando} className="block w-full min-w-0 text-sm file:mr-2 file:rounded-md file:border file:bg-muted file:px-3 file:py-2" onChange={e=>{void enviar(Array.from(e.target.files??[]));e.target.value=''}}/></>}{progresso&&<p role="status" className="break-words text-sm">{progresso}</p>}{q.isLoading?<p>Carregando anexos…</p>:q.isError?<p role="alert">Não foi possível carregar os anexos. <button className="underline" onClick={()=>q.refetch()}>Tentar novamente</button></p>:!q.data?.length?<p className="text-sm text-muted-foreground">Nenhum arquivo anexado ainda.</p>:<ul className="divide-y">{q.data.map(d=><li key={d.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 break-words text-sm">{d.nome}</span>{d.storage_path&&<Button tamanho="sm" variante="contorno" onClick={()=>abrirArquivo(d.storage_path!,d.nome)}>Abrir</Button>}{podeEditar&&<Button tamanho="sm" variante="fantasma" disabled={excluir.isPending||enviando} onClick={()=>{if(window.confirm(`Excluir o anexo “${d.nome}”?`))void remover(d)}}>Excluir</Button>}</li>)}</ul>}</Card>
}
