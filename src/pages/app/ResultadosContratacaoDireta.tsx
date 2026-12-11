import { Button, Card, Carregando } from '@/components/ui'
import { formatarCnpj, formatarMoeda } from '@/lib/format'

type Resultado = { item: number; nome: string | null; cnpj: string | null; valorTotal: number | null }
export default function ResultadosContratacaoDireta({ resultados, carregando, tentarNovamente }: {
  resultados: Resultado[]; carregando?: boolean; tentarNovamente?: () => void
}) {
  return <Card className="mb-5 p-4 sm:p-5">
    <h2 className="text-lg font-semibold">Resultado publicado</h2>
    <p className="mb-3 text-sm text-muted-foreground">Fornecedores e valores dos resultados oficiais por item. Esta não é uma classificação de concorrentes.</p>
    {resultados.length > 0 && <ul className="divide-y">
      {resultados.map((r, i) => <li key={i} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5 text-sm [overflow-wrap:anywhere]">
        <div className="min-w-0 grow basis-44">
          <p className="text-xs text-muted-foreground">Item {r.item}</p>
          <p className="font-semibold">{r.nome ?? 'Fornecedor não informado'}</p>
          {r.cnpj && /^\d{14}$/.test(r.cnpj) && <p className="text-xs text-muted-foreground">CNPJ {formatarCnpj(r.cnpj)}</p>}
        </div>
        <p>{r.valorTotal == null ? 'Valor não informado' : formatarMoeda(r.valorTotal)}</p>
      </li>)}
    </ul>}
    {carregando ? <Carregando texto="Consultando o resultado publicado…" />
      : tentarNovamente ? <p className="text-sm">Não foi possível consultar todos os resultados. <Button tamanho="sm" variante="contorno" onClick={tentarNovamente}>Tentar novamente</Button></p>
        : !resultados.length && <p className="text-sm text-muted-foreground">Não há resultado disponível nesta consulta. Veja também os documentos da contratação.</p>}
  </Card>
}
