import { useRef, useState } from 'react'
import { Copy, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Input, Modal } from '@/components/ui'
import { compartilharNoDispositivo, copiarLinkOportunidade, linksCompartilharOportunidade } from '@/lib/compartilharOportunidade'
import type { CompraPNCP } from '@/lib/pncp'

export default function CompartilharOportunidade({ compra, permiteFonteOficial = false }: { compra: CompraPNCP; permiteFonteOficial?: boolean }) {
  const [aberto, setAberto] = useState(false)
  const [fonteOficial, setFonteOficial] = useState(false)
  const [copiando, setCopiando] = useState(false)
  const botao = useRef<HTMLButtonElement>(null)
  const campo = useRef<HTMLInputElement>(null)
  const links = linksCompartilharOportunidade(compra, permiteFonteOficial)
  if (!links) return null
  const url = fonteOficial && links.pncp ? links.pncp : links.licitaForce

  function fechar() {
    setAberto(false)
    botao.current?.focus()
  }

  async function copiar() {
    setCopiando(true)
    const copiado = await copiarLinkOportunidade(navigator, url)
    setCopiando(false)
    if (copiado) toast.success('Link copiado.')
    else if (campo.current) {
      campo.current.focus()
      campo.current.select()
      toast.info('Copie o endereço selecionado.')
    }
  }

  async function compartilhar() {
    const resultado = await compartilharNoDispositivo(navigator, url)
    if (resultado === 'enviado') fechar()
    else if (resultado === 'indisponivel') await copiar()
  }

  return <>
    <Button ref={botao} variante="contorno" tamanho="sm" type="button" aria-haspopup="dialog" aria-expanded={aberto}
      onClick={() => { setFonteOficial(false); setAberto(true) }}>
      <Share2 aria-hidden="true" className="h-4 w-4" />Compartilhar
    </Button>
    <Modal aberto={aberto} aoFechar={fechar} titulo="Compartilhar oportunidade">
      <p className="mb-3 text-sm text-muted-foreground">O link do LicitaForce exige acesso à plataforma.{links.pncp ? ' Para quem não tem acesso, use o link público do PNCP.' : ''}</p>
      {links.pncp && <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={fonteOficial} onChange={(e) => setFonteOficial(e.currentTarget.checked)} />Usar link público do PNCP
      </label>}
      <Input ref={campo} aria-label="Link da oportunidade" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button autoFocus type="button" variante="contorno" tamanho="sm" disabled={copiando} onClick={() => void copiar()}>
          <Copy aria-hidden="true" className="h-4 w-4" />Copiar link
        </Button>
        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' &&
          <Button type="button" tamanho="sm" disabled={copiando} onClick={() => void compartilhar()}>
            <Share2 aria-hidden="true" className="h-4 w-4" />Enviar pelo dispositivo
          </Button>}
      </div>
    </Modal>
  </>
}
