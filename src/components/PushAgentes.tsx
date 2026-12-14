import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRing } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card } from '@/components/ui'
import { useModulos } from '@/hooks/useModulos'
import { useAuth } from '@/providers/AuthProvider'
import { supabase, mensagemErro } from '@/lib/supabase'
import { ativarPush, sincronizarPush, observarPermissao, precisaInstalar, type EstadoPush } from '@/lib/push'

type Preferencias = { radar: boolean; sentinela: boolean; resumo_diario: boolean; vigia_3min?: boolean }
const PADRAO: Preferencias = { radar: true, sentinela: true, resumo_diario: true }
const OPCOES: { id: keyof Preferencias; titulo: string; texto: string }[] = [
  { id: 'radar', titulo: 'Oportunidades do Radar', texto: 'Quando a busca diária encontrar novas oportunidades para suas empresas.' },
  { id: 'sentinela', titulo: 'Mudanças da Sentinela', texto: 'Alterações de prazo, documentos, situação e resultado dos processos acompanhados.' },
  { id: 'vigia_3min', titulo: 'Lembretes de desconexão do Vigia', texto: 'Enquanto não houver nova leitura, a cada 3 minutos das 7h às 21h (Brasília), quando você for responsável por um processo monitorado ou titular do aparelho vinculado a uma sessão ativa. Requer Mudanças da Sentinela ativadas.' },
  { id: 'resumo_diario', titulo: 'Resumo diário das IAs', texto: 'Às 8h de Brasília, o trabalho registrado nas últimas 24 horas pelo Radar, Sentinela, Leitor e Cotador. Enviado quando houver atividade.' },
]

export default function PushAgentes() {
  const { user } = useAuth()
  const { estados } = useModulos()
  const temPilotoVigia = estados?.['recurso-sentinela-avisos-3min'] === 'liberado'
  const qc = useQueryClient()
  const [estado, setEstado] = useState<EstadoPush | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const chave = ['push-agentes-preferencias', user?.id, temPilotoVigia]
  const preferencias = useQuery({ queryKey: chave, enabled: !!user, queryFn: async () => {
    const { data, error } = await supabase.from('push_agentes_preferencias').select(temPilotoVigia ? 'radar,sentinela,resumo_diario,vigia_3min' : 'radar,sentinela,resumo_diario').eq('user_id', user!.id).maybeSingle()
    if (error) throw error
    return (data ?? PADRAO) as Preferencias
  } })
  const opcoes = OPCOES.filter(o => o.id !== 'vigia_3min' || temPilotoVigia)

  useEffect(() => {
    let ativo = true
    const atualizar = () => { void sincronizarPush().then(e => { if (ativo) setEstado(e) }).catch(() => { if (ativo) setEstado('inativo') }) }
    atualizar()
    const parar = observarPermissao(atualizar)
    return () => { ativo = false; parar() }
  }, [user?.id])

  async function ativar() {
    setOcupado(true)
    try {
      const e = await ativarPush(); setEstado(e)
      if (e === 'ativo') toast.success('Avisos das IAs ativados neste aparelho.')
      else if (e === 'negado') toast.error('Permita as notificações nas configurações deste site no navegador.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  async function salvar(id: keyof Preferencias, valor: boolean) {
    if (!user || !preferencias.data) return
    setSalvando(true)
    const proxima = { ...preferencias.data, [id]: valor }
    try {
      const { error } = await supabase.from('push_agentes_preferencias').upsert({ user_id: user.id, [id]: valor })
      if (error) throw error
      qc.setQueryData(chave, proxima)
      toast.success('Preferência salva em todos os seus aparelhos.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  return <Card className="mb-6 space-y-4 p-5 sm:p-6">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><BellRing className="h-5 w-5 text-primary" />Notificações das IAs</h2>
    <p className="text-sm text-muted-foreground">Saiba o que seus agentes fizeram, mesmo com o app fechado. Escolha os avisos da sua conta e ative cada aparelho que deve recebê-los.</p>
    {estado === 'ativo' ? <p className="text-sm">Notificações ativas neste aparelho.</p>
      : estado === 'negado' ? <p className="text-sm">Notificações bloqueadas. Libere a permissão deste site nas configurações do navegador.</p>
        : estado === 'sem-suporte' ? <p className="text-sm">{precisaInstalar() ? 'No iPhone, adicione o LicitaForce à Tela de Início e abra o app por lá para ativar.' : 'Este navegador não oferece suporte a notificações push.'}</p>
          : <Button carregando={ocupado || estado === null} onClick={ativar}>Ativar notificações neste aparelho</Button>}
    {preferencias.isError ? <div role="alert" className="text-sm">Não foi possível carregar suas preferências. <button className="font-medium text-primary underline" onClick={() => void preferencias.refetch()}>Tentar novamente</button></div>
      : <div className="divide-y">{opcoes.map(o => <label key={o.id} className="flex cursor-pointer items-start gap-3 py-3">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={preferencias.data?.[o.id] ?? (o.id !== 'vigia_3min')} disabled={!preferencias.data || salvando} onChange={e => void salvar(o.id, e.target.checked)} />
        <span><span className="text-sm font-medium">{o.titulo}</span><span className="mt-0.5 block text-sm text-muted-foreground">{o.texto}</span></span>
      </label>)}</div>}
  </Card>
}
