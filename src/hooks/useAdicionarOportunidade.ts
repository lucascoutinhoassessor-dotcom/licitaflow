import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSalvar } from '@/hooks/useDados'
import { useOrg } from '@/providers/OrgProvider'
import { dadosProcesso, type CompraPNCP } from '@/lib/pncp'
import { preencherProcesso, resumoPreenchimento } from '@/lib/importarOportunidade'
import type { ItemCompra } from '@/lib/filtrosOportunidades'
import type { Processo } from '@/types/db'

const TABELAS = ['processo_eventos', 'prazos', 'processo_itens', 'tarefas']

/**
 * Cria o processo e abre o funil sem aguardar a leitura complementar do edital.
 * O preenchimento continua em segundo plano; em caso de falha, o aviso explica como puxar de novo.
 */
export function useAdicionarOportunidade() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { empresa, trocarEmpresa } = useOrg()
  const { salvar } = useSalvar('processos', TABELAS)
  const [ocupado, setOcupado] = useState(false)
  async function completar(processo: Processo, compra: CompraPNCP, itens: ItemCompra[] | undefined, aviso: string | number) {
    try {
      const r = await preencherProcesso(processo, compra, { itens })
      toast.success(`Adicionado aos processos. ${resumoPreenchimento(r)}`, { id: aviso })
      if (r.avisoItens) toast.info(r.avisoItens)
    } catch {
      toast.warning('Processo criado, mas não deu para trazer itens, prazos e tarefas agora. Abra o processo e use "Puxar dados do edital".', { id: aviso })
    } finally {
      for (const t of ['processos', ...TABELAS, 'contagem']) void qc.invalidateQueries({ queryKey: [t] })
    }
  }
  async function adicionar(compra: CompraPNCP, empresaId: string) {
    setOcupado(true)
    try {
      const processo = (await salvar.mutateAsync({ dados: dadosProcesso(compra, empresaId) })) as Processo
      const itens = qc.getQueryData<ItemCompra[]>(['itens-edital', compra.numeroControlePNCP])
      // Se o funil estiver filtrado por outra empresa, mostre a empresa escolhida na importação.
      if (empresa && empresa.id !== empresaId) trocarEmpresa(empresaId)
      navigate('/app/processos')
      const aviso = toast.success('Processo salvo no funil. Buscando itens, prazos e tarefas do edital…')
      // O processo retornado já contém a organização e a empresa, mesmo após desmontar esta tela.
      void completar(processo, compra, itens, aviso)
      return processo
    } finally { setOcupado(false) }
  }
  return { adicionar, ocupado }
}
