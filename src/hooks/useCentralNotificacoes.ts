import {useEffect} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {useAuth} from '@/providers/AuthProvider'
import {useOrg} from '@/providers/OrgProvider'
import {CHAVE_NOTIFICACOES,consultarNotificacoes} from '@/lib/centralNotificacoes'
export function useCentralNotificacoes(pagina=1,soNaoLidas=false){
 const {user}=useAuth(),{org}=useOrg(),qc=useQueryClient()
 const q=useQuery({queryKey:[...CHAVE_NOTIFICACOES,'central',user?.id,org?.id,soNaoLidas,pagina],enabled:!!user&&!!org,
  staleTime:0,refetchInterval:120000,refetchOnWindowFocus:'always',refetchOnReconnect:'always',
  queryFn:()=>consultarNotificacoes(org!.id,pagina,soNaoLidas)})
 useEffect(()=>{
  const atualizar=()=>{void qc.invalidateQueries({queryKey:CHAVE_NOTIFICACOES})}
  const aoPush=(e:MessageEvent)=>{if(e.data?.tipo==='push-ping')atualizar()}
  const aoVoltar=()=>{if(document.visibilityState==='visible')atualizar()}
  navigator.serviceWorker?.addEventListener('message',aoPush);document.addEventListener('visibilitychange',aoVoltar);window.addEventListener('lf-app-avisos',atualizar)
  return()=>{navigator.serviceWorker?.removeEventListener('message',aoPush);document.removeEventListener('visibilitychange',aoVoltar);window.removeEventListener('lf-app-avisos',atualizar)}
 },[qc])
 return q
}
