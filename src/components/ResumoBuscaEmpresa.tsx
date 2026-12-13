import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui'
import { resumirHomologacoesBusca, type ResumoBuscaHomologacoes } from '@/lib/analiseEmpresa'
import { formatarData, formatarMoeda } from '@/lib/format'
import { periodoRecenteEmpresa } from '@/lib/periodoEmpresa'

export function ResumoHomologacoesBuscaDados({ dados }: { dados: ResumoBuscaHomologacoes }) {
  const d = dados
  const num = (n: number) => n.toLocaleString('pt-BR')
  return <div className="space-y-2">
    {d.incompleto && <p className="text-xs font-semibold text-amber-600 dark:text-amber-300">Consulta parcial; os números são apenas os registros confirmados.</p>}
    {d.itens === 0 ? <p className="text-sm">{d.escopoModalidades?.liberadas.length===0 ? 'Nenhuma modalidade está liberada para esta organização.' : 'Nenhuma homologação confirmada no recorte consultado.'}</p> :
      <dl className="grid grid-cols-1 gap-2 text-sm min-[340px]:grid-cols-2 lg:grid-cols-3">
        {([['Compras com homologação',num(d.compras)],['Itens homologados',num(d.itens)],
          ['Valor homologado identificado',d.valor===null?'Não confirmado':formatarMoeda(d.valor)]] as const).map(([r,v])=>
          <div key={r}><dt className="text-xs text-muted-foreground">{r}</dt><dd className="break-words font-semibold tabular-nums">{v}</dd></div>)}
      </dl>}
    {d.itensComValor < d.itens && <p className="text-xs text-muted-foreground">{num(d.itensComValor)} de {num(d.itens)} itens com valor confirmado; sem estimativa para os demais.</p>}
  </div>
}

export default function ResumoBuscaEmpresa({ org, cnpj, uf, escopo, automatico = false }: { org: string; cnpj: string; uf: string; escopo?: string; automatico?: boolean }) {
  const [aberto,setAberto] = useState(automatico)
  const {de,ate}=periodoRecenteEmpresa()
  const q=useQuery({ queryKey:['busca-empresa-homologacoes-ano',org,escopo,cnpj,de,ate,uf],enabled:aberto,
    staleTime:5*60_000,retry:false,queryFn:({signal})=>resumirHomologacoesBusca(org,cnpj,de,ate,uf,signal) })
  if (!aberto) return <Button type="button" tamanho="sm" variante="contorno" onClick={()=>setAberto(true)}>Ver 1 ano de homologações</Button>
  return <section className="min-w-0 space-y-2 rounded-xl border p-3" aria-label="Homologações dos últimos 12 meses">
    <h3 className="text-sm font-semibold">Homologações dos últimos 12 meses</h3>
    <p className="text-xs text-muted-foreground">{formatarData(de)} a {formatarData(ate)} · {uf ? `Órgãos de ${uf}` : 'Brasil inteiro'}. Homologação não comprova contrato assinado.</p>
    {q.isPending ? <p className="text-sm">Consultando resultados oficiais…</p> : q.isError
      ? <div className="space-y-2 text-sm"><p>{q.error.message}</p><Button type="button" tamanho="sm" variante="contorno" onClick={()=>void q.refetch()}>Tentar novamente</Button></div>
      : escopo!==undefined && q.data.escopoModalidades?.liberadas.join(',')!==escopo
        ? <p className="text-sm">Não foi possível confirmar as modalidades liberadas para esta organização.</p>
        : <ResumoHomologacoesBuscaDados dados={q.data}/>} 
  </section>
}
