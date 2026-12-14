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
 * Cria o processo a partir da oportunidade e já traz itens com preço de referência, prazos, tarefas e histórico.
 * Se a segunda parte falhar, o processo continua criado e o aviso explica como puxar de novo.
 */
export function useAdicionarOportunidade() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { empresa, trocarEmpresa } = useOrg()
  const { salvar } = useSalvar('processos', TABELAS)
  const [ocupado, setOcupado] = useState(false)
  async function criar(compra: CompraPNCP, empresaId: string): Promise<Processo> {
    const p = (await salvar.mutateAsync({ dados: dadosProcesso(compra, empresaId) })) as Processo
    try {
      // Itens já carregados na página do edital (mesma chave de cache) evitam consultar o PNCP de novo.
      const itens = qc.getQueryData<ItemCompra[]>(['itens-edital', compra.numeroControlePNCP])
      const r = await preencherProcesso(p, compra, { itens })
      toast.success(`Adicionado aos processos. ${resumoPreenchimento(r)}`)
      if (r.avisoItens) toast.info(r.avisoItens)
    } catch {
      toast.warning('Processo criado, mas não deu para trazer itens, prazos e tarefas agora. Abra o processo e use "Puxar dados do edital".')
    }
    for (const t of [...TABELAS, 'contagem']) qc.invalidateQueries({ queryKey: [t] })
    return p
  }
  async function adicionar(compra: CompraPNCP, empresaId: string) {
    setOcupado(true)
    try {
      const processo = await criar(compra, empresaId)
      // Se o funil estiver filtrado por outra empresa, mostre a empresa escolhida na importação.
      if (empresa && empresa.id !== empresaId) trocarEmpresa(empresaId)
      navigate('/app/processos')
      return processo
    } finally { setOcupado(false) }
  }
  return { adicionar, ocupado }
}
