import {Card} from '@/components/ui'
export type Financeiro={
 hoje:string; dias:number; contratado:number|null; recebido:number; faturado:number; previsto:number; atrasado:number
 metas:{titulo:string;alvo:number;indicador:string;periodo:string}[]|null
 funil:{ativos:number; propostas:number; potencial:number|null; ganhos:number; perdas:number; homologado:number|null}
}
const reais=(n:number|null)=>n===null?'Sem registro':n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})

export function Projecao({dados:d,filial=false}:{dados:Financeiro;filial?:boolean}){
 const f=d.funil
 const encerrados=f.ganhos+f.perdas
 return <Card className="space-y-3 p-4">
  <h2 className="font-semibold">Projeção de recebimentos até dezembro</h2>
  <p className="text-sm">Referência em {d.hoje.split('-').reverse().join('/')} · {d.dias} dias restantes</p>
  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
   {Object.entries({'Recebido no ano':d.recebido,'Faturado no ano':d.faturado,'Contratos iniciados no ano':d.contratado,'Adjudicado em homologações':f.homologado,'A receber até dezembro':d.previsto,'Em atraso':d.atrasado,'Propostas em aberto':f.potencial}).map(([k,v])=><div className="rounded-lg border p-3" key={k}><p className="text-sm text-muted-foreground">{k}</p><strong>{reais(v)}</strong></div>)}
  </div>
  {filial&&<p className="text-sm">Estimativa desta empresa. Inclui apenas faturas vinculadas aos contratos dela.</p>}<p>{f.ativos} processos ativos · {f.propostas} com valor proposto. {encerrados?f.ganhos+' com adjudicação positiva em '+encerrados+' decisões registradas.':'Sem histórico de decisões suficiente para calcular conversão.'}</p>
  <p>{d.recebido||d.previsto||d.atrasado?'Cenário conservador de '+reais(d.recebido)+'. Se todas as faturas a vencer forem pagas no prazo, o total chega a '+reais(d.recebido+d.previsto)+'. Com a recuperação integral dos atrasados também, o cenário otimista chega a '+reais(d.recebido+d.previsto+d.atrasado)+'.':'Não há valores registrados que sustentem uma projeção.'}</p>
  <p className="text-sm text-muted-foreground">O cálculo exclui propostas, contratos e homologações ainda sem recebimento. Sem histórico de pagamento suficiente, não estimamos probabilidades.</p>
  {filial?null:d.metas?.length?d.metas.map((m,i)=><p key={i}>{m.titulo} · {m.indicador} · meta {m.alvo} ({m.periodo})</p>):<p>Sem metas ativas.</p>}
 </Card>
}
