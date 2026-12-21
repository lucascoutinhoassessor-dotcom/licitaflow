import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ListChecks, Plus, Sparkles, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Aviso, Badge, Button, Campo, Card, Carregando, Input, Modal, Select, Textarea, Vazio } from '@/components/ui'
import { BadgePrazo } from '@/components/Situacoes'
import { TextoIA } from '@/components/TextoIA'
import { ProgressoTarefas } from '@/components/ProgressoTarefas'
import { useLista, useSalvar } from '@/hooks/useDados'
import { useMinhaIA } from '@/hooks/useMinhaIA'
import { TIPOS_PRAZO } from '@/lib/dominio'
import { formatarDataHora } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import { chaveTituloTarefa, doCampoData, paraCampoData, sugestoesPadrao, type SugestaoTarefa } from '@/lib/tarefasModelo'
import { useOrg } from '@/providers/OrgProvider'
import type { Prazo, Processo, Tarefa } from '@/types/db'

export function NovaTarefa({ processoId, aoSalvar }: { processoId?: string; aoSalvar: (tarefa: Tarefa) => void }) {
  const { salvar } = useSalvar('tarefas')
  const [titulo, setTitulo] = useState('')
  const [descricao, setDescricao] = useState('')
  const [vencimento, setVencimento] = useState('')
  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (!titulo.trim()) return
    try {
      const tarefa = await salvar.mutateAsync({ dados: { processo_id: processoId, titulo: titulo.trim(), descricao: descricao.trim(), vencimento: doCampoData(vencimento) } })
      toast.success('Tarefa criada.')
      aoSalvar(tarefa as Tarefa)
    } catch { /* useSalvar apresenta o erro e mantém o formulário aberto. */ }
  }
  return (
    <form onSubmit={enviar} className="space-y-4">
      <Campo rotulo="O que fazer" htmlFor="t-titulo"><Input id="t-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: pedir atestado de capacidade técnica" autoFocus /></Campo>
      <Campo rotulo="Detalhes (opcional)" htmlFor="t-desc"><Textarea id="t-desc" rows={3} value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
      <Campo rotulo="Até quando (opcional)" htmlFor="t-venc"><Input id="t-venc" type="datetime-local" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
      <div className="flex justify-end"><Button type="submit" carregando={salvar.isPending}>Criar tarefa</Button></div>
    </form>
  )
}

/** Revisão da lista (checklist pronta ou plano da IA): marcar, ajustar título e data, e criar de uma vez. */
function EscolherSugestoes({ processo, inicial, nota, aoTerminar }: { processo: Processo; inicial: SugestaoTarefa[]; nota?: string; aoTerminar: () => void }) {
  const { org } = useOrg()
  const qc = useQueryClient()
  const [lista, setLista] = useState(inicial)
  const [salvarNota, setSalvarNota] = useState(false)
  const [criando, setCriando] = useState(false)
  const emAndamento = useRef(false)
  const marcadas = lista.filter((s) => s.marcada && s.titulo.trim())
  const mudar = (i: number, m: Partial<SugestaoTarefa>) => setLista((l) => l.map((s, j) => (j === i ? { ...s, ...m } : s)))

  async function criar() {
    if (!org || emAndamento.current || (!marcadas.length && !salvarNota)) return
    emAndamento.current = true
    setCriando(true)
    try {
      let aprovadas = marcadas
      if (marcadas.length) {
        // A revisão pode ficar aberta enquanto outra aba grava tarefas ou prazos.
        // Releia pelo login atual e não grave se não for possível conferir os dados.
        const recuperacao = marcadas.some(s => s.origem === 'modelo')
        const [tarefasAtuais, prazosAtuais] = await Promise.all([
          supabase.from('tarefas').select('titulo', { count: 'exact' }).eq('org_id', org.id).eq('processo_id', processo.id),
          supabase.from('prazos').select('titulo', { count: 'exact' }).eq('org_id', org.id).eq('processo_id', processo.id),
        ])
        for (const resultado of [tarefasAtuais, prazosAtuais]) {
          if (resultado.error || !resultado.data || resultado.count !== resultado.data.length) {
            throw new Error('Não foi possível conferir as tarefas e os prazos atuais. Nenhuma sugestão foi criada. Tente novamente.')
          }
        }
        if (recuperacao && tarefasAtuais.data?.length) {
          await qc.invalidateQueries({ queryKey: ['tarefas'] })
          toast.info('O processo já tem tarefas. O checklist não foi recriado.')
          aoTerminar()
          return
        }
        const existentes = new Set([...(tarefasAtuais.data ?? []), ...(prazosAtuais.data ?? [])].map(x => chaveTituloTarefa(x.titulo)))
        aprovadas = marcadas.filter(s => {
          const chave = chaveTituloTarefa(s.titulo.trim())
          if (!chave || existentes.has(chave)) return false
          existentes.add(chave)
          return true
        })
        if (aprovadas.length !== marcadas.length) toast.info('Sugestões com títulos já cadastrados ou repetidos não serão criadas.')
        if (!aprovadas.length && !salvarNota) { aoTerminar(); return }
      }
      const tarefas = aprovadas.filter((s) => s.tipo === 'tarefa' || !s.quando).map((s) => ({
        org_id: org.id, processo_id: processo.id, titulo: s.titulo.trim().slice(0, 300), descricao: s.descricao?.trim() || null, vencimento: s.quando,
      }))
      const prazos = aprovadas.filter((s) => s.tipo === 'prazo' && s.quando).map((s) => ({
        org_id: org.id, processo_id: processo.id, empresa_id: processo.empresa_id, tipo: s.tipoPrazo ?? 'outro',
        titulo: s.titulo.trim().slice(0, 300), data_hora: s.quando, origem: s.origem === 'ia' ? 'agente' : 'sistema',
      }))
      if (tarefas.length) { const { error } = await supabase.from('tarefas').insert(tarefas); if (error) throw error }
      if (prazos.length) { const { error } = await supabase.from('prazos').insert(prazos); if (error) throw error }
      if (salvarNota && nota) {
        const { error } = await supabase.from('processo_eventos').insert({ org_id: org.id, processo_id: processo.id, tipo: 'nota', titulo: 'Plano da IA', descricao: nota, origem: 'agente' })
        if (error) throw error
      }
      for (const t of ['tarefas', 'prazos', 'processo_eventos', 'contagem']) qc.invalidateQueries({ queryKey: [t] })
      const partes = [tarefas.length && `${tarefas.length} tarefa${tarefas.length > 1 ? 's' : ''}`, prazos.length && `${prazos.length} prazo${prazos.length > 1 ? 's' : ''}`, salvarNota && nota && 'a anotação no histórico'].filter(Boolean)
      toast.success(`Criado: ${partes.join(', ')}.`)
      aoTerminar()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível criar agora.')
    } finally { emAndamento.current = false; setCriando(false) }
  }

  return (
    <div className="space-y-4">
      {nota && (
        <div className="rounded-lg border bg-muted/30 p-4">
          <div className="max-h-64 overflow-y-auto"><TextoIA texto={nota} /></div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={salvarNota} onChange={(e) => setSalvarNota(e.target.checked)} className="h-4 w-4 accent-primary" />
            Salvar esta anotação no histórico do processo
          </label>
        </div>
      )}
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma tarefa adicional sugerida.</p>
      ) : (
        <div className="divide-y rounded-lg border">
          {lista.map((s, i) => (
            <div key={`${s.chave}-${i}`} className={`flex gap-3 p-3 ${s.marcada ? '' : 'opacity-60'}`}>
              <input type="checkbox" checked={s.marcada} onChange={(e) => mudar(i, { marcada: e.target.checked })} className="mt-2.5 h-4 w-4 shrink-0 accent-primary" aria-label={`Criar: ${s.titulo}`} />
              <div className="min-w-0 flex-1 space-y-2">
                <Input value={s.titulo} onChange={(e) => mudar(i, { titulo: e.target.value })} className="h-9" aria-label="Título" />
                {s.descricao && <p className="text-xs text-muted-foreground">{s.descricao}</p>}
                {s.fonte ? <blockquote className="border-l-2 pl-2 text-xs text-muted-foreground"><strong>Fonte no edital{s.fonte.documento ? ' – ' + s.fonte.documento : ''}{s.fonte.pagina ? ', p. ' + s.fonte.pagina : ''}</strong><p>“{s.fonte.texto}”</p></blockquote> : s.origem === 'ia' && <p className="text-xs text-muted-foreground">Sem trecho conferido. Confirme a exigência no edital antes de criar.</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <Badge cor={s.tipo === 'prazo' ? 'amarelo' : 'azul'}>{s.tipo === 'prazo' ? `Prazo · ${TIPOS_PRAZO[s.tipoPrazo ?? 'outro']}` : 'Tarefa'}</Badge>
                  <Input type="datetime-local" value={paraCampoData(s.quando)} onChange={(e) => mudar(i, { quando: doCampoData(e.target.value) })} className="h-8 w-auto text-xs" aria-label="Data" />
                  {s.tipo === 'prazo' && !s.quando && <span className="text-xs text-muted-foreground">sem data vira tarefa</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-xs text-muted-foreground">Prazos entram na Agenda e geram alertas; tarefas ficam neste processo.</span>
        <Button onClick={criar} carregando={criando} disabled={!marcadas.length && !salvarNota}>
          Criar {marcadas.length ? `${marcadas.length} ${marcadas.length > 1 ? 'itens' : 'item'}` : 'anotação'}
        </Button>
      </div>
    </div>
  )
}

export function TarefasProcesso({ processo, podeEditar }: { processo: Processo; podeEditar: boolean }) {
  const { org } = useOrg()
  const ia = useMinhaIA()
  const q = useLista<Tarefa>('tarefas', { porEmpresa: false, chave: ['proc', processo.id], filtro: (x) => x.eq('processo_id', processo.id), ordem: ['created_at', true] })
  const prazos = useLista<Prazo>('prazos', { porEmpresa: false, chave: ['proc', processo.id], filtro: (x) => x.eq('processo_id', processo.id), ordem: ['data_hora', true] })
  const { salvar, excluir } = useSalvar('tarefas')
  const [nova, setNova] = useState(false)
  const [detalhe, setDetalhe] = useState<Tarefa | null>(null)
  const [params, setParams] = useSearchParams()
  const tarefaId = params.get('tarefa')
  useEffect(() => {
    if (tarefaId && q.data) setDetalhe(q.data.find((t) => t.id === tarefaId) ?? null)
  }, [tarefaId, q.data])
  const fecharDetalhe = () => { setDetalhe(null); if (tarefaId) { const p = new URLSearchParams(params); p.delete('tarefa'); setParams(p, { replace: true }) } }
  const [revisao, setRevisao] = useState<{ titulo: string; lista: SugestaoTarefa[]; nota?: string } | null>(null)
  const [planejando, setPlanejando] = useState(false)

  const existentes = () => [...(q.data ?? []).map((t) => t.titulo), ...(prazos.data ?? []).map((p) => p.titulo)]

  const tarefasVazias = q.isSuccess && !q.isFetching && q.data.length === 0
  const podeRecuperar = podeEditar && tarefasVazias && prazos.isSuccess && !prazos.isFetching

  function abrirChecklist() {
    if (!podeRecuperar) return
    setRevisao({ titulo: 'Revisar checklist padrão', lista: sugestoesPadrao(processo.data_abertura, existentes(), new Date(), processo.modalidade) })
  }

  async function planejarComIA() {
    if (!org) return
    setPlanejando(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=chat&org=${org.id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'planejar', processo_id: processo.id }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? 'A IA não respondeu agora. Tente de novo.')
      const lista: SugestaoTarefa[] = (corpo.tarefas ?? []).map((t: Omit<SugestaoTarefa, 'chave' | 'marcada' | 'origem'>, i: number) => ({
        ...t, chave: `ia-${i}`, origem: 'ia' as const, marcada: false,
      }))
      if (!corpo.leu_edital) toast.info('O edital ainda não foi lido pelo Leitor de editais; a IA usou o objeto e os itens.')
      setRevisao({ titulo: 'Revisar complementos sugeridos pela IA', lista, nota: corpo.nota || undefined })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'A IA não respondeu agora.')
    } finally { setPlanejando(false) }
  }

  if (q.isLoading) return <Carregando />
  if (q.isError && !q.data?.length) return <Aviso>Não foi possível carregar as tarefas. Atualize a página para tentar novamente.</Aviso>
  const abertas = (q.data ?? []).filter((t) => t.status !== 'concluida')
  const feitas = (q.data ?? []).filter((t) => t.status === 'concluida')
  const ordenadas = [...abertas.sort((a, b) => (a.vencimento ?? '9').localeCompare(b.vencimento ?? '9')), ...feitas]

  return (
    <>
      <ProgressoTarefas tarefas={q.data ?? []} />
      {podeEditar && (
        <div className="mb-3 flex flex-wrap justify-end gap-2">
          <Button
            tamanho="sm" variante="contorno" onClick={planejarComIA} carregando={planejando} disabled={!ia}
            title={ia ? 'Sua IA lê o processo e o edital e sugere complementos para você aprovar' : 'Ligue a sua IA (Claude, Gemini ou ChatGPT) no robô para usar'}
          >
            <Sparkles className="h-4 w-4" /> {planejando ? 'Gerando sugestões…' : 'Complementar com IA'}
          </Button>
          <Button tamanho="sm" onClick={() => setNova(true)}><Plus className="h-4 w-4" /> Nova tarefa</Button>
        </div>
      )}
      {podeEditar && !ia && tarefasVazias && (
        <p className="mb-3 text-right text-xs text-muted-foreground">Para complementar com IA, ligue a sua IA no robô do canto da tela.</p>
      )}
      {ordenadas.length === 0 ? (
        tarefasVazias ? (
          <Vazio icone={ListChecks} titulo="Nenhuma tarefa" texto={podeRecuperar ? 'Se este processo ficou sem tarefas, revise o checklist padrão e confirme o que quer incluir.' : 'Este processo ainda não tem tarefas cadastradas.'}
            acao={podeRecuperar && <Button tamanho="sm" variante="contorno" onClick={abrirChecklist}><ListChecks className="h-4 w-4" /> Revisar checklist padrão</Button>} />
        ) : <Carregando />
      ) : (
        <Card className="divide-y divide-border overflow-hidden border-primary/30">
          {ordenadas.map((t) => {
            const feita = t.status === 'concluida'
            const atrasada = !feita && !!t.vencimento && new Date(t.vencimento).getTime() < Date.now()
            return (
              <div key={t.id} className={`flex flex-wrap items-start gap-3 border-l-4 p-4 ${feita ? 'border-l-emerald-500 bg-emerald-500/5' : atrasada ? 'border-l-red-500 bg-red-500/10' : 'border-l-primary bg-primary/5'}`}>
                <button
                  role="checkbox"
                  aria-checked={feita}
                  disabled={!podeEditar || salvar.isPending}
                  onClick={() => salvar.mutate({ id: t.id, dados: { status: feita ? 'aberta' : 'concluida' } })}
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${feita ? 'border-success bg-success text-white' : 'border-primary bg-background hover:bg-primary/15'}`}
                  aria-label={feita ? 'Reabrir tarefa' : 'Concluir tarefa'}
                >
                  {feita && <Check className="h-3.5 w-3.5" />}
                </button>
                <div className="min-w-0 flex-1 basis-40">
                  <button type="button" onClick={() => setDetalhe(t)} className={`break-words text-left text-base font-bold leading-snug underline-offset-4 hover:text-primary hover:underline ${feita ? 'text-foreground/75 line-through' : 'text-foreground'}`} aria-label={`Abrir tarefa: ${t.titulo}`}>{t.titulo}</button>
                  <p className={`mt-1 text-xs font-bold ${feita ? 'text-emerald-700 dark:text-emerald-400' : atrasada ? 'text-red-700 dark:text-red-400' : 'text-primary'}`}>{feita ? 'CONCLUÍDA' : atrasada ? 'ATRASADA' : t.status === 'em_andamento' ? 'EM ANDAMENTO' : 'PENDENTE'}</p>
                  {t.descricao && !feita && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{t.descricao}</p>}
                  {t.vencimento && <div className="mt-2 text-sm font-semibold text-foreground">Até {formatarDataHora(t.vencimento)}</div>}
                  <button type="button" onClick={() => setDetalhe(t)} className="mt-2 text-sm font-semibold text-primary">Abrir detalhes →</button>
                </div>
                {t.vencimento && <BadgePrazo dataHora={t.vencimento} concluido={feita} />}
                {podeEditar && <button onClick={() => confirm('Excluir esta tarefa?') && excluir.mutate(t.id)} className="rounded p-1.5 text-muted-foreground hover:text-destructive" aria-label="Excluir tarefa"><Trash2 className="h-4 w-4" /></button>}
              </div>
            )
          })}
        </Card>
      )}
      <Modal aberto={nova} aoFechar={() => setNova(false)} titulo="Nova tarefa">
        <NovaTarefa processoId={processo.id} aoSalvar={(t) => { setNova(false); setDetalhe(t) }} />
      </Modal>
      <Modal aberto={!!detalhe} aoFechar={fecharDetalhe} titulo="Detalhes da tarefa">
        {detalhe && <DetalheTarefa key={detalhe.id} tarefa={detalhe} podeEditar={podeEditar} aoSalvar={fecharDetalhe} />}
      </Modal>
      <Modal aberto={!!revisao} aoFechar={() => setRevisao(null)} titulo={revisao?.titulo ?? ''} largo>
        {revisao && <EscolherSugestoes processo={processo} inicial={revisao.lista} nota={revisao.nota} aoTerminar={() => setRevisao(null)} />}
      </Modal>
    </>
  )
}

export function DetalheTarefa({ tarefa, podeEditar, aoSalvar }: { tarefa: Tarefa; podeEditar: boolean; aoSalvar: () => void }) {
  const { salvar } = useSalvar('tarefas')
  const [titulo, setTitulo] = useState(tarefa.titulo)
  const [descricao, setDescricao] = useState(tarefa.descricao ?? '')
  const [vencimento, setVencimento] = useState(paraCampoData(tarefa.vencimento))
  const [status, setStatus] = useState(tarefa.status)
  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (!podeEditar || !titulo.trim()) return
    try {
      await salvar.mutateAsync({ id: tarefa.id, dados: { titulo: titulo.trim(), descricao: descricao.trim(), vencimento: doCampoData(vencimento), status } })
      toast.success('Tarefa atualizada.'); aoSalvar()
    } catch { /* useSalvar exibe o erro */ }
  }
  return <form onSubmit={enviar} className="space-y-4">
    <Campo rotulo="Tarefa" htmlFor="detalhe-titulo"><Input id="detalhe-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} required disabled={!podeEditar} className="font-bold" /></Campo>
    <Campo rotulo="Detalhes" htmlFor="detalhe-descricao"><Textarea id="detalhe-descricao" value={descricao} onChange={(e) => setDescricao(e.target.value)} rows={6} disabled={!podeEditar} /></Campo>
    <Campo rotulo="Prazo" htmlFor="detalhe-vencimento"><Input id="detalhe-vencimento" type="datetime-local" value={vencimento} onChange={(e) => setVencimento(e.target.value)} disabled={!podeEditar} /></Campo>
    <Campo rotulo="Situação" htmlFor="detalhe-status"><Select id="detalhe-status" value={status} onChange={(e) => setStatus(e.target.value as Tarefa['status'])} disabled={!podeEditar}><option value="aberta">Pendente</option><option value="em_andamento">Em andamento</option><option value="concluida">Concluída</option></Select></Campo>
    {podeEditar && <Button type="submit" carregando={salvar.isPending}>Salvar tarefa</Button>}
  </form>
}
