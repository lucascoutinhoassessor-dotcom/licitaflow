import { useQuery } from '@tanstack/react-query'
import { Badge, Button, Card, Carregando } from '@/components/ui'
import { consultarHistoricoParticipacoes, type HistoricoParticipacoes } from '@/lib/participacoesEmpresa'

type Periodo = { de: string; ate: string }
const numero = (n: number) => n.toLocaleString('pt-BR')
const data = (d: string) => d.split('-').reverse().join('/')
const intervalo = ({de,ate}:Periodo) => de===ate?data(de):`${data(de)} a ${data(ate)}`

export function ResumoHistoricoParticipacoes({ dados, onPeriodo }: { dados: HistoricoParticipacoes; onPeriodo: (x: Periodo) => void }) {
  const c = dados.contagens
  if (dados.estado === 'fora_cobertura') return <div className="mt-2 space-y-2">
    <p className="text-sm">Não há cobertura histórica nas datas selecionadas. O acervo disponível vai de {intervalo(dados.alcance)}.</p>
    <Button type="button" tamanho="sm" variante="contorno" onClick={() => onPeriodo(dados.alcance)}>Ver período disponível</Button>
  </div>
  return <>
    <p className="mt-2 text-sm text-muted-foreground">Compras federais identificadas para o CNPJ. Datas de resultado no recorte consultado: {dados.meses.map(intervalo).join(' · ')}.</p>
    {!c ? <p className="mt-2 text-sm font-medium">Nenhuma participação localizada neste recorte. Isso não comprova ausência de participações.</p> :
      <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ['Compras identificadas',c.compras],
          ['Itens com participação identificada',c.itens],
          ['Itens marcados como vencedores',c.itensMarcadosVencedor],
          ['Itens não marcados como vencedores',c.itensNaoMarcadosVencedor],
        ] as const).map(([rotulo,valor]) => <div key={rotulo} className="min-w-0 rounded-xl border p-3">
          <dt className="text-sm text-muted-foreground">{rotulo}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{numero(valor)}</dd>
        </div>)}
      </dl>}
    {!!c?.comprasMarcadasVencedor && <p className="mt-2 text-xs text-muted-foreground">{numero(c.comprasMarcadasVencedor)} compras têm ao menos um registro marcado como vencedor neste histórico.</p>}
    {!!c?.itensConflitantes && <p className="mt-2 text-xs text-muted-foreground">{numero(c.itensConflitantes)} itens com indicador divergente não foram contados como vencedores ou não vencedores.</p>}
    {!!c?.semItem && <p className="mt-2 text-xs text-muted-foreground">{numero(c.semItem)} registros sem número de item aparecem apenas na contagem de compras.</p>}
    <p className="mt-2 text-xs text-muted-foreground">Não estar marcado como vencedor não indica derrota, desclassificação nem inabilitação. Estes dados não são somados às homologações abaixo.</p>
  </>
}

export default function HistoricoParticipacoesEmpresa({ org, cnpj, de, ate, onPeriodo }: { org: string; cnpj: string; de: string; ate: string; onPeriodo: (x: Periodo) => void }) {
  const q = useQuery({ queryKey:['participacoes-historico-empresa',org,cnpj,de,ate], retry:false, staleTime:10*60_000,
    queryFn:({signal})=>consultarHistoricoParticipacoes(org,cnpj,de,ate,signal) })
  return <Card className="p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="font-semibold">Histórico de participações federais</h2>
      <Badge cor="amarelo">Cobertura parcial</Badge>
    </div>
    {q.isPending ? <Carregando texto="Consultando histórico…" /> : q.isError
      ? <div className="mt-2 space-y-2"><p className="text-sm">{q.error.message}</p>
        <Button type="button" tamanho="sm" variante="contorno" onClick={() => void q.refetch()}>Tentar novamente</Button></div>
      : <ResumoHistoricoParticipacoes dados={q.data} onPeriodo={onPeriodo} />}
  </Card>
}
