import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card } from '@/components/ui'
import { TextoIA } from '@/components/TextoIA'
import { useLista } from '@/hooks/useDados'
import { useMinhaIA } from '@/hooks/useMinhaIA'
import { useOrg } from '@/providers/OrgProvider'
import { acompanhamentoTarefas } from '@/lib/acompanhamentoTarefas'
import { formatarDataHora } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { Prazo, Processo, Tarefa } from '@/types/db'

interface Analise { nota: string; em: string; assinatura: string; leuEdital: boolean }
export function AcompanharOportunidade({ processo: p }: { processo: Processo }) {
  const { org, podeEditar } = useOrg()
  const ia = useMinhaIA()
  const temIA = !!ia
  const qc = useQueryClient()
  const tarefas = useLista<Tarefa>('tarefas', { porEmpresa: false, chave: ['proc', p.id], filtro: (q) => q.eq('processo_id', p.id), ordem: ['created_at', true], refetchInterval: 30_000 })
  const prazos = useLista<Prazo>('prazos', { porEmpresa: false, chave: ['proc', p.id], filtro: (q) => q.eq('processo_id', p.id), ordem: ['data_hora', true], refetchInterval: 30_000 })
  const chave = `lf-acompanhamento:${org?.id}:${p.id}`
  const [automatico, setAutomatico] = useState(() => { try { return localStorage.getItem(`${chave}:auto`) === '1' } catch { return false } })
  const [analise, setAnalise] = useState<Analise | null>(() => { try { return JSON.parse(localStorage.getItem(chave) ?? 'null') } catch { return null } })
  const [agora, setAgora] = useState(Date.now())
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const emCurso = useRef(false), tentadas = useRef(new Set<string>())
  useEffect(() => { const t = window.setInterval(() => setAgora(Date.now()), 60_000); return () => window.clearInterval(t) }, [])
  const r = acompanhamentoTarefas(p, tarefas.data ?? [], prazos.data ?? [], agora)
  const assinatura = JSON.stringify([p.id, p.numero, p.objeto, p.data_abertura, p.data_limite_proposta, p.pncp_controle, ia?.provedor, ia?.modelo,
    tarefas.data?.map((t) => [t.id, t.titulo, t.descricao, t.status, t.vencimento]), prazos.data?.map((p) => [p.id, p.titulo, p.data_hora, p.concluido]),
    r.atrasadas.map((d) => [d.titulo, d.quando]), new Date(agora).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
  ])
  const analisarRef = useRef<(forcar?: boolean) => Promise<void>>(async () => {})
  analisarRef.current = async (forcar = false) => {
    if (!org || !ia || !podeEditar || emCurso.current || !tarefas.data || !prazos.data) return
    if (!forcar && (analise?.assinatura === assinatura || tentadas.current.has(assinatura))) return
    tentadas.current.add(assinatura); emCurso.current = true; setOcupado(true); setErro('')
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const resposta = await fetch(`/api/agentes?agente=chat&org=${org.id}`, { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'acompanhar', processo_id: p.id }) })
      const j = await resposta.json().catch(() => null)
      if (!resposta.ok || !j?.nota) throw new Error(j?.error ?? 'Não foi possível analisar a preparação.')
      const a: Analise = { nota: j.nota, em: new Date().toISOString(), assinatura, leuEdital: !!j.leu_edital }
      setAnalise(a); try { localStorage.setItem(chave, JSON.stringify(a)) } catch { /* histórico local opcional */ }
      for (const k of ['ia-chaves', 'ia-assistente-creditos']) void qc.invalidateQueries({ queryKey: [k] })
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falha na análise.') } finally { emCurso.current = false; setOcupado(false) }
  }
  useEffect(() => {
    if (!automatico || !temIA || tarefas.isLoading || prazos.isLoading || tarefas.error || prazos.error) return
    const t = window.setTimeout(() => { void analisarRef.current() }, 2500)
    return () => window.clearTimeout(t)
  }, [automatico, assinatura, temIA, tarefas.isLoading, prazos.isLoading, tarefas.error, prazos.error, ocupado])
  function alternar(v: boolean) { setAutomatico(v); try { localStorage.setItem(`${chave}:auto`, v ? '1' : '0') } catch { /* preferência local opcional */ } }
  return <Card className="mb-4 space-y-3 p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold">Preparação desta oportunidade</h2><p className="mt-1 text-sm text-muted-foreground">{r.concluidas} tarefa(s) concluída(s) · {r.abertas} pendente(s){r.semPrazo ? ` · ${r.semPrazo} sem prazo definido` : ''}.</p></div>{podeEditar && <Button tamanho="sm" variante="contorno" disabled={!ia || !!tarefas.error || !!prazos.error || tarefas.isLoading || prazos.isLoading} carregando={ocupado} onClick={() => analisarRef.current(true)}>Analisar preparação com IA</Button>}</div>
    {(tarefas.error || prazos.error) ? <p className="text-sm text-destructive">Não foi possível conferir todas as tarefas e datas. Atualize a página antes de usar a avaliação.</p> : <>
      {r.atrasadas.length > 0 && <p className="rounded-lg bg-red-500/10 p-3 text-sm font-semibold text-red-700 dark:text-red-300">{r.atrasadas.length} data(s) já passaram: {r.atrasadas.slice(0, 3).map((d) => `${d.titulo} (${formatarDataHora(d.quando)})`).join('; ')}.</p>}
      {r.proximas.length > 0 && <p className="rounded-lg bg-amber-500/10 p-3 text-sm font-semibold text-amber-800 dark:text-amber-300">Nas próximas 24 horas: {r.proximas.slice(0, 3).map((d) => `${d.titulo} (${formatarDataHora(d.quando)})`).join('; ')}.</p>}
      {!r.atrasadas.length && !r.proximas.length && <p className="text-sm">Nenhuma data vencida ou prevista para as próximas 24 horas nos registros consultados.</p>}
    </>}
    {podeEditar && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-primary" disabled={!ia} checked={automatico} onChange={(e) => alternar(e.target.checked)} />Reavaliar com minha IA quando tarefas ou datas mudarem, enquanto esta oportunidade estiver aberta neste aparelho.</label>}
    <p className="text-xs text-muted-foreground">As datas são conferidas automaticamente a cada minuto; os dados da equipe são atualizados a cada 30 segundos. A análise com IA usa sua conexão do robô{ia?.origem === 'plataforma' ? ' e consome 1 crédito por nova avaliação' : ' e pode gerar custo no seu provedor'}. O check registra o trabalho informado pela equipe; não comprova atendimento às exigências do edital.</p>
    {!ia && <p className="text-xs font-semibold text-primary">Conecte a IA no robô para cruzar o progresso com os dados do processo e a leitura do edital.</p>}
    {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
    {analise && <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-semibold">Última análise · {formatarDataHora(analise.em)}{analise.assinatura !== assinatura ? ' · dados alterados desde a análise' : ''}</summary>{!analise.leuEdital && <p className="my-2 text-xs font-semibold text-amber-700 dark:text-amber-300">Avaliação parcial: o edital ainda não foi lido pelo Leitor.</p>}<div className="mt-3"><TextoIA texto={analise.nota} /></div></details>}
  </Card>
}
