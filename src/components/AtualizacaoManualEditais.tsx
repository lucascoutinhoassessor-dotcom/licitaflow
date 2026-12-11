import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'

type Pedido = {
  id: string
  estado: 'na_fila' | 'em_andamento' | 'concluida' | 'parcial' | 'falhou'
  solicitado_em: string
  motivo: string | null
  gravados: number | null
}
type Resposta = { acao: 'agendada' | 'ja_na_fila' | 'aguarde' | 'desativada'; tentar_em?: string; pedido?: string; disparo?: boolean }
const CHAVE = ['master-coleta-manual-editais']
const MENSAGENS: Record<Pedido['estado'], string> = {
  na_fila: 'Na fila da próxima rodada de editais.',
  em_andamento: 'Rodada de editais em andamento.',
  concluida: 'Rodada incremental concluída.',
  parcial: 'Rodada incremental concluída parcialmente.',
  falhou: 'A rodada não foi confirmada no prazo. A coleta automática continua conforme a configuração.',
}
export default function AtualizacaoManualEditais({ disponivel, consultandoColetor = false }: { disponivel: boolean; consultandoColetor?: boolean }) {
  const client = useQueryClient()
  const status = useQuery({
    queryKey: CHAVE, retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_coleta_editais_status')
      if (error) throw new Error('Não foi possível consultar o pedido de atualização.')
      return data as { pedido: Pedido | null }
    },
    refetchInterval: ({ state }) => {
      const p = state.data?.pedido
      return p?.estado === 'na_fila' || p?.estado === 'em_andamento' ? 10_000 : 60_000
    },
  })
  const pedir = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('admin_coleta_editais_pedir')
      if (error) throw new Error('Não foi possível colocar a atualização na fila. Tente novamente.')
      return data as Resposta
    },
    onSuccess: () => client.invalidateQueries({ queryKey: CHAVE }),
  })
  const pedidoAtual = status.data?.pedido
  const preparando = pedir.data?.acao === 'agendada' && !!pedir.data.pedido && pedidoAtual?.id !== pedir.data.pedido
  const p = preparando ? null : pedidoAtual
  const pendente = p?.estado === 'na_fila' || p?.estado === 'em_andamento'
  const fila = pendente && Date.parse(p.solicitado_em) + 15 * 60_000 > Date.now()
  const expirou = pendente && !fila
  const aguardando = pedir.data?.acao === 'aguarde' && pedir.data.tentar_em && Date.parse(pedir.data.tentar_em) > Date.now()
  const a = pedir.data?.acao
  return (
    <div id="atualizacao-manual-editais" className="scroll-mt-24 space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button tamanho="sm" onClick={() => pedir.mutate()} carregando={pedir.isPending} disabled={!disponivel || !status.data || fila || preparando || !!aguardando}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Atualizar base agora
        </Button>
        <p className="text-xs text-muted-foreground">Solicita uma rodada incremental de editais novos e corrigidos no PNCP. Não recarrega toda a base nem muda a coleta automática.</p>
      </div>
      {!disponivel && <p className="text-xs text-muted-foreground">{consultandoColetor ? 'Consultando o coletor…' : 'Indisponível enquanto o coletor estiver desligado, desconectado ou bloqueado.'}</p>}
      {status.isError && <p className="text-xs text-destructive" role="alert">Controle de atualização manual indisponível. <button type="button" className="underline" onClick={() => status.refetch()}>Tentar novamente</button></p>}
      {pedir.isError && <p className="text-xs text-destructive" role="alert">{pedir.error.message}</p>}
      <div role="status" className="space-y-1 text-xs text-muted-foreground">
        {a === 'desativada' && <p>A atualização não foi enfileirada: o agendamento está desligado.</p>}
        {a === 'ja_na_fila' && <p>Já existe um pedido; não foi criada outra coleta.</p>}
        {aguardando && <p>Aguarde até {formatarDataHora(pedir.data!.tentar_em!)} para pedir outra atualização.</p>}
        {a === 'agendada' && !p && <p>{pedir.data?.disparo ? 'Pedido enviado ao coletor. Aguardando início da rodada.' : 'Pedido registrado. Aguardando a próxima rodada do coletor.'}</p>}
        {p && <p>{MENSAGENS[expirou ? 'falhou' : p.estado]} Pedido de {formatarDataHora(p.solicitado_em)}.{(p.estado === 'concluida' || p.estado === 'parcial') && p.gravados != null ? ` Registros gravados nas consultas processadas: ${p.gravados.toLocaleString('pt-BR')}.` : ''}{p.motivo === 'cota' ? ' O coletor está respeitando o limite da cota.' : p.motivo === 'pausa' ? ' O PNCP pediu uma pausa.' : p.motivo === 'fonte' ? ' Parte das consultas não respondeu.' : ''}</p>}
      </div>
    </div>
  )
}
