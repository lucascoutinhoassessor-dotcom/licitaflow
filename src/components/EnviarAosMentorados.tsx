import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { GraduationCap, Send } from 'lucide-react'
import { mensagemErro } from '@/lib/supabase'
import { Aviso, Button, Campo, Input, Modal, Select, Textarea } from '@/components/ui'
import { avisoDaCompra, enviarAviso, useEhMentor, usePainelMentoria } from '@/lib/mentoria'
import type { CompraPNCP } from '@/lib/pncp'

/** Botão do mentor na página do edital: manda a oportunidade, com um comentário, a um grupo de mentorados. */
export function EnviarAosMentorados({ compra }: { compra: CompraPNCP }) {
  const mentor = useEhMentor()
  const [aberto, setAberto] = useState(false)
  if (!mentor.data) return null
  return <>
    <Button tamanho="sm" variante="contorno" onClick={() => setAberto(true)}><GraduationCap className="h-4 w-4" />Enviar aos mentorados</Button>
    {aberto && <Formulario compra={compra} aoFechar={() => setAberto(false)} />}
  </>
}

function Formulario({ compra, aoFechar }: { compra: CompraPNCP; aoFechar: () => void }) {
  const qc = useQueryClient()
  const painel = usePainelMentoria()
  const ativos = (painel.data ?? []).filter((g) => g.ativo && g.membros.length)
  const base = avisoDaCompra(compra)
  const [grupo, setGrupo] = useState('')
  const [titulo, setTitulo] = useState(base.titulo)
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const escolhido = grupo || ativos[0]?.id || ''
  const repetido = (painel.data ?? []).find((g) => g.id === escolhido)?.avisos.some((a) => a.pncp_controle === base.pncp)

  async function enviar(e: FormEvent) {
    e.preventDefault(); if (!escolhido) return
    setOcupado(true)
    try {
      const r = await enviarAviso({ grupo: escolhido, tipo: 'oportunidade', titulo, texto, link: base.link, pncp: base.pncp, dados: base.dados })
      await qc.invalidateQueries({ queryKey: ['mentoria-painel'] })
      toast.success(`Oportunidade enviada a ${r.organizacoes} empresa(s).`); aoFechar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  return <Modal aberto aoFechar={() => { if (!ocupado) aoFechar() }} titulo="Enviar oportunidade aos mentorados">
    {painel.isLoading ? <p className="text-sm text-muted-foreground">Carregando grupos…</p> : !ativos.length ? (
      <Aviso tipo="info">Nenhum grupo ativo com mentorados. Crie um grupo no painel master → Mentoria.</Aviso>
    ) : <form onSubmit={enviar} className="space-y-4">
      <Campo rotulo="Grupo" htmlFor="mentoria-grupo"><Select id="mentoria-grupo" value={escolhido} onChange={(e) => setGrupo(e.target.value)}>{ativos.map((g) => <option key={g.id} value={g.id}>{g.nome} ({g.membros.length} empresas)</option>)}</Select></Campo>
      {repetido && <Aviso tipo="info">Este edital já foi enviado a este grupo.</Aviso>}
      <Campo rotulo="Título" htmlFor="mentoria-titulo"><Input id="mentoria-titulo" required minLength={3} maxLength={160} value={titulo} onChange={(e) => setTitulo(e.target.value)} /></Campo>
      <Campo rotulo="Seu comentário (opcional)" htmlFor="mentoria-texto" ajuda="Por que vale a pena, o que conferir no edital, cuidado com prazo…"><Textarea id="mentoria-texto" rows={4} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)} /></Campo>
      <p className="text-xs text-muted-foreground">Os mentorados recebem no sino e no celular, com órgão, valor, data das propostas e o botão para abrir o edital.</p>
      <div className="flex justify-end gap-2"><Button type="button" variante="contorno" onClick={aoFechar}>Cancelar</Button><Button type="submit" carregando={ocupado}><Send className="h-4 w-4" />Enviar</Button></div>
    </form>}
  </Modal>
}
