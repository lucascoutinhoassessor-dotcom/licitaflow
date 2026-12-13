import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Pencil, Plus, Trash2, Truck } from 'lucide-react'
import { toast } from 'sonner'
import { Abas, Aviso, Badge, Button, Campo, Card, Carregando, Input, Modal, Select, Textarea, Vazio } from '@/components/ui'
import { STATUS_EMPENHO, STATUS_FATURA, TIPOS_CONTRATO } from '@/lib/dominio'
import { diasAte, formatarData, formatarMoeda } from '@/lib/format'
import { useNomeEmpresa, useRegistro, useSalvar } from '@/hooks/useDados'
import { useDadosDoFluxo } from '@/hooks/useFluxoContratual'
import { STATUS_ENTREGA, faturaAtrasada, hojeBrasilia, resumoDoFluxo, vincularFluxo } from '@/lib/fluxoContratual'
import { BaixarRelatorioContratual } from '@/components/BaixarRelatorioContratual'
import { useOrg } from '@/providers/OrgProvider'
import { supabase } from '@/lib/supabase'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { useRecursos } from '@/hooks/useModulos'
import type { Contrato, Empenho, Entrega, Fatura } from '@/types/db'
import NaoEncontrada from '@/pages/NaoEncontrada'
import { BadgeVigencia, ContratoForm } from './Contratos'
import { lerNumeroBR } from '@/lib/numero'

type Aba = 'empenhos' | 'faturas'
const num = lerNumeroBR
const hojeISO = hojeBrasilia
/** Valor em reais digitado: vazio → null; inválido ou negativo → undefined (o formulário avisa). */
function lerValor(texto: string): number | null | undefined {
  const v = num(texto)
  if (v == null) return null
  return Number.isNaN(v) || v < 0 ? undefined : v
}
const valorEditavel = (v: number | null | undefined) => v == null ? '' : String(v).replace('.', ',')

function EmpenhoForm({ contrato, empenho, aoSalvar }: { contrato: Contrato; empenho?: Empenho; aoSalvar: () => void }) {
  const [f, setF] = useState({
    numero: empenho?.numero ?? '',
    data_emissao: empenho?.data_emissao ?? hojeISO(),
    valor: valorEditavel(empenho?.valor),
    prazo_entrega: empenho?.prazo_entrega ?? '',
    status: empenho?.status ?? 'recebido',
    observacoes: empenho?.observacoes ?? '',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const { salvar } = useSalvar('empenhos')
  async function enviar(e: FormEvent) {
    e.preventDefault()
    const valor = lerValor(f.valor)
    if (valor == null) return toast.error('Informe um valor válido para o empenho, como 1.500,00.')
    if (!f.numero.trim()) return toast.error('Informe o número da nota de empenho.')
    try {
      await salvar.mutateAsync({ id: empenho?.id, dados: { ...f, numero: f.numero.trim(), valor, contrato_id: contrato.id, processo_id: contrato.processo_id } })
    } catch { return }
    toast.success(empenho ? 'Empenho atualizado.' : 'Empenho registrado.')
    aoSalvar()
  }
  return (
    <form onSubmit={enviar} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Nota de empenho nº" htmlFor="ne-num"><Input id="ne-num" required value={f.numero} onChange={set('numero')} placeholder="ex.: 2026NE000123" /></Campo>
        <Campo rotulo="Valor (R$)" htmlFor="ne-valor"><Input id="ne-valor" required inputMode="decimal" value={f.valor} onChange={set('valor')} /></Campo>
        <Campo rotulo="Emissão" htmlFor="ne-emissao"><Input id="ne-emissao" type="date" value={f.data_emissao} onChange={set('data_emissao')} /></Campo>
        <Campo rotulo="Prazo de entrega" htmlFor="ne-prazo"><Input id="ne-prazo" type="date" value={f.prazo_entrega} onChange={set('prazo_entrega')} /></Campo>
      </div>
      <Campo rotulo="Status" htmlFor="ne-status">
        <Select id="ne-status" value={f.status} onChange={set('status')}>{Object.entries(STATUS_EMPENHO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Campo>
      <Campo rotulo="Observações" htmlFor="ne-obs"><Textarea id="ne-obs" rows={2} value={f.observacoes} onChange={set('observacoes')} /></Campo>
      <Button type="submit" className="w-full" carregando={salvar.isPending}>{empenho ? 'Salvar empenho' : 'Registrar empenho'}</Button>
    </form>
  )
}

function EntregaForm({ empenho, entrega, aoSalvar }: { empenho: Empenho; entrega?: Entrega; aoSalvar: () => void }) {
  const [f, setF] = useState({
    data_entrega: entrega?.data_entrega ?? hojeISO(),
    descricao: entrega?.descricao ?? '',
    valor: valorEditavel(entrega?.valor),
    status: entrega?.status ?? 'entregue',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const { salvar } = useSalvar('entregas')
  async function enviar(e: FormEvent) {
    e.preventDefault()
    const valor = lerValor(f.valor)
    if (valor === undefined) return toast.error('Informe um valor válido para a entrega, como 750,00, ou deixe em branco.')
    try {
      await salvar.mutateAsync({ id: entrega?.id, dados: { ...f, valor, empenho_id: empenho.id } })
    } catch { return }
    toast.success(entrega ? 'Entrega atualizada.' : 'Entrega registrada.')
    aoSalvar()
  }
  return (
    <form onSubmit={enviar} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Data" htmlFor="en-data"><Input id="en-data" type="date" required value={f.data_entrega} onChange={set('data_entrega')} /></Campo>
        <Campo rotulo="Valor entregue (R$)" htmlFor="en-valor"><Input id="en-valor" inputMode="decimal" value={f.valor} onChange={set('valor')} /></Campo>
      </div>
      <Campo rotulo="O que foi entregue" htmlFor="en-desc"><Input id="en-desc" value={f.descricao} onChange={set('descricao')} placeholder="ex.: 20 notebooks, NF 1234" /></Campo>
      <Campo rotulo="Situação" htmlFor="en-status">
        <Select id="en-status" value={f.status} onChange={set('status')}>
          <option value="agendada">Agendada</option><option value="entregue">Entregue</option><option value="aceita">Aceita pelo órgão</option><option value="recusada">Recusada</option>
        </Select>
      </Campo>
      <Button type="submit" className="w-full" carregando={salvar.isPending}>{entrega ? 'Salvar entrega' : 'Registrar entrega'}</Button>
    </form>
  )
}

export function FaturaForm({ contrato, empenhos, fatura, aoSalvar }: { contrato: Contrato; empenhos: Empenho[]; fatura?: Fatura; aoSalvar: () => void }) {
  const [f, setF] = useState({
    numero_nf: fatura?.numero_nf ?? '',
    empenho_id: fatura?.empenho_id ?? '',
    data_emissao: fatura?.data_emissao ?? hojeISO(),
    valor: valorEditavel(fatura?.valor),
    vencimento: fatura?.vencimento ?? '',
    data_pagamento: fatura?.data_pagamento ?? '',
    status: fatura?.status ?? 'emitida',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const { salvar } = useSalvar('faturas')
  async function enviar(e: FormEvent) {
    e.preventDefault()
    const valor = lerValor(f.valor)
    if (valor == null) return toast.error('Informe um valor válido para a fatura, como 1.500,00.')
    if (f.vencimento && f.data_emissao && f.vencimento < f.data_emissao) return toast.error('O vencimento não pode ser anterior à emissão.')
    if (f.data_pagamento && f.data_emissao && f.data_pagamento < f.data_emissao) return toast.error('A data do pagamento não pode ser anterior à emissão.')
    const paga = f.status === 'paga'
    try {
      await salvar.mutateAsync({
        id: fatura?.id,
        // Só fatura paga tem data de pagamento; voltar a situação apaga a data para não distorcer o prazo médio do órgão.
        dados: { ...f, valor, contrato_id: contrato.id, orgao_cnpj: contrato.orgao_cnpj, data_pagamento: paga ? f.data_pagamento || hojeISO() : null },
      })
    } catch { return }
    toast.success(fatura ? 'Fatura atualizada.' : 'Fatura registrada.')
    aoSalvar()
  }
  return (
    <form onSubmit={enviar} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Nota fiscal nº" htmlFor="nf-num"><Input id="nf-num" value={f.numero_nf} onChange={set('numero_nf')} /></Campo>
        <Campo rotulo="Valor (R$)" htmlFor="nf-valor"><Input id="nf-valor" required inputMode="decimal" value={f.valor} onChange={set('valor')} /></Campo>
        <Campo rotulo="Emissão" htmlFor="nf-emissao"><Input id="nf-emissao" type="date" value={f.data_emissao} onChange={set('data_emissao')} /></Campo>
        <Campo rotulo="Vencimento" htmlFor="nf-venc"><Input id="nf-venc" type="date" value={f.vencimento} onChange={set('vencimento')} /></Campo>
      </div>
      {empenhos.length > 0 && (
        <Campo rotulo="Empenho" htmlFor="nf-ne">
          <Select id="nf-ne" value={f.empenho_id} onChange={set('empenho_id')}>
            <option value="">—</option>
            {empenhos.map((e) => <option key={e.id} value={e.id}>{e.numero} · {formatarMoeda(e.valor)}</option>)}
          </Select>
        </Campo>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Situação" htmlFor="nf-status"><Select id="nf-status" value={f.status} onChange={set('status')}>{Object.entries(STATUS_FATURA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Campo>
        <Campo rotulo="Data do pagamento" htmlFor="nf-pag"><Input id="nf-pag" type="date" disabled={f.status !== 'paga'} value={f.status === 'paga' ? f.data_pagamento : ''} onChange={set('data_pagamento')} /></Campo>
      </div>
      <Button type="submit" className="w-full" carregando={salvar.isPending}>{fatura ? 'Salvar fatura' : 'Registrar fatura'}</Button>
    </form>
  )
}

export function BadgeFatura({ f }: { f: Fatura }) {
  if (f.status === 'paga') return <Badge cor="verde">Paga</Badge>
  if (f.status === 'cancelada') return <Badge>Cancelada</Badge>
  const hoje = hojeBrasilia()
  if (faturaAtrasada(f, hoje)) return <Badge cor="vermelho">Atrasada {(Date.parse(hoje) - Date.parse(f.vencimento!)) / 86_400_000}d</Badge>
  return <Badge cor="azul">{STATUS_FATURA[f.status]}</Badge>
}

export default function ContratoDetalhe() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { podeEditar } = useOrg()
  const { estado } = useRecursos()
  const nomeEmpresa = useNomeEmpresa()
  const q = useRegistro<Contrato>('contratos', id)
  const dados = useDadosDoFluxo(q.data ? [q.data] : [])
  const { excluir } = useSalvar('contratos')
  const exclEmp = useSalvar('empenhos').excluir
  const { salvar: salvarFat, excluir: excluirFat } = useSalvar('faturas')
  const exclEntrega = useSalvar('entregas').excluir
  const [aba, setAba] = useState<Aba>('empenhos')
  const [modal, setModal] = useState<null | { tipo: 'editar' } | { tipo: 'empenho'; e?: Empenho } | { tipo: 'entrega'; e: Empenho; x?: Entrega } | { tipo: 'fatura'; f?: Fatura }>(null)

  const recursoModal = modal?.tipo === 'editar' ? 'recurso-editar-contrato'
    : modal?.tipo === 'entrega' ? 'recurso-registrar-entrega'
    : modal?.tipo === 'empenho' ? modal.e ? 'recurso-editar-empenho' : 'recurso-registrar-empenho'
    : modal?.tipo === 'fatura' ? modal.f ? 'recurso-editar-fatura' : 'recurso-registrar-fatura'
    : null
  const modalPermitido = podeEditar && recursoModal !== null && estado(recursoModal) === 'liberado'
  useEffect(() => {
    if (!modalPermitido) setModal(null)
  }, [modalPermitido])

  if (q.isLoading || dados.carregando) return <Carregando />
  if (q.isError || dados.falhou) {
    return <><Aviso>Não foi possível carregar os dados completos do contrato.</Aviso>
      <Button className="mt-2" variante="contorno" onClick={() => void Promise.all([q.refetch(), dados.tentarNovamente()])}>Tentar novamente</Button></>
  }
  const c = q.data
  if (!c) return <NaoEncontrada embutida />

  const fluxos = vincularFluxo({
    contratos: [c],
    empenhos: dados.empenhos.data ?? [],
    entregas: dados.entregas.data ?? [],
    faturas: dados.faturas.data ?? [],
  })
  const { empenhos, entregas } = fluxos
  const faturas = fluxos.faturas.map(({ fatura }) => fatura)
  const resumo = resumoDoFluxo(fluxos)
  const saldo = c.valor_total != null ? c.valor_total - (resumo.empenhado ?? 0) : null
  const cards = [
    { r: 'Valor total', v: c.valor_total },
    { r: 'Empenhado', v: resumo.empenhado },
    { r: 'Saldo a empenhar', v: saldo, alerta: saldo != null && saldo < 0 },
    { r: 'Entregue informado', v: resumo.entregue },
    { r: 'Faturado', v: resumo.faturado },
    { r: 'A receber', v: resumo.aberto },
    { r: 'Recebido', v: resumo.recebido },
  ]
  const contrato = c
  function relatorio() {
    const nomesEmpenhos = new Map(empenhos.map(e => [e.id, e.numero]))
    return {
      titulo: `Relatório do contrato ${contrato.numero ?? ''}`.trim(),
      escopo: `Empresa: ${nomeEmpresa(contrato.empresa_id) || 'Não informada'} | Emissão: ${formatarData(hojeBrasilia())} | Todos os registros deste contrato`,
      secoes: [
        { titulo: 'Identificação', linhas: [
          `${TIPOS_CONTRATO[contrato.tipo]} · ${contrato.orgao_nome || 'Órgão não informado'}`,
          contrato.objeto || 'Objeto não informado',
          `Vigência: ${formatarData(contrato.inicio_vigencia)} a ${formatarData(contrato.fim_vigencia)}`,
        ] },
        { titulo: 'Resumo financeiro', linhas: cards.map(k => `${k.r}: ${formatarMoeda(k.v)}`) },
        { titulo: 'Empenhos', linhas: empenhos.map(e => `NE ${e.numero} · ${STATUS_EMPENHO[e.status]} · ${formatarMoeda(e.valor)} · Emissão: ${formatarData(e.data_emissao)} · Entrega prevista: ${formatarData(e.prazo_entrega)}`) },
        { titulo: 'Entregas', linhas: entregas.map(e => `NE ${nomesEmpenhos.get(e.empenho_id ?? '') || '—'} · ${formatarData(e.data_entrega)} · ${e.descricao || 'Entrega'} · ${STATUS_ENTREGA[e.status]} · ${formatarMoeda(e.valor)}`) },
        { titulo: 'Faturas', linhas: faturas.map(f => `NF ${f.numero_nf || 'sem número'} · ${STATUS_FATURA[f.status]} · ${formatarMoeda(f.valor)} · Emissão: ${formatarData(f.data_emissao)} | Vencimento: ${formatarData(f.vencimento)} | Pagamento: ${formatarData(f.data_pagamento)}`) },
      ],
    }
  }

  return (
    <>
      <Link to="/app/contratos" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Contratos</Link>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <BadgeVigencia c={c} />
            <span>{TIPOS_CONTRATO[c.tipo]}{c.numero ? ` · ${c.numero}` : ''}</span>
          </div>
          <h1 className="mt-2 text-xl font-semibold sm:text-2xl">{c.objeto || 'Contrato'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {c.orgao_nome} · {nomeEmpresa(c.empresa_id)}
            {c.inicio_vigencia || c.fim_vigencia ? ` · vigência ${formatarData(c.inicio_vigencia)} a ${formatarData(c.fim_vigencia)}` : ''}
          </p>
          {c.processo_id && <Link to={`/app/processos/${c.processo_id}`} className="mt-1 inline-block text-sm text-primary hover:underline">Ver processo de origem</Link>}
        </div>
        <div className="flex flex-wrap gap-2">
          <RecursoLiberado id="recurso-exportar-contrato-pdf"><BaixarRelatorioContratual nome={`contrato-${c.numero || c.id}`} gerar={relatorio} desabilitado={dados.atualizando || q.isFetching} rotulo="Baixar relatório PDF" /></RecursoLiberado>
          {podeEditar && <>
            <RecursoLiberado id="recurso-editar-contrato"><Button variante="contorno" tamanho="sm" onClick={() => setModal({ tipo: 'editar' })}><Pencil className="h-4 w-4" /> Editar</Button></RecursoLiberado>
            <RecursoLiberado id="recurso-excluir-contrato"><Button
              variante="fantasma"
              tamanho="sm"
              aria-label="Excluir contrato"
              title="Excluir contrato"
              className="text-destructive hover:bg-destructive/10"
              onClick={async () => {
                if (!confirm('Excluir este contrato? Empenhos, entregas, faturas e o prazo de vigência também serão apagados. Esta ação não pode ser desfeita.')) return
                // Faturas apontam para o contrato com "set null": sem apagá-las, ficariam soltas e sumiriam do Financeiro.
                const idsFaturas = faturas.map(f => f.id)
                try { await excluir.mutateAsync(c.id) } catch { return }
                if (idsFaturas.length) {
                  const { error } = await supabase.from('faturas').delete().eq('org_id', c.org_id).in('id', idsFaturas)
                  if (error) toast.error('O contrato foi excluído, mas as faturas dele não puderam ser apagadas.')
                }
                toast.success('Contrato excluído.')
                navigate('/app/contratos')
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button></RecursoLiberado>
          </>}
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((k) => (
          <Card key={k.r} className="p-4">
            <div className="text-xs text-muted-foreground">{k.r}</div>
            <div className={`mt-1 font-semibold tabular-nums ${k.alerta ? 'text-destructive' : ''}`}>{formatarMoeda(k.v)}</div>
          </Card>
        ))}
      </div>

      <Abas<Aba> atual={aba} aoTrocar={setAba} abas={[{ id: 'empenhos', rotulo: 'Empenhos e entregas', contagem: empenhos.length }, { id: 'faturas', rotulo: 'Faturas', contagem: faturas.length }]} />

      {aba === 'empenhos' && (
        <>
          {podeEditar && <div className="mb-3 flex justify-end"><RecursoLiberado id="recurso-registrar-empenho"><Button tamanho="sm" onClick={() => setModal({ tipo: 'empenho' })}><Plus className="h-4 w-4" /> Registrar empenho</Button></RecursoLiberado></div>}
          {empenhos.length === 0 ? (
            <Vazio titulo="Nenhum empenho" texto="Registre cada nota de empenho recebida para controlar entregas e o saldo do contrato." />
          ) : (
            <div className="space-y-3">
              {empenhos.map((e) => {
                const entregasDoEmpenho = entregas.filter((x) => x.empenho_id === e.id)
                const atrasado = e.prazo_entrega && !['entregue', 'cancelado'].includes(e.status) && diasAte(e.prazo_entrega) < 0
                return (
                  <Card key={e.id} className="p-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">NE {e.numero}</div>
                        <div className="text-xs text-muted-foreground">Emitido {formatarData(e.data_emissao)}{e.prazo_entrega ? ` · entregar até ${formatarData(e.prazo_entrega)}` : ''}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums">{formatarMoeda(e.valor)}</span>
                        <Badge cor={e.status === 'entregue' ? 'verde' : e.status === 'cancelado' ? 'neutro' : atrasado ? 'vermelho' : 'azul'}>{atrasado ? 'Entrega atrasada' : STATUS_EMPENHO[e.status]}</Badge>
                        {podeEditar && (
                          <>
                            <RecursoLiberado id="recurso-registrar-entrega"><Button tamanho="sm" variante="contorno" onClick={() => setModal({ tipo: 'entrega', e })}><Truck className="h-3.5 w-3.5" /> Entrega</Button></RecursoLiberado>
                            <RecursoLiberado id="recurso-editar-empenho"><button onClick={() => setModal({ tipo: 'empenho', e })} className="rounded p-1.5 text-muted-foreground hover:bg-muted" aria-label="Editar empenho"><Pencil className="h-4 w-4" /></button></RecursoLiberado>
                            <RecursoLiberado id="recurso-excluir-empenho"><button disabled={exclEmp.isPending} onClick={() => confirm('Excluir este empenho e suas entregas? As faturas ligadas a ele continuam no contrato, sem o vínculo com o empenho.') && exclEmp.mutate(e.id, { onSuccess: () => toast.success('Empenho excluído.') })} className="rounded p-1.5 text-muted-foreground hover:text-destructive" aria-label="Excluir empenho"><Trash2 className="h-4 w-4" /></button></RecursoLiberado>
                          </>
                        )}
                      </div>
                    </div>
                    {entregasDoEmpenho.length > 0 && (
                      <ul className="mt-3 space-y-1 border-t pt-3 text-sm">
                        {entregasDoEmpenho.map((x) => (
                          <li key={x.id} className="flex items-center gap-2 text-muted-foreground">
                            <CheckCircle2 className={`h-4 w-4 shrink-0 ${x.status === 'recusada' ? 'text-destructive' : x.status === 'agendada' ? 'text-muted-foreground' : 'text-success'}`} />
                            <span className="min-w-0 flex-1">{formatarData(x.data_entrega)} · {x.descricao || 'Entrega'} {x.valor != null && `· ${formatarMoeda(x.valor)}`} · {STATUS_ENTREGA[x.status]}</span>
                            {podeEditar && <RecursoLiberado id="recurso-registrar-entrega">
                              <button onClick={() => setModal({ tipo: 'entrega', e, x })} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Editar entrega"><Pencil className="h-3.5 w-3.5" /></button>
                              <button disabled={exclEntrega.isPending} onClick={() => confirm('Excluir esta entrega?') && exclEntrega.mutate(x.id, { onSuccess: () => toast.success('Entrega excluída.') })} className="rounded p-1 text-muted-foreground hover:text-destructive" aria-label="Excluir entrega"><Trash2 className="h-3.5 w-3.5" /></button>
                            </RecursoLiberado>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                )
              })}
            </div>
          )}
        </>
      )}

      {aba === 'faturas' && (
        <>
          {podeEditar && <div className="mb-3 flex justify-end"><RecursoLiberado id="recurso-registrar-fatura"><Button tamanho="sm" onClick={() => setModal({ tipo: 'fatura' })}><Plus className="h-4 w-4" /> Registrar fatura</Button></RecursoLiberado></div>}
          {faturas.length === 0 ? (
            <Vazio titulo="Nenhuma fatura" texto="Registre as notas fiscais emitidas para acompanhar o que já foi pago e o que está atrasado." />
          ) : (
            <Card className="divide-y">
              {faturas.map((f) => (
                <div key={f.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">NF {f.numero_nf || '—'}</div>
                    <div className="text-xs text-muted-foreground">Emitida {formatarData(f.data_emissao)}{f.vencimento ? ` · vence ${formatarData(f.vencimento)}` : ''}{f.data_pagamento ? ` · paga ${formatarData(f.data_pagamento)}` : ''}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums">{formatarMoeda(f.valor)}</span>
                    <BadgeFatura f={f} />
                    {podeEditar && f.status !== 'paga' && f.status !== 'cancelada' && (
                      <RecursoLiberado id="recurso-marcar-fatura-paga"><Button tamanho="sm" variante="contorno" disabled={salvarFat.isPending} onClick={() => salvarFat.mutate({ id: f.id, dados: { status: 'paga', data_pagamento: hojeISO() } }, { onSuccess: () => toast.success('Fatura marcada como paga.') })}>Marcar paga</Button></RecursoLiberado>
                    )}
                    {podeEditar && <RecursoLiberado id="recurso-editar-fatura"><button onClick={() => setModal({ tipo: 'fatura', f })} className="rounded p-1.5 text-muted-foreground hover:bg-muted" aria-label="Editar fatura"><Pencil className="h-4 w-4" /></button>
                      <button disabled={excluirFat.isPending} onClick={() => confirm(`Excluir a fatura ${f.numero_nf ? `NF ${f.numero_nf}` : 'sem número'}?`) && excluirFat.mutate(f.id, { onSuccess: () => toast.success('Fatura excluída.') })} className="rounded p-1.5 text-muted-foreground hover:text-destructive" aria-label="Excluir fatura"><Trash2 className="h-4 w-4" /></button></RecursoLiberado>}
                  </div>
                </div>
              ))}
            </Card>
          )}
        </>
      )}

      <Modal aberto={!!modal && modalPermitido} aoFechar={() => setModal(null)} titulo={modal?.tipo === 'editar' ? 'Editar contrato' : modal?.tipo === 'empenho' ? 'Empenho' : modal?.tipo === 'entrega' ? (modal.x ? 'Editar entrega' : 'Registrar entrega') : 'Fatura'}>
        {modalPermitido && modal?.tipo === 'editar' && <ContratoForm contrato={c} aoSalvar={() => setModal(null)} />}
        {modalPermitido && modal?.tipo === 'empenho' && <EmpenhoForm contrato={c} empenho={modal.e} aoSalvar={() => setModal(null)} />}
        {modalPermitido && modal?.tipo === 'entrega' && <EntregaForm empenho={modal.e} entrega={modal.x} aoSalvar={() => setModal(null)} />}
        {modalPermitido && modal?.tipo === 'fatura' && <FaturaForm contrato={c} empenhos={empenhos} fatura={modal.f} aoSalvar={() => setModal(null)} />}
      </Modal>
    </>
  )
}
