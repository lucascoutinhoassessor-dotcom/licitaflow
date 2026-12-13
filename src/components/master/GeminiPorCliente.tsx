import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Aviso, Button, Card, Input, Select } from '@/components/ui'
import { mensagemErro, supabase } from '@/lib/supabase'

type DestinoGemini = 'agentes' | 'assistente'
type Cliente = { id: string; nome: string; suspensa?: boolean }
const filtroNome = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim()

export default function GeminiPorCliente({ destino }: { destino: DestinoGemini }) {
  const qc = useQueryClient()
  const [busca, setBusca] = useState('')
  const [escolhido, setEscolhido] = useState('')
  const chave = ['master-gemini-clientes', destino]
  const clientes = useQuery({
    queryKey: ['admin-orgs'], retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('admin_organizacoes').abortSignal(signal)
      if (error) throw error
      return (data ?? []) as Cliente[]
    },
  })
  const permissoes = useQuery({
    queryKey: chave, retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('admin_ia_gemini_clientes', { p_destino: destino }).abortSignal(signal)
      if (error) throw error
      return new Set((data ?? []) as string[])
    },
  })
  const alternar = useMutation({
    mutationFn: async ({ org, liberar }: { org: string; liberar: boolean }) => {
      const { error } = await supabase.rpc('admin_ia_gemini_liberar', { p_destino: destino, p_org: org, p_liberar: liberar })
      if (error) throw error
      await qc.invalidateQueries({ queryKey: chave })
      await qc.invalidateQueries({ queryKey: ['ia-chaves'] })
    },
    onSuccess: (_, { liberar }) => toast.success(liberar ? 'Gemini liberado para o cliente escolhido.' : 'Acesso ao Gemini removido para este cliente.'),
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const ativos = (clientes.data ?? []).filter(c => permissoes.data?.has(c.id))
  const visiveis = (clientes.data ?? []).filter(c => !c.suspensa && !permissoes.data?.has(c.id) && filtroNome(c.nome).includes(filtroNome(busca))).slice(0, 50)
  const pronto = clientes.isSuccess && permissoes.isSuccess

  return <Card className="space-y-3 p-4" aria-label="Gemini por cliente">
    <h3 className="font-semibold">Gemini por cliente</h3>
    <p className="text-sm text-muted-foreground">Somente os clientes escolhidos aqui podem usar o Gemini do LicitaForce {destino === 'agentes' ? 'nos agentes' : 'no assistente'}. A conexão e a liberação normal do recurso também precisam estar ativas. Chaves próprias não mudam.</p>
    {(clientes.isError || permissoes.isError) && <Aviso>Não foi possível consultar os clientes autorizados. Nenhuma liberação foi alterada.</Aviso>}
    {pronto && <>
      <label className="block space-y-1 text-sm"><span>Buscar cliente pelo nome</span><Input value={busca} onChange={e => { setBusca(e.target.value); setEscolhido('') }} /></label>
      <label className="block space-y-1 text-sm"><span>Cliente a liberar</span>
        <Select value={escolhido} onChange={e => setEscolhido(e.target.value)}>
          <option value="">Escolha um cliente</option>
          {visiveis.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </Select>
      </label>
      <Button tamanho="sm" type="button" disabled={alternar.isPending || !visiveis.some(c => c.id === escolhido)}
        onClick={() => { alternar.mutate({ org: escolhido, liberar: true }); setEscolhido('') }}>Liberar para este cliente</Button>
      {ativos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum cliente autorizado.</p> :
        <ul className="divide-y" aria-label="Clientes autorizados">
          {ativos.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 break-words text-sm">{c.nome}</span>
            <Button tamanho="sm" variante="contorno" type="button" disabled={alternar.isPending}
              aria-label={`Remover acesso de ${c.nome}`} onClick={() => alternar.mutate({ org: c.id, liberar: false })}>Remover acesso</Button>
          </li>)}
        </ul>}
    </>}
  </Card>
}
