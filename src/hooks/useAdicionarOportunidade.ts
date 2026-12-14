import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast, type Action } from 'sonner'
import { useSalvar } from '@/hooks/useDados'
import { dadosProcesso, type CompraPNCP } from '@/lib/pncp'
import { preencherProcesso, resumoPreenchimento } from '@/lib/importarOportunidade'
import type { ItemCompra } from '@/lib/filtrosOportunidades'
import type { Processo } from '@/types/db'

const TABELAS = ['processo_eventos', 'prazos', 'processo_itens', 'tarefas']

/**
 * Salva o processo sem sair da oportunidade; o aviso permite abrir a ficha de propósito.
 * O preenchimento continua em segundo plano; em caso de falha, o aviso explica como puxar de novo.
 */
export function useAdicionarOportunidade() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { salvar } = useSalvar('processos', TABELAS)
  const [ocupado, setOcupado] = useState(false)
  async function completar(processo: Processo, compra: CompraPNCP, itens: ItemCompra[] | undefined, aviso: string | number, action: Action) {
    try {
      const r = await preencherProcesso(processo, compra, { itens })
      if (r.avisoItens) toast.warning(`Processo salvo. ${r.avisoItens}`, { id: aviso, action })
      else toast.success(`Adicionado aos processos. ${resumoPreenchimento(r)}`, { id: aviso, action })
    } catch {
      toast.warning('Processo criado, mas não deu para trazer itens, prazos e tarefas agora. Abra o processo e use "Puxar dados do edital".', { id: aviso, action })
    } finally {
      for (const t of ['processos', ...TABELAS, 'contagem']) void qc.invalidateQueries({ queryKey: [t] })
    }
  }
  async function adicionar(compra: CompraPNCP, empresaId: string) {
    setOcupado(true)
    try {
      const processo = (await salvar.mutateAsync({ dados: dadosProcesso(compra, empresaId) })) as Processo
      const itens = qc.getQueryData<ItemCompra[]>(['itens-edital', compra.numeroControlePNCP])
      const action: Action = { label: 'Abrir processo', onClick: () => navigate(`/app/processos/${processo.id}`) }
      const aviso = toast.success('Processo salvo. Buscando itens, prazos e tarefas do edital…', { action })
      void completar(processo, compra, itens, aviso, action)
      return processo
    } finally { setOcupado(false) }
  }
  return { adicionar, ocupado }
}
