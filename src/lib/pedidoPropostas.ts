import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useOrgOpcional } from '@/providers/OrgProvider'

// Concorrentes por item sem extensão: ao abrir uma compra do Compras.gov.br, o site deixa um pedido e o app
// Pregão ao Vivo da empresa (Windows) abre a página pública da compra e guarda as propostas para todos.

export type SituacaoPedido = 'pendente' | 'coletando' | 'concluido' | 'erro'

export interface PedidoPropostas {
  id: string
  situacao: SituacaoPedido
  itens_coletados: number | null
  erro: string | null
  atualizado_em: string
}

export interface EstadoPedidoApp {
  pedido: PedidoPropostas | null
  /** Algum computador da empresa com o app atualizado aberto (sinal de vida nos últimos 5 minutos). */
  appAberto: boolean
}

const REPETIR_APOS = 6 * 3_600_000 // compra ainda em andamento: nova coleta depois de 6 h
const APP_VIVO = 5 * 60_000

/** Pede de novo quando não há pedido, quando o último falhou ou quando ficou antigo e ainda faltam itens. */
export function precisaPedir(pedido: PedidoPropostas | null, temPropostas: boolean, agora = Date.now()) {
  if (!pedido) return !temPropostas
  if (pedido.situacao === 'pendente' || pedido.situacao === 'coletando') return false
  const idade = agora - Date.parse(pedido.atualizado_em)
  if (pedido.situacao === 'erro') return idade > 10 * 60_000
  return !temPropostas && idade > REPETIR_APOS
}

export function itensValidos(itens: number[]) {
  return [...new Set(itens.filter((n) => Number.isInteger(n) && n > 0 && n < 100000))].sort((a, b) => a - b).slice(0, 200)
}

/**
 * Cria (ou renova) o pedido da compra e acompanha até o app concluir; ao concluir, recarrega as propostas.
 * `idCompra` nulo desliga tudo (compra sem disputa encerrada, fora do Compras.gov.br ou sem organização).
 */
export function usePedidoPropostasApp(idCompra: string | null, itens: number[], temPropostas: boolean): EstadoPedidoApp | null {
  const org = useOrgOpcional()?.org ?? null
  const qc = useQueryClient()
  const ativo = !!idCompra && !!org && /^\d{15,20}$/.test(idCompra)
  const chave = ['propostas-pedido', org?.id, idCompra]
  const consulta = useQuery({
    queryKey: chave, enabled: ativo, retry: 1, staleTime: 5_000,
    refetchInterval: (q) => (q.state.data?.pedido && ['pendente', 'coletando'].includes(q.state.data.pedido.situacao) ? 8_000 : false),
    queryFn: async (): Promise<EstadoPedidoApp> => {
      const vivo = new Date(Date.now() - APP_VIVO).toISOString()
      const [p, c] = await Promise.all([
        supabase.from('propostas_pedidos').select('id, situacao, itens_coletados, erro, atualizado_em').eq('org_id', org!.id).eq('id_compra', idCompra!).maybeSingle(),
        // Só conta o app que já atende pedidos (versões antigas mandam sinal de vida, mas não coletam).
        supabase.from('pav_computadores').select('id', { count: 'exact', head: true }).eq('org_id', org!.id).gte('sinal_em', vivo).eq('estado->>coleta_propostas', 'true'),
      ])
      if (p.error) throw p.error
      return { pedido: (p.data as PedidoPropostas | null) ?? null, appAberto: (c.count ?? 0) > 0 }
    },
  })
  const pedindo = useRef(false)
  const alvos = itensValidos(itens).join(',')
  const dados = consulta.data
  useEffect(() => {
    if (!ativo || !dados || pedindo.current || !alvos || !precisaPedir(dados.pedido, temPropostas)) return
    pedindo.current = true
    const linha = { org_id: org!.id, id_compra: idCompra!, itens: alvos.split(',').map(Number), situacao: 'pendente', erro: null, itens_coletados: null, atualizado_em: new Date().toISOString() }
    void supabase.from('propostas_pedidos').upsert(linha, { onConflict: 'org_id,id_compra' })
      .then(() => qc.invalidateQueries({ queryKey: chave }))
      .then(() => { pedindo.current = false }, () => { pedindo.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `chave` é derivada de org e idCompra
  }, [ativo, dados, alvos, temPropostas, org?.id, idCompra, qc])
  // Pedido concluído agora: traz as propostas guardadas pelo app.
  const situacaoAnterior = useRef<SituacaoPedido | null>(null)
  useEffect(() => {
    const s = dados?.pedido?.situacao ?? null
    if (s === 'concluido' && situacaoAnterior.current && situacaoAnterior.current !== 'concluido') {
      void qc.invalidateQueries({ queryKey: ['atas-enviadas', idCompra] })
      void qc.invalidateQueries({ queryKey: ['precos'] })
    }
    situacaoAnterior.current = s
  }, [dados?.pedido?.situacao, idCompra, qc])
  return ativo ? dados ?? null : null
}

/** Texto curto para o painel de concorrentes. */
export function textoPedido(estado: EstadoPedidoApp | null): string | null {
  if (!estado?.pedido) return null
  const { pedido, appAberto } = estado
  if (pedido.situacao === 'coletando') return 'Trazendo as propostas do Compras.gov.br pelo app LicitaForce Pregão ao Vivo…'
  if (pedido.situacao === 'pendente') return appAberto
    ? 'Na fila do app LicitaForce Pregão ao Vivo: as propostas aparecem aqui em instantes.'
    : 'As propostas chegam assim que o app LicitaForce Pregão ao Vivo (versão atualizada) estiver aberto em um computador da sua empresa.'
  if (pedido.situacao === 'erro') return pedido.erro ?? 'Não foi possível trazer as propostas agora.'
  return null
}
