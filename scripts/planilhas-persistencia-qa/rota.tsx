import React from 'react'
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {BrowserRouter} from 'react-router-dom'
import {AuthProvider,useAuth} from '@/providers/AuthProvider'
import {OrgProvider,useOrg} from '@/providers/OrgProvider'
import {supabase} from '@/lib/supabase'
import Planilhas from '@/pages/app/Planilhas'
const q=new QueryClient({defaultOptions:{queries:{retry:false}}})
function Teste(){
 const {user,sair}=useAuth()
 const {empresas,empresa,trocarEmpresa}=useOrg()
 return <>
   {!user?['owner','member'].map(x=><button key={x} onClick={()=>void supabase.auth.signInWithPassword({email:x+'@teste.invalid',password:'somente-fixture'})}>Entrar {x}</button>):
   <>
    <button onClick={()=>void sair()}>Sair da fixture</button>
    <label>Empresa de teste<select value={empresa?.id??''} onChange={e=>trocarEmpresa(e.target.value||null)}>
      <option value="">Todas</option>{empresas.map(x=><option key={x.id} value={x.id}>{x.razao_social}</option>)}
    </select></label>
    <Planilhas/>
   </>}
 </>
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={q}><BrowserRouter><AuthProvider><OrgProvider><Teste/></OrgProvider></AuthProvider></BrowserRouter></QueryClientProvider>)
