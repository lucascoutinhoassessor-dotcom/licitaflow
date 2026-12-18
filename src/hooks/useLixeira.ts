import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { excluirDeVez, listarLixeira, moverParaLixeira, restaurarProcesso } from '@/lib/lixeira'
import { mensagemErro, supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'

// O que muda quando um processo sai ou volta: listas, contagens, agenda e o que mais mostra processo.
const AFETADAS = ['processos', 'processo_itens', 'processo_eventos', 'prazos', 'tarefas', 'documentos', 'contratos', 'contagem', 'lixeira-processos']

export function useLixeira(habilitado = true) {
  const { org } = useOrg()
  return useQuery({
    queryKey: ['lixeira-processos', org?.id],
    enabled: habilitado && !!org?.id,
    queryFn: () => listarLixeira(org!.id),
  })
}

export function useAcoesLixeira() {
  const qc = useQueryClient()
  const atualizar = () => { for (const t of AFETADAS) void qc.invalidateQueries({ queryKey: [t] }) }

  async function restaurar(id: string, silencioso = false) {
    try {
      await restaurarProcesso(id)
      atualizar()
      if (!silencioso) toast.success('Processo restaurado com itens, prazos, tarefas e documentos.')
      return true
    } catch (e) {
      toast.error(mensagemErro(e))
      return false
    }
  }

  /** Restaura vários de uma vez; cada um é independente e as falhas vêm com o motivo. */
  async function restaurarVarios(ids: string[]) {
    if (!ids.length) return false
    try {
      const { data, error } = await supabase.rpc('processos_restaurar_lote', { p_ids: ids })
      if (error) throw error
      const r = data as { processados: number; falhas: { id: string; motivo: string }[] }
      atualizar()
      if (r.falhas.length) toast.warning(`${r.processados} processo(s) restaurado(s). ${r.falhas.length} não: ${[...new Set(r.falhas.map((f) => f.motivo))].join('; ')}.`)
      else toast.success(`${r.processados} processo(s) restaurado(s) com itens, prazos, tarefas e documentos.`)
      return r.falhas.length === 0
    } catch (e) {
      toast.error(mensagemErro(e))
      return false
    }
  }

  /** Manda para a lixeira (com "Desfazer"). Se o banco ainda não tem a lixeira, pergunta antes de excluir de vez. */
  async function excluir(ids: string[], descricao: string) {
    if (!ids.length) return false
    const qtd = ids.length === 1 ? descricao : `${ids.length} processos`
    if (!confirm(`Mover ${qtd} para a lixeira? Fica lá por 30 dias, com itens, prazos, tarefas e documentos, e pode ser restaurado.`)) return false
    try {
      const r = await moverParaLixeira(ids)
      if (r === 'sem_lixeira') {
        if (!confirm('A lixeira ainda não está ativa no banco (atualização pendente em Master → Saúde do sistema). Excluir de vez? Itens, prazos, documentos anexados e histórico serão apagados e não dá para desfazer.')) return false
        const { error } = await supabase.from('processos').delete().in('id', ids)
        if (error) throw error
        atualizar()
        toast.success(ids.length === 1 ? 'Processo excluído.' : `${ids.length} processos excluídos.`)
        return true
      }
      atualizar()
      toast.success(ids.length === 1 ? 'Processo movido para a lixeira.' : `${ids.length} processos movidos para a lixeira.`, {
        action: { label: 'Desfazer', onClick: () => { void Promise.all(ids.map((id) => restaurar(id, true))).then((ok) => { if (ok.every(Boolean)) toast.success('Restaurado.') }) } },
      })
      return true
    } catch (e) {
      toast.error(mensagemErro(e))
      return false
    }
  }

  async function apagarDeVez(id: string) {
    if (!confirm('Apagar este processo de vez? Itens, prazos, documentos anexados e histórico não poderão ser recuperados.')) return false
    try {
      await excluirDeVez(id)
      atualizar()
      toast.success('Processo apagado de vez.')
      return true
    } catch (e) {
      toast.error(mensagemErro(e))
      return false
    }
  }

  return { excluir, restaurar, restaurarVarios, apagarDeVez }
}
