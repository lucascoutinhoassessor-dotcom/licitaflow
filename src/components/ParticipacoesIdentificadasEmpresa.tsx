import { useQuery } from '@tanstack/react-query'
import { Button, Card, Carregando } from '@/components/ui'
import { consultarParticipacoesEmpresa, type ParticipacoesEmpresa } from '@/lib/participacoesEmpresa'

const numero = (n: number) => n.toLocaleString('pt-BR')

export function ResumoParticipacoesEmpresa({ dados }: { dados: ParticipacoesEmpresa }) {
  return <>
    {dados.competitivas > 0
      ? <p className="mt-1 text-xl font-bold tabular-nums">Pelo menos {numero(dados.competitivas)}</p>
      : <p className="mt-1 font-semibold">Sem mínimo comprovado nesta consulta</p>}
    <p className="mt-2 text-sm text-muted-foreground">Compras com disputa identificadas por homologação no CNPJ exato, uma vez por compra. Não é o total de propostas enviadas e não comprova contrato assinado nem indica derrotas.</p>
    {dados.diretasSemDisputa > 0 && <p className="mt-2 text-sm">Contratações diretas sem disputa identificadas à parte: <strong>{numero(dados.diretasSemDisputa)}</strong></p>}
    <p className="mt-2 text-xs text-muted-foreground">
      {dados.homologacoesIdentificadas > 0
        ? <>{numero(dados.consultadas)} de {numero(dados.homologacoesIdentificadas)} compras homologadas identificadas tiveram a modalidade consultada.
          {dados.naoClassificadas > 0 ? ` Em ${numero(dados.naoClassificadas)}, não foi possível confirmar se houve disputa.` : ''}
          {dados.outrasModalidades > 0 ? ` Outras modalidades fora do indicador: ${numero(dados.outrasModalidades)}.` : ''}</>
        : 'Não houve homologação elegível identificada nas fontes consultadas para este período.'}
      {dados.resultadosParciais ? ' A fonte retornou cobertura parcial de homologações.' : ''}
    </p>
  </>
}

export function ParticipacoesIdentificadasEmpresa({ org, cnpj, de, ate }: { org: string; cnpj: string; de: string; ate: string }) {
  const q = useQuery({ queryKey: ['participacoes-identificadas-empresa', org, cnpj, de, ate], retry: false, staleTime: 5 * 60_000,
    queryFn: ({ signal }) => consultarParticipacoesEmpresa(org, cnpj, de, ate, signal) })
  return <Card className="mb-5 p-4 sm:p-5">
    <h2 className="font-semibold">Participações identificadas</h2>
    {q.isPending ? <Carregando texto="Conferindo compras com disputa…" />
      : q.isError ? <div className="mt-2 space-y-2"><p className="text-sm">Não foi possível conferir as participações neste período.</p>
        <Button type="button" tamanho="sm" variante="contorno" onClick={() => void q.refetch()}>Tentar novamente</Button></div>
        : <ResumoParticipacoesEmpresa dados={q.data} />}
  </Card>
}
