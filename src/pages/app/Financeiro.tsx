import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { Aviso, Button, CabecalhoPagina, Card, Carregando, Input, Select, Vazio } from '@/components/ui'
import { BaixarRelatorioContratual } from '@/components/BaixarRelatorioContratual'
import { formatarData, formatarMoeda } from '@/lib/format'
import { STATUS_FATURA } from '@/lib/dominio'
import { FILTROS_FATURAMENTO, faturaAtrasada, hojeBrasilia, pagamentoPorOrgao, resumoDoFluxo, selecionarFaturas, vincularFluxo, type FiltroFaturamento } from '@/lib/fluxoContratual'
import { useContratosDoFluxo, useDadosDoFluxo } from '@/hooks/useFluxoContratual'
import { useSalvar } from '@/hooks/useDados'
import { useOrg } from '@/providers/OrgProvider'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { BadgeFatura } from './contratos/ContratoDetalhe'

export default function Financeiro() {
  const { podeEditar, empresa } = useOrg()
  const [filtro, setFiltro] = useState<FiltroFaturamento>('abertas')
  const [mes, setMes] = useState('')
  const contratos = useContratosDoFluxo()
  const dados = useDadosDoFluxo(contratos.data ?? [])
  const { salvar } = useSalvar('faturas')
  const fluxos = useMemo(() => vincularFluxo({
    contratos: contratos.data ?? [],
    empenhos: dados.empenhos.data ?? [],
    entregas: dados.entregas.data ?? [],
    faturas: dados.faturas.data ?? [],
  }), [contratos.data, dados.empenhos.data, dados.entregas.data, dados.faturas.data])

  if (contratos.isLoading || dados.carregando) return <Carregando />
  if (contratos.isError || dados.falhou) {
    return <><CabecalhoPagina titulo="Financeiro" /><Aviso>Não foi possível carregar o fluxo completo. Nenhum resultado parcial foi apresentado.</Aviso>
      <Button className="mt-3" variante="contorno" onClick={() => void Promise.all([contratos.refetch(), dados.tentarNovamente()])}>Tentar novamente</Button></>
  }

  const hoje = hojeBrasilia()
  const resumo = resumoDoFluxo(fluxos, mes, hoje)
  const porOrgao = pagamentoPorOrgao(fluxos.faturas, mes)
  const lista = selecionarFaturas(fluxos.faturas, filtro, mes, hoje)
  const escopo = empresa?.nome_fantasia || empresa?.razao_social || 'Todas as empresas visíveis'
  const periodo = mes ? mes.split('-').reverse().join('/') : 'Todos os períodos'
  const cards = [
    { r: 'Contratado', v: resumo.contratado, sub: resumo.contratado == null ? 'Sem valor contratual informado' : `${resumo.totalContratos} contrato(s) ou ata(s)` },
    { r: 'Empenhado', v: resumo.empenhado, sub: resumo.empenhado == null ? 'Sem empenho com valor no recorte' : `${resumo.totalEmpenhos} empenho(s) não cancelado(s)` },
    { r: 'Entregue', v: resumo.entregue, sub: resumo.entregue == null ? 'Sem valor informado nas entregas' : 'Valor registrado das entregas efetuadas ou aceitas' },
    { r: 'Faturado', v: resumo.faturado, sub: `${resumo.totalFaturadas} fatura(s) não cancelada(s)` },
    { r: 'A receber', v: resumo.aberto, sub: `${resumo.totalAReceber} fatura(s) em aberto` },
    { r: 'Atrasado', v: resumo.atraso, sub: `${resumo.totalAtrasadas} fatura(s) em atraso`, alerta: resumo.totalAtrasadas > 0 },
    { r: 'Recebido', v: resumo.recebido, sub: `${resumo.totalPagas} fatura(s) paga(s)` },
  ]
  const explicacao = 'Etapas de um mesmo fluxo: não some os indicadores. Contratado e empenhado não significam pagamento recebido.'
  const datas = 'No filtro mensal: início da vigência (contratos), emissão (empenhos e faturado), entrega, vencimento (em aberto) e pagamento (recebido). Na lista, canceladas usam a emissão.'
  function relatorio() {
    return {
      titulo: 'Relatório Financeiro',
      escopo: `Empresa: ${escopo} | Período: ${periodo} | Faturas: ${FILTROS_FATURAMENTO[filtro]} | Emissão: ${formatarData(hoje)}`,
      metadados: [
        { rotulo: 'Empresa', valor: escopo }, { rotulo: 'Período', valor: periodo },
        { rotulo: 'Situação das faturas', valor: FILTROS_FATURAMENTO[filtro] }, { rotulo: 'Emissão', valor: formatarData(hoje) },
      ],
      indicadores: {
        titulo: 'Indicadores do período (todos os status)',
        grupos: [cards.slice(0, 4), cards.slice(4)].map(grupo => grupo.map(k => ({
          rotulo: k.r, valor: formatarMoeda(k.v), detalhe: k.sub,
          destaque: k.alerta ? 'alerta' as const : k.r === 'Recebido' ? 'recebido' as const : undefined,
        }))),
      },
      notas: { titulo: 'Como interpretar os valores', linhas: [explicacao, datas] },
      secoes: [
        { titulo: 'Faturas conforme o filtro', vazio: 'Nenhuma fatura corresponde aos filtros selecionados.', tabela: {
          colunas: [
            { rotulo: 'Fatura e contrato', peso: 21 }, { rotulo: 'Órgão', peso: 28 },
            { rotulo: 'Situação e datas', peso: 31 }, { rotulo: 'Valor', peso: 20, alinhar: 'direita' as const },
          ],
          linhas: lista.map(({ fatura: f, contrato: c }) => {
            const status = faturaAtrasada(f, hoje) ? 'Atrasada' : STATUS_FATURA[f.status]
            return [
              `NF ${f.numero_nf || 'sem número'}\nContrato ${c.numero || 'sem número'}`,
              c.orgao_nome || 'Órgão não informado',
              `${status}\nEmissão: ${formatarData(f.data_emissao)}\nVencimento: ${formatarData(f.vencimento)}\nPagamento: ${formatarData(f.data_pagamento)}`,
              formatarMoeda(f.valor),
            ]
          }),
        } },
        { titulo: 'Prazo de pagamento por órgão', vazio: 'Sem dados de pagamento por órgão neste recorte.', tabela: {
          colunas: [
            { rotulo: 'Órgão', peso: 48 }, { rotulo: 'Prazo médio', peso: 32 },
            { rotulo: 'Em aberto', peso: 20, alinhar: 'direita' as const },
          ],
          linhas: porOrgao.map(o => [o.orgao, o.media == null ? 'Sem pagamentos com data' : `${o.media} dia(s) · ${o.n} NF`, formatarMoeda(o.aberto)]),
        } },
      ],
    }
  }

  return (
    <>
      <CabecalhoPagina titulo="Financeiro" descricao="Acompanhe contratos, empenhos, entregas e notas fiscais até o recebimento."
        acoes={<RecursoLiberado id="recurso-exportar-financeiro-pdf"><BaixarRelatorioContratual rotulo="Baixar relatório PDF" nome={`financeiro-${escopo}-${mes || 'todos-os-periodos'}`} gerar={relatorio} desabilitado={!fluxos.contratos.length || salvar.isPending || dados.atualizando || contratos.isFetching} /></RecursoLiberado>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="block">Período</span>
          <Input type="month" value={mes} onChange={e => setMes(e.target.value)} />
        </label>
        {mes && <Button tamanho="sm" variante="fantasma" onClick={() => setMes('')}>Todos os períodos</Button>}
      </div>
      <p className="mb-1 text-xs text-muted-foreground">{explicacao}</p>
      {mes && <p className="mb-1 text-xs text-muted-foreground">{datas}</p>}
      <div className="mb-6 mt-3 grid gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {cards.map(k => <Card key={k.r} className="p-5">
          <div className="text-sm text-muted-foreground">{k.r}</div>
          <div className={`mt-1 text-2xl font-semibold tabular-nums ${k.alerta ? 'text-destructive' : ''}`}>{formatarMoeda(k.v)}</div>
          <div className="text-xs text-muted-foreground">{k.sub}</div>
        </Card>)}
      </div>

      {!fluxos.faturas.length ? (
        <Vazio icone={Wallet} titulo="Nenhuma fatura registrada" texto="Os contratos, empenhos e entregas já aparecem acima. Registre notas fiscais na aba Faturas do contrato para acompanhar vencimentos e recebimentos."
          acao={<Link to="/app/contratos" className="text-sm text-primary hover:underline">Ir para contratos</Link>} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">Faturas</h2>
              <Select className="h-9 w-44" value={filtro} onChange={e => setFiltro(e.target.value as FiltroFaturamento)} aria-label="Situação das faturas">
                {Object.entries(FILTROS_FATURAMENTO).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
              </Select>
            </div>
            <Card className="divide-y">
              {lista.map(({ fatura: f, contrato: c }) => (
                <div key={f.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">NF {f.numero_nf || '—'} · {c.orgao_nome}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      <Link to={`/app/contratos/${c.id}`} className="hover:text-primary hover:underline">Contrato {c.numero ?? ''}</Link>
                      {f.vencimento && ` · vence ${formatarData(f.vencimento)}`}{f.status === 'paga' && f.data_pagamento && ` · paga ${formatarData(f.data_pagamento)}`}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold tabular-nums">{formatarMoeda(f.valor)}</span>
                    <BadgeFatura f={f} />
                    {podeEditar && f.status !== 'paga' && f.status !== 'cancelada' && (
                      <RecursoLiberado id="recurso-marcar-fatura-paga"><button disabled={salvar.isPending} onClick={() => salvar.mutate({ id: f.id, dados: { status: 'paga', data_pagamento: hoje } }, { onSuccess: () => toast.success(`NF ${f.numero_nf || 'sem número'} marcada como paga.`) })} className="text-xs text-primary hover:underline">Marcar paga</button></RecursoLiberado>
                    )}
                  </div>
                </div>
              ))}
              {!lista.length && <div className="p-8 text-center text-sm text-muted-foreground">Nenhuma fatura neste recorte.</div>}
            </Card>
          </div>
          <div>
            <h2 className="mb-3 font-semibold">Pagamento por órgão</h2>
            <Card className="divide-y">
              {!porOrgao.length && <div className="p-4 text-sm text-muted-foreground">Nenhum movimento neste período.</div>}
              {porOrgao.map(o => <div key={o.id} className="p-4">
                <div className="truncate text-sm font-medium">{o.orgao}</div>
                <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>{o.media != null ? `Paga em média em ${o.media} dias (${o.n} NF)` : 'Sem pagamentos com data'}</span>
                  {o.aberto > 0 && <span className="tabular-nums">{formatarMoeda(o.aberto)} em aberto</span>}
                </div>
              </div>)}
            </Card>
          </div>
        </div>
      )}
    </>
  )
}
