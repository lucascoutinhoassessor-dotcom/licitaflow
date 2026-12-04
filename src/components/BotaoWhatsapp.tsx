import { MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { linkCompartilharWhatsapp } from '@/lib/mentoria'

/** Copia a mensagem e abre o WhatsApp com ela pronta: o mentor escolhe o grupo e envia (sem custo, sem API). */
export function BotaoWhatsapp({ mensagem, rotulo = 'Mandar no WhatsApp' }: { mensagem: string; rotulo?: string }) {
  function abrir() {
    void navigator.clipboard?.writeText(mensagem).then(() => toast.success('Mensagem copiada. Escolha o grupo no WhatsApp e envie.'), () => undefined)
    window.open(linkCompartilharWhatsapp(mensagem), '_blank', 'noopener,noreferrer')
  }
  return <Button tamanho="sm" variante="contorno" onClick={abrir}><MessageCircle className="h-4 w-4" />{rotulo}</Button>
}
