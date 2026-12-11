import { useState } from 'react'
import { useModulos } from '@/hooks/useModulos'
import { useOrg } from '@/providers/OrgProvider'
import { useAuth } from '@/providers/AuthProvider'
import { formatarMoeda } from '@/lib/format'
import { centavosSimulacao, simularDisputas } from '@/lib/simuladorDisputas'
import { Button, Card, Input } from '@/components/ui'

const campos = [
  { id:'capital', nome:'Capital disponível (R$)', dica:'Ex.: 25.000,00' },
  { id:'reserva', nome:'Reserva mínima a manter (R$)', dica:'Ex.: 5.000,00' },
  { id:'custoInicial', nome:'Custo por contrato antes do recebimento (R$)', dica:'Ex.: 4.000,00' },
  { id:'valorContrato', nome:'Valor bruto a receber por contrato (R$)', dica:'Ex.: 6.500,00' },
  { id:'custoFinal', nome:'Outros custos no recebimento, por contrato (R$)', dica:'Ex.: 500,00' },
] as const
const brl = (v:number) => formatarMoeda(v/100)
const numero = (v:number) => v.toLocaleString('pt-BR')
const pct = (v:number) => v.toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:1})

export default function SimuladorDisputas() {
  const { estado, estados } = useModulos()
  const { org, empresa } = useOrg()
  const { user } = useAuth()
  if (!org || org.suspensa || !user || !estados || estado('/app/financeiro') !== 'liberado') return null
  return <Cenario key={JSON.stringify([user.id,org.id,empresa?.id])} />
}

function Cenario() {
  const [resultado, setResultado] = useState<ReturnType<typeof simularDisputas>>(null)
  const [erro, setErro] = useState(false)
  return <Card className="mt-6 space-y-4 p-5">
    <div>
      <h2 className="font-semibold">Simular caixa e meta de contratos</h2>
      <p className="mt-1 text-sm text-muted-foreground">Cenário separado do histórico e do Financeiro. Os valores não são gravados nem lançados como receita ou contas a receber.</p>
    </div>
    <form className="space-y-3" onChange={() => { setResultado(null); setErro(false) }} onSubmit={e => {
      e.preventDefault()
      const f = new FormData(e.currentTarget)
      const ler = (name:string) => centavosSimulacao(String(f.get(name) ?? '')) ?? NaN
      const calc = simularDisputas({capital:ler('capital'),reserva:ler('reserva'),custoInicial:ler('custoInicial'),valorContrato:ler('valorContrato'),custoFinal:ler('custoFinal'),
        prazo:Number(f.get('prazo')),meta:Number(f.get('meta'))})
      setResultado(calc)
      setErro(!calc)
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {campos.map(c => <label key={c.id} className="min-w-0 text-sm"><span className="mb-1 block font-medium">{c.nome}</span>
          <Input name={c.id} required inputMode="decimal" placeholder={c.dica} maxLength={15} defaultValue={c.id === 'custoFinal' ? '0,00' : undefined} /></label>)}
        <label className="text-sm"><span className="mb-1 block font-medium">Prazo entre início e recebimento (dias)</span><Input type="number" name="prazo" min={1} max={730} step={1} required /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Meta de contratos simultâneos</span><Input type="number" name="meta" min={1} max={10000} step={1} required /></label>
      </div>
      <p className="text-xs text-muted-foreground">Em custo inicial inclua tudo o que sai antes do pagamento. Em outros custos, informe tributos e despesas que ainda serão pagos no recebimento. Informe 0,00 só se não houver esses gastos.</p>
      <Button type="submit">Calcular cenário</Button>
      {erro && <p role="alert" className="text-sm">Confira os valores em reais (ex.: 4.500,00). O custo inicial e o valor do contrato precisam ser maiores que zero.</p>}
    </form>
    {resultado && <div className="space-y-3 rounded-lg border p-4 text-sm" aria-live="polite">
      {resultado.falta > 0 ?
        <p className="font-semibold">Faltam {brl(resultado.falta)} para atingir a meta de uma vez sem consumir a reserva.</p> :
        <p className="font-semibold">A meta cabe no capital informado sem consumir a reserva, nestas condições.</p>}
      <dl className="grid gap-3 sm:grid-cols-2">
        <div><dt>Limite simultâneo pelo capital</dt><dd className="font-semibold">{numero(resultado.limiteSimultaneo)} contrato(s)</dd></div>
        <div><dt>Caixa inicial exigido pela meta, incluindo reserva</dt><dd className="font-semibold">{brl(resultado.caixaNecessario)}</dd></div>
        <div><dt>Desembolso inicial para {numero(resultado.quantidadeViavel)} contrato(s)</dt><dd className="font-semibold">{brl(resultado.desembolsoViavel)}</dd></div>
        <div><dt>Resultado estimado ao receber em {numero(resultado.prazo)} dias</dt><dd className="font-semibold">{resultado.quantidadeViavel ? brl(resultado.resultadoProjetado) : 'Sem contratos financiáveis'}</dd></div>
      </dl>
      <p>Margem estimada por contrato: <strong>{pct(resultado.margem)}</strong>. {resultado.resultadoUnitario <= 0 ? 'O cenário não gera lucro com os valores informados; revise custos e preço antes de aumentar a meta.' : resultado.falta > 0 ? 'Teste um lote menor ou negocie prazos com fornecedores para reduzir o desembolso inicial.' : 'Teste atrasos e custos maiores antes de aumentar o volume.'}</p>
      <p className="text-xs text-muted-foreground">As contas assumem contratos iguais iniciados juntos, sem entradas parciais ou atraso. O cálculo não comprova capacidade operacional nem garante vitórias, lucro ou pagamento.</p>
    </div>}
  </Card>
}
