import { ATUALIZACAO_SITE } from '@/lib/configuracoesSite'
import { useQuery } from '@tanstack/react-query'
import { supabase, supabasePublico } from '@/lib/supabase'
import { consultarComLimite } from '@/lib/conexao'
export interface PlanoCatalogo {id:string;nome:string;mensal_centavos:number;anual_centavos:number;limite_empresas:number|null;limite_usuarios:number|null;limite_processos:number|null;ativo:boolean;limites_ia?:Record<string,number|null>}
export function useCatalogoPlanos(publico=false) {
  return useQuery({...(publico ? ATUALIZACAO_SITE : {}),queryKey:['catalogo-planos',publico],queryFn:async({signal})=>{
    let q=(publico ? supabasePublico : supabase).from('plataforma_planos').select('*').order('mensal_centavos')
    if(publico)q=q.eq('ativo',true)
    const {data,error}=await consultarComLimite(sinal=>q.abortSignal(sinal),signal);if(error)throw error;return data as PlanoCatalogo[]
  },retry:false})
}
