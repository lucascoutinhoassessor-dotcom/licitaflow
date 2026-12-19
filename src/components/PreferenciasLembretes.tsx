import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Card } from '@/components/ui'
import { useAuth } from '@/providers/AuthProvider'
import { supabase, mensagemErro } from '@/lib/supabase'

type Pref = { lembretes: boolean; canal_reserva: boolean; sentinela_repetir: boolean }
const OPCOES: { id: keyof Pref; titulo: string; texto: string }[] = [
  { id: 'lembretes', titulo: 'Lembretes de pendências', texto: 'Prazos chegando, documentos vencendo, tarefas atrasadas e passos que faltam na sua conta.' },
  { id: 'sentinela_repetir', titulo: 'Repetir o aviso de vigia desconectado', texto: 'Enquanto o Sentinela estiver sem ler o Compras.gov.br, o aviso se repete a cada 3 minutos (das 7h às 21h) até a conexão voltar.' },
  { id: 'canal_reserva', titulo: 'E-mail e WhatsApp', texto: 'Quando nenhum aparelho seu estiver com as notificações ativas, os avisos chegam pelo e-mail ou celular do seu cadastro.' },
]

/** Preferências da conta (valem em todos os aparelhos) para lembretes e para o canal de reserva. */
export default function PreferenciasLembretes() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const chave = ['preferencias-lembretes', user?.id]
  const [salvando, setSalvando] = useState(false)
  const q = useQuery({ queryKey: chave, enabled: !!user, queryFn: async () => {
    const { data, error } = await supabase.from('push_agentes_preferencias').select('lembretes,canal_reserva,sentinela_repetir').eq('user_id', user!.id).maybeSingle()
    if (error) throw error
    return { lembretes: true, canal_reserva: true, sentinela_repetir: true, ...(data ?? {}) } as Pref
  } })
  async function salvar(id: keyof Pref, valor: boolean) {
    if (!user || !q.data) return
    setSalvando(true)
    try {
      const { error } = await supabase.from('push_agentes_preferencias').upsert({ user_id: user.id, [id]: valor })
      if (error) throw error
      qc.setQueryData(chave, { ...q.data, [id]: valor })
      toast.success('Preferência salva.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  return <Card className="mt-6 p-6">
    <h2 className="font-semibold">Lembretes e avisos</h2>
    {q.isError ? <p role="alert" className="mt-3 text-sm">Não foi possível carregar suas preferências. <button className="font-medium text-primary underline" onClick={() => void q.refetch()}>Tentar novamente</button></p>
      : <div className="mt-2 divide-y">{OPCOES.map(o => <label key={o.id} className="flex cursor-pointer items-start gap-3 py-3">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={q.data?.[o.id] ?? true} disabled={!q.data || salvando} onChange={e => void salvar(o.id, e.target.checked)} />
        <span><span className="text-sm font-medium">{o.titulo}</span><span className="mt-0.5 block text-sm text-muted-foreground">{o.texto}</span></span>
      </label>)}</div>}
    <SentinelaEmail />
  </Card>
}

type Freq = 'na_hora' | 'diario' | 'nunca'
const ROTULO: Record<Freq, string> = { na_hora: 'Na hora', diario: 'Resumo diário', nunca: 'Não receber' }

/** E-mail da Sentinela: cada usuário escolhe para si; vazio segue o padrão do master. Some se o master desligou. */
function SentinelaEmail() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const chave = ['preferencia-sentinela-email', user?.id]
  const q = useQuery({ queryKey: chave, enabled: !!user, retry: false, queryFn: async () => {
    const [cfg, pref] = await Promise.all([
      supabase.rpc('sentinela_email_padrao'),
      supabase.from('push_agentes_preferencias').select('sentinela_email').eq('user_id', user!.id).maybeSingle(),
    ])
    if (cfg.error) throw cfg.error
    if (pref.error) throw pref.error
    return { ...(cfg.data as { ativo: boolean; padrao: 'na_hora' | 'diario'; hora: number }), escolha: (pref.data?.sentinela_email ?? null) as Freq | null }
  } })
  const [salvando, setSalvando] = useState(false)
  if (!q.data?.ativo) return null
  const d = q.data
  async function salvar(v: string) {
    setSalvando(true)
    try {
      const { error } = await supabase.from('push_agentes_preferencias').upsert({ user_id: user!.id, sentinela_email: v || null })
      if (error) throw error
      qc.setQueryData(chave, { ...d, escolha: (v || null) as Freq | null })
      toast.success('Preferência salva.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  return <div className="border-t pt-3">
    <label htmlFor="pref-sentinela-email" className="text-sm font-medium">Mudanças nos editais (Sentinela) por e-mail</label>
    <p className="mt-0.5 text-sm text-muted-foreground">Errata, esclarecimento, impugnação, nova data, suspensão e resultado dos processos que você acompanha. O resumo diário chega às {String(d.hora).padStart(2, '0')}h.</p>
    <select id="pref-sentinela-email" className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm sm:w-72" value={d.escolha ?? ''} disabled={salvando} onChange={(e) => void salvar(e.target.value)}>
      <option value="">Padrão da plataforma ({ROTULO[d.padrao].toLowerCase()})</option>
      {(Object.keys(ROTULO) as Freq[]).map((k) => <option key={k} value={k}>{ROTULO[k]}</option>)}
    </select>
  </div>
}
