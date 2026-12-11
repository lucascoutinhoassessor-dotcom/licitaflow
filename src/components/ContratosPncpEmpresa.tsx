import { useQuery } from '@tanstack/react-query'
import { ExternalLink, FileSignature } from 'lucide-react'
import { Button, Card, Carregando } from '@/components/ui'
import { contratosPncpEmpresa } from '@/lib/analiseEmpresa'
import { linkContratosPNCP } from '@/lib/fornecedores'
import { formatarData, formatarMoeda } from '@/lib/format'

/**
 * Contratos publicados no PNCP com este CNPJ como fornecedor. Completa as homologações do Compras.gov, que não trazem
 * as compras de muitas prefeituras e estados feitas em outras plataformas de pregão.
 */
export default function ContratosPncpEmpresa({ org, cnpj, de, ate }: { org: string; cnpj: string; de: string; ate: string }) {
  const q = useQuery({ queryKey: ['contratos-pncp-empresa', cnpj, de, ate], staleTime: 300_000, retry: 1, queryFn: ({ signal }) => contratosPncpEmpresa(org, cnpj, de, ate, signal) })
  const c = q.data
  return (
    <Card className="p-5">
      <h2 className="mb-3 flex items-center gap-2 font-semibold"><FileSignature className="h-4 w-4 text-teal-400" />Contratos publicados no PNCP</h2>
      {q.isLoading ? <Carregando texto="Consultando contratos no PNCP…" />
        : q.isError ? <div className="text-sm"><p>{(q.error as Error).message}</p><Button className="mt-3" tamanho="sm" variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button></div>
        : !c?.contratos ? <p className="text-sm text-muted-foreground">Nenhum contrato publicado no PNCP com este CNPJ como fornecedor, assinado no período.</p>
        : <>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">Contratos no período</dt><dd className="text-lg font-bold tabular-nums">{c.contratos.toLocaleString('pt-BR')}{c.incompleto ? '+' : ''}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Valor dos contratos</dt><dd className="text-lg font-bold tabular-nums">{formatarMoeda(c.valor)}</dd></div>
            <div className="col-span-2 sm:col-span-1"><dt className="text-xs text-muted-foreground">Estados</dt><dd className="font-medium">{c.porUf.map((u) => `${u.uf} (${u.contratos})`).join(' · ') || '—'}</dd></div>
          </dl>
          {c.orgaos.length > 0 && <div className="mt-4">
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Principais órgãos</h3>
            <ul className="space-y-1 text-sm">{c.orgaos.slice(0, 5).map((o) => (
              <li key={`${o.nome}-${o.uf}`} className="flex flex-wrap justify-between gap-x-3"><span className="min-w-0 break-words">{o.nome ?? 'Órgão não informado'}{o.uf ? ` · ${o.uf}` : ''}</span><span className="tabular-nums text-muted-foreground">{o.contratos} · {formatarMoeda(o.valor)}</span></li>
            ))}</ul>
          </div>}
          <h3 className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{c.lista.length < c.contratos ? `Os ${c.lista.length} mais recentes` : 'Contratos'}</h3>
          <ul className="divide-y rounded-lg border">{c.lista.map((k) => (
            <li key={k.controle} className="p-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{k.orgao ?? 'Órgão não informado'}{k.uf ? ` · ${k.municipio ? `${k.municipio}/` : ''}${k.uf}` : ''}</span>
                <span className="font-semibold tabular-nums">{k.valor === null ? 'Valor não informado' : formatarMoeda(k.valor)}</span>
              </div>
              {k.objeto && <p className="mt-1 line-clamp-2 text-muted-foreground">{k.objeto}</p>}
              <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                <span>Assinado em {formatarData(k.data)}</span>{k.modalidade && <span>{k.modalidade}</span>}
                {k.url && <a href={k.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">Abrir no PNCP <ExternalLink className="h-3 w-3" /></a>}
              </p>
            </li>
          ))}</ul>
          {c.incompleto && <p className="mt-2 text-xs text-muted-foreground">A empresa tem muitos contratos: a contagem considera os mais recentes. Reduza o período ou veja todos no PNCP.</p>}
          {c.semValor > 0 && <p className="mt-2 text-xs text-muted-foreground">{c.semValor} contrato(s) sem valor informado pelo órgão ficaram fora do total.</p>}
        </>}
      <p className="mt-3 text-xs text-muted-foreground">Contratos que os órgãos publicaram no PNCP com este CNPJ como fornecedor, pela data de assinatura. Incluem prefeituras e estados que usam outras plataformas de pregão. <a className="font-medium text-primary hover:underline" href={linkContratosPNCP(cnpj)} target="_blank" rel="noopener noreferrer">Ver todos no PNCP</a></p>
    </Card>
  )
}
