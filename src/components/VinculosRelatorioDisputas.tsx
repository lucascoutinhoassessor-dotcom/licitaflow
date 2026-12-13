import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { contratosDaVitoria, processosDaVitoria, variantesControleRelatorio } from '@/lib/vinculosRelatorioDisputas'

export default function VinculosRelatorioDisputas({ user, org, empresa, controle }: {
  user: string; org: string; empresa: string; controle: string
}) {
  const [abriu, setAbriu] = useState(false)
  const variantes = variantesControleRelatorio(controle)
  const q = useQuery({
    queryKey:['vinculos-relatorio-disputas',user,org,empresa,controle],
    enabled: abriu && variantes.length > 0, retry:false, staleTime:0, refetchOnWindowFocus:false,
    queryFn: async ({signal}) => {
      const {data:processos,error:erroProcessos} = await supabase.from('processos').select('id,org_id,empresa_id,pncp_controle')
        .eq('org_id',org).eq('empresa_id',empresa).in('pncp_controle',variantes)
        .limit(variantes.length + 1).abortSignal(signal)
      if (erroProcessos) throw erroProcessos
      const escopo = {org,empresa,controle}
      const ids = processosDaVitoria(escopo,processos ?? [])
      if (ids.length !== 1) return {ambiguo:ids.length > 1, contratos:[], limitado:false}
      const {data:contratos,error:erroContratos} = await supabase.from('contratos').select('id,org_id,empresa_id,processo_id,numero')
        .eq('org_id',org).eq('empresa_id',empresa).eq('processo_id',ids[0]).order('id').limit(51).abortSignal(signal)
      if (erroContratos) throw erroContratos
      const achados = contratosDaVitoria(escopo,processos ?? [],contratos ?? [])
      return {ambiguo:false, contratos:achados.slice(0,50), limitado:(contratos?.length ?? 0) > 50}
    },
  })
  if (!variantes.length) return null
  return <div className="space-y-2 text-sm">
    {!abriu ? <Button type="button" tamanho="sm" variante="contorno" onClick={() => setAbriu(true)}>Consultar contratos vinculados</Button> :
      q.isFetching ? <p role="status" className="text-muted-foreground">Conferindo contratos cadastrados…</p> :
      q.isError ? <p>Não foi possível consultar os vínculos. <button type="button" className="underline" onClick={() => void q.refetch()}>Tentar novamente</button></p> :
      q.data?.ambiguo ? <p>Há mais de um processo com esse identificador. Confira os cadastros antes de vincular um contrato.</p> :
      q.data?.contratos.length ? <ul className="space-y-1">
        {q.data.contratos.map(c => <li key={c.id}><Link className="text-primary underline" to={`/app/contratos/${c.id}`}>{c.numero ? `Ver contrato ${c.numero}` : 'Ver contrato sem número cadastrado'}</Link></li>)}
        {q.data.limitado && <li>Mostrando até 50 contratos. Veja a lista completa no módulo Contratos.</li>}
      </ul> : <p>Nenhum contrato cadastrado com vínculo confirmado para esta compra.</p>}
  </div>
}
