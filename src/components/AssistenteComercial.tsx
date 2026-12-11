import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { formatarMoeda } from '@/lib/format'
import { Aviso, Button, Campo, Card, Input } from '@/components/ui'
import { lerNumeroBR } from '@/lib/numero'

interface Politica { ativo: boolean; franquia_ativa: boolean; pacotes_ativos: boolean; custo_credito_centavos: number | null }
interface Pacote { id: string; nome: string; creditos: number; preco_centavos: number; ativo: boolean }
const dinheiro = (s: string) => Math.round((lerNumeroBR(s) ?? NaN) * 100)

export function AssistenteComercialMaster() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['master-assistente-comercial'], queryFn: async () => {
    const [p, c] = await Promise.all([supabase.from('ia_assistente_politica').select('*').single(), supabase.from('ia_assistente_pacotes').select('*').order('preco_centavos')])
    if (p.error) throw p.error; if (c.error) throw c.error
    return { politica: p.data as Politica, pacotes: c.data as Pacote[] }
  } })
  const consumo = useQuery({ queryKey: ['master-assistente-consumo'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_assistente_consumo'); if (error) throw error
    return data as { org_id: string; org: string; plano: string; franquia: number | null; franquia_usada: number; extras_usados: number; saldo_extra: number; custo_estimado_centavos: number | null; sem_custo_estimado: number; vendas_centavos: number }[]
  }, refetchInterval: 30_000 })
  const mudar = async () => { await qc.invalidateQueries({ queryKey: ['master-assistente-comercial'] }); await qc.invalidateQueries({ queryKey: ['ia-assistente-creditos'] }); await qc.invalidateQueries({ queryKey: ['ia-chaves'] }) }
  return <section className="my-5 space-y-4">
    <h2 className="text-xl font-bold">Liberação e venda do assistente</h2>
    <p className="text-sm">Uma solicitação de conversa, planejamento ou transcrição usa 1 crédito. As ferramentas necessárias para responder fazem parte dessa solicitação. Falhas devolvem o crédito. A chave própria do cliente não consome essa franquia.</p>
    {q.error && <Aviso>{q.error.message}</Aviso>}
    {q.data && <>
      <FormPolitica key={JSON.stringify(q.data.politica)} inicial={q.data.politica} aoSalvar={mudar} />
      <p className="text-sm">Defina os créditos mensais incluídos em <Link className="font-semibold text-primary underline" to="/master/planos">Planos e limites → Assistente com IA do LicitaForce</Link>. Zero bloqueia a franquia; créditos extras pagos são usados após ela acabar. O saldo extra permanece nos meses seguintes.</p>
      <h3 className="font-bold">Pacotes adicionais</h3>
      <p className="text-xs text-muted-foreground">O cliente escolhe o pacote e paga no checkout do Asaas. O saldo é liberado somente pelo pagamento confirmado em produção. Estornos removem os créditos do pacote. Preços abaixo são seus preços de venda, sem cobrança automática aos clientes.</p>
      <div className="grid gap-4 md:grid-cols-2">{q.data.pacotes.map((p) => <FormPacote key={`${p.id}-${JSON.stringify(p)}`} inicial={p} custo={q.data!.politica.custo_credito_centavos} aoSalvar={mudar} />)}<FormPacote key={`novo-${q.data.pacotes.length}`} custo={q.data.politica.custo_credito_centavos} aoSalvar={mudar} /></div>
      <h3 className="font-bold">Consumo do assistente por cliente · mês atual</h3>
      <p className="text-xs text-muted-foreground">Franquia, saldo pago e vendas do assistente ficam separados dos agentes. Custo estimado depende do valor que você informou; vendas e consumo no mês não representam lucro líquido.</p>
      {consumo.error && <Aviso>{consumo.error.message}</Aviso>}
      <div className="grid gap-3 md:grid-cols-2">{consumo.data?.map((c) => <Card key={c.org_id} className="space-y-1 p-4 text-sm"><Link to={`/master/clientes/${c.org_id}`} className="font-bold text-primary">{c.org}</Link><p>Plano: {c.plano}. Franquia: {c.franquia_usada}/{c.franquia ?? 'sem limite'}.</p><p>Extras usados: {c.extras_usados}. Saldo extra: {c.saldo_extra}.</p><p>Vendas confirmadas no mês, sem estornos: {formatarMoeda(c.vendas_centavos / 100)}.</p><p>Custo estimado de uso: {c.custo_estimado_centavos == null ? 'não informado' : formatarMoeda(c.custo_estimado_centavos / 100)}{c.sem_custo_estimado ? ` · ${c.sem_custo_estimado} chamada(s) sem estimativa` : ''}.</p></Card>)}</div>
    </>}
  </section>
}

function FormPolitica({ inicial, aoSalvar }: { inicial: Politica; aoSalvar: () => Promise<void> }) {
  const [p, setP] = useState(inicial)
  const [custo, setCusto] = useState(inicial.custo_credito_centavos == null ? '' : String(inicial.custo_credito_centavos / 100))
  const [ocupado, setOcupado] = useState(false)
  async function enviar(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      const v = custo.trim() ? (lerNumeroBR(custo) ?? NaN) * 100 : null
      if (v != null && (!Number.isFinite(v) || v < 0)) throw new Error('Custo estimado inválido.')
      const { error } = await supabase.from('ia_assistente_politica').update({ ...p, custo_credito_centavos: v, updated_at: new Date().toISOString() }).eq('id', true)
      if (error) throw error; await aoSalvar(); toast.success('Condições do assistente atualizadas.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.') } finally { setOcupado(false) }
  }
  return <Card className="p-4"><form onSubmit={enviar} className="space-y-3">
    {([['ativo', 'Permitir que clientes usem a IA fornecida pelo LicitaForce'], ['franquia_ativa', 'Liberar a franquia incluída nos planos'], ['pacotes_ativos', 'Permitir a compra de pacotes adicionais']] as const).map(([k, t]) => <label key={k} className="flex gap-2 text-sm font-semibold"><input type="checkbox" checked={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.checked })} className="accent-primary" />{t}</label>)}
    <p className="text-xs text-muted-foreground">Desligar a venda impede novas compras e preserva o saldo já pago. Desligar o uso suspende as chamadas com suas chaves; a chave própria do cliente continua disponível.</p>
    <Campo rotulo="Custo estimado por crédito em R$ (opcional)" htmlFor="custo-credito"><Input id="custo-credito" inputMode="decimal" value={custo} onChange={(e) => setCusto(e.target.value)} /></Campo>
    <p className="text-xs text-muted-foreground">Use o custo médio dos modelos que você liberar, incluindo câmbio. A projeção dos pacotes não representa lucro líquido nem custo real medido: tamanho das mensagens, voz, modelos, impostos e tarifas alteram a margem.</p>
    <Button type="submit" carregando={ocupado}>Salvar condições comerciais</Button>
  </form></Card>
}

function FormPacote({ inicial, custo, aoSalvar }: { inicial?: Pacote; custo: number | null; aoSalvar: () => Promise<void> }) {
  const [nome, setNome] = useState(inicial?.nome ?? '')
  const [creditos, setCreditos] = useState(String(inicial?.creditos ?? ''))
  const [preco, setPreco] = useState(inicial ? String(inicial.preco_centavos / 100) : '')
  const [ativo, setAtivo] = useState(inicial?.ativo ?? false)
  const [ocupado, setOcupado] = useState(false)
  const valor = dinheiro(preco), previsto = custo == null ? null : Number(creditos) * custo
  async function enviar(e: FormEvent) {
    e.preventDefault(); setOcupado(true)
    try {
      if (!Number.isInteger(Number(creditos)) || Number(creditos) < 1 || !Number.isFinite(valor) || valor < 100) throw new Error('Informe créditos inteiros e preço de pelo menos R$ 1,00.')
      const dados = { nome: nome.trim(), creditos: Number(creditos), preco_centavos: valor, ativo, updated_at: new Date().toISOString() }
      const r = inicial ? await supabase.from('ia_assistente_pacotes').update(dados).eq('id', inicial.id) : await supabase.from('ia_assistente_pacotes').insert(dados)
      if (r.error) throw r.error; await aoSalvar(); toast.success('Pacote salvo.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o pacote.') } finally { setOcupado(false) }
  }
  return <Card className="p-4"><form onSubmit={enviar} className="space-y-3"><h4 className="font-bold">{inicial ? 'Editar pacote' : 'Novo pacote'}</h4>
    <label className="block text-sm">Nome<Input required minLength={3} maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} /></label>
    <label className="block text-sm">Créditos<Input required type="number" min={1} max={1000000} step={1} value={creditos} onChange={(e) => setCreditos(e.target.value)} /></label>
    <label className="block text-sm">Preço de venda em R$<Input required inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} /></label>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} className="accent-primary" />Oferecer este pacote aos clientes</label>
    {previsto != null && valor > 0 && Number(creditos) > 0 && <p className={`text-sm ${valor <= previsto ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>Custo previsto: {formatarMoeda(previsto / 100)}. Sobra antes de tarifas e impostos: {formatarMoeda((valor - previsto) / 100)} ({Math.round((valor - previsto) * 100 / valor)}%).</p>}
    <Button type="submit" carregando={ocupado}>Salvar pacote</Button>
  </form></Card>
}

export function CreditosAssistente({ org, podeAdministrar }: { org: string; podeAdministrar: boolean }) {
  const [ocupado, setOcupado] = useState('')
  const [checkout, setCheckout] = useState('')
  const q = useQuery({ queryKey: ['ia-assistente-creditos', org], queryFn: async () => {
    const { data, error } = await supabase.rpc('ia_assistente_resumo', { p_org: org }); if (error) throw error
    return data as { ativo: boolean; franquia_ativa: boolean; pacotes_ativos: boolean; limite_mensal: number | null; usadas: number; saldo_extra: number; pacotes: Pacote[] }
  }, refetchInterval: 30_000 })
  async function comprar(p: Pacote) {
    setOcupado(p.id)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch('/api/pagamentos', { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'comprar_creditos_ia', org, pacote: p.id }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error ?? 'Não foi possível abrir o pagamento.')
      if (!/^https:\/\//.test(j.url ?? '')) throw new Error('Link de pagamento inválido.')
      setCheckout(j.url)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Falha ao abrir pagamento.') } finally { setOcupado('') }
  }
  if (!q.data?.ativo) return null
  const u = q.data
  return <Card className="my-4 space-y-3 p-4"><h3 className="font-bold">Assistente fornecido pelo LicitaForce</h3>
    <p className="text-sm">Franquia do plano: {u.usadas} / {u.limite_mensal ?? 'sem limite'} créditos neste mês. Saldo extra: {u.saldo_extra} créditos.</p>
    <p className="text-xs text-muted-foreground">1 crédito por conversa enviada, planejamento ou transcrição. O áudio e a resposta são solicitações separadas. Falhas devolvem créditos. O saldo extra pago não expira na virada do mês. Sua chave própria não usa estes créditos.</p>
    {podeAdministrar && u.pacotes.map((p) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"><span className="text-sm font-semibold">{p.nome} · {p.creditos} créditos · {formatarMoeda(p.preco_centavos / 100)}</span><Button tamanho="sm" carregando={ocupado === p.id} disabled={!!ocupado} onClick={() => comprar(p)}>Comprar pacote</Button></div>)}
    {checkout && <a href={checkout} target="_blank" rel="noopener noreferrer" className="inline-block font-bold text-primary underline">Abrir pagamento seguro →</a>}
    {checkout && <p className="text-xs">Os créditos serão liberados após a confirmação do pagamento. <button className="underline" onClick={() => q.refetch()}>Atualizar saldo</button></p>}
  </Card>
}
