import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, DownloadCloud, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card, Carregando, Input, Select, Vazio } from '@/components/ui'
import { useLista, useSalvar } from '@/hooks/useDados'
import { ETAPAS, ETAPAS_ATIVAS, ETAPAS_FINAIS, type Etapa } from '@/lib/dominio'
import { formatarDataHora } from '@/lib/format'
import { buscarCompra, partesControle, preencherProcesso, resumoPreenchimento } from '@/lib/importarOportunidade'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type { Processo, ProcessoColuna } from '@/types/db'

export interface Tarefa {
  id: string
  processo_id: string | null
  titulo: string
  descricao: string | null
  status: 'aberta' | 'em_andamento' | 'concluida'
  vencimento: string | null
  created_at: string
}

/** Lista de tarefas do processo: as de preparação vêm do edital ao importar; a equipe acrescenta as suas. */
export function Tarefas({ processoId, podeEditar }: { processoId: string; podeEditar: boolean }) {
  const q = useLista<Tarefa>('tarefas', { porEmpresa: false, chave: ['proc', processoId], filtro: (x) => x.eq('processo_id', processoId), ordem: ['vencimento', true] })
  const { salvar, excluir } = useSalvar('tarefas')
  const [titulo, setTitulo] = useState('')
  const [vencimento, setVencimento] = useState('')

  async function adicionar(e: FormEvent) {
    e.preventDefault()
    if (!titulo.trim()) return
    await salvar.mutateAsync({ dados: { processo_id: processoId, titulo: titulo.trim(), vencimento: vencimento ? new Date(`${vencimento}T18:00:00-03:00`).toISOString() : null } })
    setTitulo(''); setVencimento('')
  }

  if (q.isLoading) return <Carregando />
  const lista = q.data ?? []
  const feitas = lista.filter((t) => t.status === 'concluida').length
  return (
    <>
      {podeEditar && (
        <form onSubmit={adicionar} className="mb-4 flex flex-col gap-2 sm:flex-row">
          <Input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Nova tarefa (ex.: pedir amostra ao fornecedor)" maxLength={200} aria-label="Nova tarefa" />
          <Input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} className="sm:w-44" aria-label="Vencimento" />
          <Button type="submit" carregando={salvar.isPending}><Plus className="h-4 w-4" /> Adicionar</Button>
        </form>
      )}
      {lista.length === 0 ? (
        <Vazio titulo="Nenhuma tarefa" texto="Processos vindos de Oportunidades já chegam com as tarefas de preparação. Acrescente as suas acima." />
      ) : (
        <>
          <p className="mb-2 text-sm text-muted-foreground">{feitas} de {lista.length} concluídas</p>
          <Card className="divide-y">
            {lista.map((t) => {
              const feita = t.status === 'concluida'
              const atrasada = !feita && t.vencimento && new Date(t.vencimento) < new Date()
              return (
                <div key={t.id} className="flex items-start gap-3 p-4">
                  <button
                    disabled={!podeEditar}
                    onClick={() => salvar.mutate({ id: t.id, dados: { status: feita ? 'aberta' : 'concluida' } })}
                    className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border', feita ? 'border-success bg-success text-white' : 'border-input')}
                    aria-label={feita ? 'Reabrir tarefa' : 'Concluir tarefa'}
                  >
                    {feita && <Check className="h-3.5 w-3.5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className={cn('text-sm font-medium', feita && 'text-muted-foreground line-through')}>{t.titulo}</div>
                    {t.descricao && <p className="text-xs text-muted-foreground">{t.descricao}</p>}
                    {t.vencimento && <p className={cn('mt-0.5 text-xs', atrasada ? 'font-semibold text-destructive' : 'text-muted-foreground')}>{atrasada ? 'Atrasada · ' : 'Até '}{formatarDataHora(t.vencimento)}</p>}
                  </div>
                  {podeEditar && <button onClick={() => confirm('Excluir esta tarefa?') && excluir.mutate(t.id)} className="rounded p-1.5 text-muted-foreground hover:text-destructive" aria-label="Excluir tarefa"><Trash2 className="h-4 w-4" /></button>}
                </div>
              )
            })}
          </Card>
        </>
      )}
    </>
  )
}

/** Busca de novo no PNCP e completa o processo (itens, prazos, tarefas), sem duplicar o que já existe. */
export function PuxarDadosEdital({ processo, className }: { processo: Processo; className?: string }) {
  const qc = useQueryClient()
  const [ocupado, setOcupado] = useState(false)
  const partes = partesControle(processo.pncp_controle)
  if (!partes) return null
  async function puxar() {
    setOcupado(true)
    try {
      const compra = await buscarCompra(partes!.cnpj, partes!.ano, partes!.seq)
      const r = await preencherProcesso(processo, compra)
      toast.success(resumoPreenchimento(r))
      if (r.avisoItens) toast.info(r.avisoItens)
      for (const t of ['processo_itens', 'prazos', 'tarefas', 'processo_eventos']) qc.invalidateQueries({ queryKey: [t] })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  return <Button variante="contorno" tamanho="sm" className={className} carregando={ocupado} onClick={puxar} title="Traz do PNCP os itens com preço de referência, os prazos e as tarefas de preparação que ainda faltam"><DownloadCloud className="h-4 w-4" /> Puxar dados do edital</Button>
}

/**
 * Mesmas colunas do Kanban: etapas em andamento, colunas criadas pela equipe e, separadas, as finais
 * (que no Kanban só aparecem com "Mostrar ganhos, concluídos, perdidos e desistências").
 */
export function SeletorEtapa({ processo, aoMudar }: { processo: Processo; aoMudar: (dados: { etapa?: Etapa; coluna_id: string | null }, nome: string) => void }) {
  const colunas = useLista<ProcessoColuna>('processo_colunas', { porEmpresa: false, ordem: ['ordem', true] })
  const extras = colunas.data ?? []
  const atual = processo.coluna_id && extras.some((c) => c.id === processo.coluna_id) ? `c:${processo.coluna_id}` : processo.etapa
  function mudar(v: string) {
    if (v.startsWith('c:')) { const c = extras.find((x) => `c:${x.id}` === v); if (c) aoMudar({ coluna_id: c.id }, c.nome); return }
    aoMudar({ etapa: v as Etapa, coluna_id: null }, ETAPAS[v as Etapa])
  }
  return (
    <Select value={atual} onChange={(e) => mudar(e.target.value)} className="h-9 w-52" aria-label="Coluna do Kanban">
      <optgroup label="No Kanban">
        {ETAPAS_ATIVAS.map((e) => <option key={e} value={e}>{ETAPAS[e]}</option>)}
        {extras.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nome}</option>)}
      </optgroup>
      <optgroup label="Encerrado (oculto no Kanban)">
        {ETAPAS_FINAIS.map((e) => <option key={e} value={e}>{ETAPAS[e]}</option>)}
      </optgroup>
    </Select>
  )
}
