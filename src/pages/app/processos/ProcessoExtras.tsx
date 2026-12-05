import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DownloadCloud } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Select } from '@/components/ui'
import { useLista } from '@/hooks/useDados'
import { ETAPAS, ETAPAS_ATIVAS, ETAPAS_FINAIS, type Etapa } from '@/lib/dominio'
import { buscarCompra, partesControle, preencherProcesso, resumoPreenchimento } from '@/lib/importarOportunidade'
import { mensagemErro } from '@/lib/supabase'
import type { Processo, ProcessoColuna } from '@/types/db'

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
      for (const t of ['processos', 'processo_itens', 'prazos', 'tarefas', 'processo_eventos', 'contagem']) qc.invalidateQueries({ queryKey: [t] })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  return (
    <Button variante="contorno" tamanho="sm" className={className} carregando={ocupado} onClick={puxar}
      title="Traz do PNCP os itens com preço de referência e a checklist de tarefas e prazos que ainda faltam">
      <DownloadCloud className="h-4 w-4" /> Puxar dados do edital
    </Button>
  )
}

/**
 * Mesmas colunas do Kanban: etapas em andamento e colunas criadas pela equipe; à parte, as finais
 * (no Kanban só aparecem marcando "Mostrar ganhos, concluídos, perdidos e desistências").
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
      <optgroup label="Colunas do Kanban">
        {ETAPAS_ATIVAS.map((e) => <option key={e} value={e}>{ETAPAS[e]}</option>)}
        {extras.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nome}</option>)}
      </optgroup>
      <optgroup label="Encerrados (ocultos no Kanban)">
        {ETAPAS_FINAIS.map((e) => <option key={e} value={e}>{ETAPAS[e]}</option>)}
      </optgroup>
    </Select>
  )
}
