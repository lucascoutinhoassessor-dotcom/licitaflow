import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { PhoneCall } from 'lucide-react'
import { mensagemErro } from '@/lib/supabase'
import { pagamentoAPI } from '@/lib/pagamentos'
import { Aviso, Badge, Button, Campo, Card, Input } from '@/components/ui'

/** Avisa o CallBotAI quando é pago um plano vendido por link do agente. */
export function CallbotaiConfig() {
  const q = useQuery({ queryKey: ['callbotai'], queryFn: () => pagamentoAPI({ acao: 'callbotai_status' }) as Promise<{ configurado: boolean }>, retry: false })
  const [url, setUrl] = useState('')
  const [salvando, setSalvando] = useState(false)
  async function salvar() {
    setSalvando(true)
    try { await pagamentoAPI({ acao: 'callbotai_salvar', url }); setUrl(''); await q.refetch(); toast.success('CallBotAI conectado.') }
    catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  return <Card className="space-y-4 p-5">
    <div className="flex flex-wrap items-center gap-2">
      <PhoneCall className="h-5 w-5 text-primary" /><h2 className="flex-1 font-semibold">CallBotAI · vendas pelo agente</h2>
      {q.data && <Badge cor={q.data.configurado ? 'verde' : 'amarelo'}>{q.data.configurado ? 'Conectado' : 'Não conectado'}</Badge>}
    </div>
    {q.isError && <Aviso>{mensagemErro(q.error)}</Aviso>}
    <p className="text-sm text-muted-foreground">Quando o agente do CallBotAI envia o link do LicitaForce e a pessoa paga o plano, o CallBotAI recebe o aviso e dá baixa na venda. Vão só o código do link e a situação, sem dados do comprador.</p>
    <Campo rotulo={q.data?.configurado ? 'Novo endereço (deixe vazio para manter)' : 'Endereço do aviso de pagamento'} htmlFor="callbotai-url" ajuda="No CallBotAI: Atendimento WhatsApp → Links → Confirmação automática de pagamento. Fica cifrado no servidor.">
      <Input id="callbotai-url" type="password" autoComplete="off" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://callbotai.com.br/api/webhooks/…" /></Campo>
    <Button tamanho="sm" carregando={salvando} disabled={salvando || !url.trim()} onClick={salvar}>Salvar</Button>
  </Card>
}
