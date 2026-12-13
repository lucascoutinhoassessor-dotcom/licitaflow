import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ExternalLink, Swords } from 'lucide-react'
import { Badge, Button, Card, Carregando } from '@/components/ui'
import { consultarDerrotasEmpresa, mesesSeguidos, nomeMesCurto, taxaVitoria, textoPosicao, type DerrotasEmpresa } from '@/lib/derrotasEmpresa'
import { formatarCnpj, formatarData, formatarMoeda } from '@/lib/format'
import { linkPncpPorControle } from '@/lib/pncp'

const numero = (n: number) => n.toLocaleString('pt-BR')
const moedaCurta = (v: number) => v >= 1e6 ? `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : formatarMoeda(v)
const unitario = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: v < 1 ? 4 : 2 })

function NomeEmpresa({ cnpj, nome }: { cnpj: string | null; nome: string }) {
  return cnpj ? <Link to={`/app/analise-empresas/${cnpj}`} className="font-medium text-primary hover:underline">{nome || `CNPJ ${formatarCnpj(cnpj)}`}</Link>
    : <span className="font-medium">{nome}</span>
}

function Diferenca({ valor }: { valor: number | null }) {
  if (valor == null) return <span>—</span>
  if (valor > 0) return <span className="text-rose-600 dark:text-rose-400">{valor.toLocaleString('pt-BR')}% mais caro</span>
  return <span>{valor < 0 ? `${Math.abs(valor).toLocaleString('pt-BR')}% mais barato` : 'mesmo preço'}</span>
}

export function ResumoDerrotas({ dados }: { dados: DerrotasEmpresa }) {
  const alcance = dados.alcance
  const base = alcance ? `A base vai de ${nomeMesCurto(alcance.de)} a ${nomeMesCurto(alcance.ate)}${alcance.atualizadoEm ? `, atualizada em ${formatarData(alcance.atualizadoEm.slice(0, 10))}` : ''}.` : ''
  if (dados.estado === 'indisponivel') return <p className="mt-2 text-sm text-muted-foreground">A base de propostas está sendo preparada. Os números aparecem aqui depois da primeira carga semanal.</p>
  if (dados.estado === 'sem_registros') return <p className="mt-2 text-sm">Nenhuma proposta deste CNPJ nos itens homologados do Compras.gov. {base}</p>
  if (dados.estado === 'sem_registros_periodo') return <p className="mt-2 text-sm">Nenhuma proposta deste CNPJ no período escolhido. {base}</p>
  const t = dados.totais!, taxa = taxaVitoria(t.itens, t.vitorias)
  const meses = mesesSeguidos(dados.meses ?? []).slice(-36)
  const max = Math.max(1, ...meses.map((m) => m.itens))
  const derrotas = dados.derrotas ?? []
  return <>
    <dl className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {([
        ['Itens disputados', numero(t.itens), ''],
        ['Vitórias', numero(t.vitorias), 'text-emerald-600 dark:text-emerald-400'],
        ['Derrotas', numero(t.derrotas), 'text-rose-600 dark:text-rose-400'],
        ['Taxa de vitória', taxa == null ? '—' : `${taxa.toLocaleString('pt-BR')}%`, ''],
      ] as const).map(([rotulo, valor, cor]) => <div key={rotulo} className="min-w-0 rounded-xl border p-3">
        <dt className="text-sm text-muted-foreground">{rotulo}</dt>
        <dd className={`mt-1 text-xl font-semibold tabular-nums ${cor}`}>{valor}</dd>
      </div>)}
    </dl>
    <p className="mt-2 text-sm text-muted-foreground">
      Ganhou {moedaCurta(t.valorVencido)} em itens. Nos itens que perdeu, os vencedores ficaram com {moedaCurta(t.valorConcorrentes)}.
    </p>

    {meses.length > 1 && <div className="mt-4">
      <h3 className="text-sm font-semibold">Mês a mês</h3>
      <div className="mt-2 flex h-28 items-end gap-1" role="img" aria-label="Vitórias e derrotas por mês">
        {meses.map((m) => <div key={m.mes} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${nomeMesCurto(m.mes)}: ${m.vitorias} vitórias, ${m.derrotas} derrotas`}>
          <div className="w-full rounded-t-sm bg-rose-400/70" style={{ height: `${(m.derrotas / max) * 100}%` }} />
          <div className="w-full bg-emerald-500" style={{ height: `${(m.vitorias / max) * 100}%` }} />
        </div>)}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground"><span>{nomeMesCurto(meses[0].mes)}</span><span>{nomeMesCurto(meses[meses.length - 1].mes)}</span></div>
      <p className="mt-1 flex gap-3 text-xs text-muted-foreground"><span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-500" />Vitórias</span><span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-rose-400/70" />Derrotas</span></p>
    </div>}

    {!!dados.rivais?.length && <div className="mt-4">
      <h3 className="text-sm font-semibold">Quem mais venceu esta empresa</h3>
      <p className="text-xs text-muted-foreground">Nos últimos {alcance?.mesesRivais ?? 24} meses da base, em itens que ela disputou e perdeu.</p>
      <ul className="mt-2 divide-y rounded-xl border">
        {dados.rivais.map((r, i) => <li key={`${r.cnpj}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
          <NomeEmpresa cnpj={r.cnpj} nome={r.nome} />
          <span className="tabular-nums text-muted-foreground">{numero(r.vezes)} {r.vezes === 1 ? 'item' : 'itens'} · {moedaCurta(r.valor)}</span>
        </li>)}
      </ul>
    </div>}

    <div className="mt-4">
      <h3 className="text-sm font-semibold">Derrotas mais recentes</h3>
      {!derrotas.length ? <p className="mt-1 text-sm text-muted-foreground">Guardamos as {dados.derrotasGuardadas ?? 15} derrotas mais recentes de cada empresa; nenhuma delas cai neste período. Os totais acima valem para o período todo.</p> :
        <>
        <ul className="mt-2 divide-y rounded-xl border sm:hidden">
          {derrotas.map((d, i) => {
            const link = linkPncpPorControle(d.controle)
            return <li key={`${d.controle}-${d.item}-${i}`} className="space-y-1 px-3 py-2.5 text-sm">
              <div className="flex items-start justify-between gap-2"><span className="font-medium">{d.descricao || `Item ${d.item}`}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatarData(d.dia)}</span></div>
              <div className="text-xs text-muted-foreground">Item {d.item} · {numero(d.quantidade)} {d.unidade || 'un.'} · UASG {d.uasg}
                {link && <> · <a href={link} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">PNCP</a></>}</div>
              <div className="tabular-nums">Ela: {unitario(d.valorProposta)} ({textoPosicao(d.posicao)}) · Vencedor: {unitario(d.valorVencedor)} <Diferenca valor={d.diferenca} /></div>
              <div className="text-xs"><NomeEmpresa cnpj={d.vencedor.cnpj} nome={d.vencedor.nome} /></div>
            </li>
          })}
        </ul>
        <div className="mt-2 hidden overflow-x-auto rounded-xl border sm:block">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 font-medium">Data</th><th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Proposta dela</th>
                <th className="px-3 py-2 font-medium">Vencedor</th><th className="px-3 py-2 font-medium">Preço vencedor</th><th className="px-3 py-2 font-medium">Diferença</th></tr>
            </thead>
            <tbody className="divide-y">
              {derrotas.map((d, i) => {
                const link = linkPncpPorControle(d.controle)
                return <tr key={`${d.controle}-${d.item}-${i}`} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatarData(d.dia)}</td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{d.descricao || `Item ${d.item}`}</div>
                    <div className="text-xs text-muted-foreground">Item {d.item} · {numero(d.quantidade)} {d.unidade || 'un.'} · UASG {d.uasg}
                      {link && <> · <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">PNCP<ExternalLink className="h-3 w-3" /></a></>}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{unitario(d.valorProposta)}<div className="text-xs text-muted-foreground">{textoPosicao(d.posicao)}</div></td>
                  <td className="px-3 py-2"><NomeEmpresa cnpj={d.vencedor.cnpj} nome={d.vencedor.nome} /></td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{unitario(d.valorVencedor)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums"><Diferenca valor={d.diferenca} /></td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
        </>}
    </div>
    <p className="mt-3 text-xs text-muted-foreground">
      Fonte: propostas oficiais do Compras.gov (todos os participantes dos itens homologados, desde jan/2022). {base} Preços unitários finais
      (negociado, lance ou proposta). “Sem classificação” é proposta desclassificada, inabilitada ou recusada. Compras de prefeituras e estados em outras plataformas não entram.
    </p>
  </>
}

export default function DerrotasEmpresaCard({ org, cnpj, de, ate }: { org: string; cnpj: string; de: string; ate: string }) {
  const q = useQuery({ queryKey: ['derrotas-empresa', org, cnpj, de, ate], retry: false, staleTime: 10 * 60_000,
    queryFn: ({ signal }) => consultarDerrotasEmpresa(org, cnpj, de, ate, signal) })
  return <Card className="p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-2">
      <Swords className="h-4 w-4 text-rose-400" />
      <h2 className="font-semibold">Vitórias e derrotas</h2>
      <Badge cor="azul">Propostas oficiais</Badge>
    </div>
    {q.isPending ? <Carregando texto="Consultando propostas…" /> : q.isError
      ? <div className="mt-2 space-y-2"><p className="text-sm">{q.error.message}</p>
        <Button type="button" tamanho="sm" variante="contorno" onClick={() => void q.refetch()}>Tentar novamente</Button></div>
      : <ResumoDerrotas dados={q.data} />}
  </Card>
}
