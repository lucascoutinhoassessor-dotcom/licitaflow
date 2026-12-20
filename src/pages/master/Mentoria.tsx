import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, GraduationCap, Link2, MessageCircle, Plus, Send, Trash2, UserMinus, Users } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { Abas, Aviso, Badge, Button, CabecalhoPagina, Campo, Card, Carregando, Input, Modal, Select, Textarea, Vazio } from '@/components/ui'
import { CartaoAvisoMentoria } from '@/components/MentoriaAviso'
import { AssistenteMentoria } from '@/components/AssistenteMentoria'
import { BotaoWhatsapp } from '@/components/BotaoWhatsapp'
import { formatarData, formatarMoeda } from '@/lib/format'
import { TIPOS_AVISO, enviarAviso, normalizarConvite, textoWhatsapp, useConvitesWhatsapp, precisaAtencao, taxaLeitura, taxaVitoria, usePainelMentoria, type GrupoMentor, type TipoAviso } from '@/lib/mentoria'
import { cn } from '@/lib/utils'

export default function Mentoria() {
  const qc = useQueryClient()
  const painel = usePainelMentoria()
  const [selecionado, setSelecionado] = useState<string | null>(null)
  const [editando, setEditando] = useState<{ id: string | null; nome: string; descricao: string; ativo: boolean } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const grupos = painel.data ?? []
  const grupo = grupos.find((g) => g.id === selecionado) ?? grupos[0] ?? null
  const atualizar = () => qc.invalidateQueries({ queryKey: ['mentoria-painel'] })

  async function salvarGrupo(e: FormEvent) {
    e.preventDefault(); if (!editando) return
    setOcupado(true)
    try {
      const { data, error } = await supabase.rpc('mentoria_salvar_grupo', { p_id: editando.id, p_nome: editando.nome, p_descricao: editando.descricao, p_ativo: editando.ativo })
      if (error) throw error
      await atualizar(); setSelecionado(data as string); setEditando(null)
      toast.success(editando.id ? 'Grupo atualizado.' : 'Grupo criado. Agora inclua os mentorados.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }

  return <>
    <CabecalhoPagina titulo="Mentoria" descricao="Reúna seus mentorados em grupos, mande oportunidades, dicas e metas e acompanhe o desempenho de cada um."
      acoes={<Button onClick={() => setEditando({ id: null, nome: '', descricao: '', ativo: true })}><Plus className="h-4 w-4" />Novo grupo</Button>} />
    {painel.isLoading && <Carregando />}
    {painel.isError && <Aviso>Não foi possível carregar a mentoria. Se acabou de publicar, aplique a migração 20261204190000_mentoria_grupos no Supabase.</Aviso>}
    {painel.isSuccess && !grupos.length && <Vazio icone={GraduationCap} titulo="Nenhum grupo ainda" texto="Crie um grupo (por exemplo, &quot;Turma de dezembro&quot;), inclua as empresas dos mentorados e comece a mandar avisos." acao={<Button onClick={() => setEditando({ id: null, nome: '', descricao: '', ativo: true })}>Criar o primeiro grupo</Button>} />}

    {grupo && <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      <nav className="space-y-2">
        {grupos.map((g) => <button key={g.id} onClick={() => setSelecionado(g.id)} className={cn('w-full rounded-lg border p-3 text-left text-sm hover:bg-muted', g.id === grupo.id && 'border-primary bg-primary/5')}>
          <p className="font-semibold">{g.nome}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{g.membros.length} mentorado(s) · {g.avisos.length} aviso(s){!g.ativo && ' · pausado'}</p>
          {g.membros.some((m) => precisaAtencao(m)) && <p className="mt-1 inline-flex items-center gap-1 text-xs text-amber-500"><AlertTriangle className="h-3.5 w-3.5" />{g.membros.filter((m) => precisaAtencao(m)).length} precisam de atenção</p>}
        </button>)}
      </nav>
      <DetalheGrupo key={grupo.id} grupo={grupo} aoEditar={() => setEditando({ id: grupo.id, nome: grupo.nome, descricao: grupo.descricao, ativo: grupo.ativo })} aoMudar={atualizar} />
    </div>}

    <Modal aberto={!!editando} aoFechar={() => { if (!ocupado) setEditando(null) }} titulo={editando?.id ? 'Editar grupo' : 'Novo grupo de mentoria'}>
      {editando && <form onSubmit={salvarGrupo} className="space-y-4">
        <Campo rotulo="Nome do grupo" htmlFor="grupo-nome"><Input id="grupo-nome" required minLength={2} maxLength={80} value={editando.nome} placeholder="Turma de dezembro" onChange={(e) => setEditando({ ...editando, nome: e.target.value })} /></Campo>
        <Campo rotulo="Descrição (os mentorados veem)" htmlFor="grupo-desc"><Textarea id="grupo-desc" rows={3} maxLength={1000} value={editando.descricao} placeholder="Foco em pregões de material de escritório no Sudeste" onChange={(e) => setEditando({ ...editando, descricao: e.target.value })} /></Campo>
        {editando.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" checked={editando.ativo} onChange={(e) => setEditando({ ...editando, ativo: e.target.checked })} />Grupo ativo (pausado some para os mentorados e não recebe avisos)</label>}
        <div className="flex justify-end gap-2"><Button type="button" variante="contorno" onClick={() => setEditando(null)}>Cancelar</Button><Button type="submit" carregando={ocupado}>Salvar</Button></div>
      </form>}
    </Modal>
  </>
}

function DetalheGrupo({ grupo, aoEditar, aoMudar }: { grupo: GrupoMentor; aoEditar: () => void; aoMudar: () => Promise<unknown> }) {
  const [aba, setAba] = useState<'desempenho' | 'avisos' | 'assistente'>('desempenho')
  async function excluir() {
    if (!confirm(`Excluir o grupo "${grupo.nome}"? Os avisos já enviados continuam no sino dos mentorados, mas o histórico e o desempenho do grupo somem.`)) return
    const { error } = await supabase.rpc('mentoria_excluir_grupo', { p_id: grupo.id })
    if (error) return toast.error(mensagemErro(error))
    toast.success('Grupo excluído.'); await aoMudar()
  }
  return <div className="min-w-0 space-y-4">
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">{grupo.nome} {!grupo.ativo && <Badge cor="amarelo">Pausado</Badge>}</h2>
          {grupo.descricao && <p className="mt-1 text-sm text-muted-foreground">{grupo.descricao}</p>}
          <p className="mt-1 text-xs text-muted-foreground">Mentor: {grupo.mentor || '—'} · criado em {formatarData(grupo.criado_em)}</p>
        </div>
        <div className="flex gap-2"><Button tamanho="sm" variante="contorno" onClick={aoEditar}>Editar</Button><Button tamanho="sm" variante="fantasma" onClick={excluir} aria-label="Excluir grupo"><Trash2 className="h-4 w-4" /></Button></div>
      </div>
      <ResumoGrupo grupo={grupo} />
    </Card>
    <Abas<'desempenho' | 'avisos' | 'assistente'> abas={[{ id: 'desempenho', rotulo: 'Mentorados e desempenho', contagem: grupo.membros.length }, { id: 'avisos', rotulo: 'Avisos', contagem: grupo.avisos.length }, { id: 'assistente', rotulo: 'Assistente (cobranças e metas)' }]} atual={aba} aoTrocar={setAba} />
    {aba === 'desempenho' ? <Mentorados grupo={grupo} aoMudar={aoMudar} /> : aba === 'avisos' ? <Avisos grupo={grupo} aoMudar={aoMudar} /> : <AssistenteMentoria grupo={grupo.id} ativoGrupo={grupo.ativo} />}
  </div>
}

function ResumoGrupo({ grupo }: { grupo: GrupoMentor }) {
  const soma = (k: 'processos' | 'ganhos' | 'perdidos' | 'aproveitadas' | 'avisos' | 'lidos') => grupo.membros.reduce((n, m) => n + Number(m[k] || 0), 0)
  const valor = grupo.membros.reduce((n, m) => n + Number(m.valor_ganho || 0), 0)
  const vitoria = taxaVitoria({ ganhos: soma('ganhos'), perdidos: soma('perdidos') })
  const leitura = taxaLeitura({ avisos: soma('avisos'), lidos: soma('lidos') })
  const itens = [
    ['Mentorados', String(grupo.membros.length)], ['Processos novos', String(soma('processos'))], ['Oportunidades aproveitadas', String(soma('aproveitadas'))],
    ['Vitórias', `${soma('ganhos')}${vitoria !== null ? ` (${vitoria}%)` : ''}`], ['Valor ganho', formatarMoeda(valor)], ['Leitura dos avisos', leitura !== null ? `${leitura}%` : '—'],
  ]
  return <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
    {itens.map(([r, v]) => <div key={r} className="rounded-lg bg-muted/50 p-2.5"><p className="text-[11px] text-muted-foreground">{r}</p><p className="font-bold tabular-nums">{v}</p></div>)}
  </div>
}

function Mentorados({ grupo, aoMudar }: { grupo: GrupoMentor; aoMudar: () => Promise<unknown> }) {
  const [org, setOrg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const orgs = useQuery({ queryKey: ['admin-orgs'], queryFn: async () => { const { data, error } = await supabase.rpc('admin_organizacoes'); if (error) throw error; return data as { id: string; nome: string }[] } })
  const fora = (orgs.data ?? []).filter((o) => !grupo.membros.some((m) => m.org_id === o.id)).sort((a, b) => a.nome.localeCompare(b.nome))
  async function definir(id: string, incluir: boolean) {
    setOcupado(true)
    try {
      const { error } = await supabase.rpc('mentoria_definir_membro', { p_grupo: grupo.id, p_org: id, p_incluir: incluir })
      if (error) throw error
      await aoMudar(); setOrg('')
      toast.success(incluir ? 'Mentorado incluído. Ele passa a ver a aba Mentoria e a receber os avisos.' : 'Mentorado retirado do grupo.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const convites = useConvitesWhatsapp({ grupo: grupo.id })
  const [editando, setEditando] = useState<{ org: string; nome: string; link: string } | null>(null)
  async function salvarConvite(e: FormEvent) {
    e.preventDefault()
    if (!editando) return
    const link = editando.link.trim() ? normalizarConvite(editando.link) : null
    if (editando.link.trim() && !link) { toast.error('Cole o link de convite do grupo (https://chat.whatsapp.com/...)'); return }
    setOcupado(true)
    try {
      const { error } = await supabase.rpc('mentoria_definir_whatsapp', { p_grupo: grupo.id, p_org: editando.org, p_convite: link })
      if (error) throw error
      await convites.refetch(); setEditando(null)
      toast.success(link ? 'Grupo do WhatsApp ligado. A empresa vê o botão "Entrar no grupo" na Mentoria.' : 'Link do grupo removido.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const ordenados = [...grupo.membros].sort((a, b) => Number(b.valor_ganho) - Number(a.valor_ganho) || b.ganhos - a.ganhos || b.processos - a.processos)
  return <div className="space-y-3">
    <Card className="flex flex-col gap-2 p-3 sm:flex-row sm:items-end">
      <Campo rotulo="Incluir empresa cliente no grupo" htmlFor="mentoria-org"><Select id="mentoria-org" value={org} onChange={(e) => setOrg(e.target.value)} disabled={orgs.isLoading}>
        <option value="">{orgs.isLoading ? 'Carregando clientes…' : 'Escolha a empresa'}</option>{fora.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
      </Select></Campo>
      <Button disabled={!org} carregando={ocupado} onClick={() => definir(org, true)}><Users className="h-4 w-4" />Incluir</Button>
    </Card>
    {!grupo.membros.length ? <Card className="p-6 text-center text-sm text-muted-foreground">Nenhum mentorado neste grupo ainda.</Card> : (
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground"><tr>
            <th className="p-2.5">Mentorado</th><th className="p-2.5 text-right">Avisos lidos</th><th className="p-2.5 text-right">Oport. aproveitadas</th><th className="p-2.5 text-right">Processos novos</th>
            <th className="p-2.5 text-right">Em andamento</th><th className="p-2.5 text-right">Ganhos / perdidos</th><th className="p-2.5 text-right">Valor ganho</th><th className="p-2.5">Último acesso</th><th className="p-2.5">WhatsApp</th><th />
          </tr></thead>
          <tbody>{ordenados.map((m) => {
            const leitura = taxaLeitura(m), vitoria = taxaVitoria(m), atencao = precisaAtencao(m)
            return <tr key={m.org_id} className="border-b last:border-0">
              <td className="p-2.5"><p className="font-medium">{m.nome}</p><p className="text-xs text-muted-foreground">no grupo desde {formatarData(m.entrou_em)}</p>{atencao && <p className="inline-flex items-center gap-1 text-xs text-amber-500"><AlertTriangle className="h-3 w-3" />precisa de atenção</p>}</td>
              <td className="p-2.5 text-right tabular-nums">{m.lidos}/{m.avisos}{leitura !== null && <span className="text-xs text-muted-foreground"> ({leitura}%)</span>}</td>
              <td className="p-2.5 text-right tabular-nums">{m.aproveitadas}/{m.oportunidades}</td>
              <td className="p-2.5 text-right tabular-nums">{m.processos}</td>
              <td className="p-2.5 text-right tabular-nums">{m.em_andamento}</td>
              <td className="p-2.5 text-right tabular-nums">{m.ganhos} / {m.perdidos}{vitoria !== null && <span className="text-xs text-muted-foreground"> ({vitoria}%)</span>}</td>
              <td className="p-2.5 text-right tabular-nums">{formatarMoeda(Number(m.valor_ganho))}</td>
              <td className="p-2.5 text-xs">{m.ultimo_acesso ? formatarData(m.ultimo_acesso) : 'nunca'}</td>
              <td className="p-2.5">{(() => {
                const c = convites.data?.find((x) => x.org_id === m.org_id)?.whatsapp_convite
                return <div className="flex items-center gap-1">
                  {c && <a href={c} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-success hover:underline"><MessageCircle className="h-3.5 w-3.5" />Abrir grupo</a>}
                  <Button tamanho="sm" variante="fantasma" onClick={() => setEditando({ org: m.org_id, nome: m.nome, link: c ?? '' })}><Link2 className="h-3.5 w-3.5" />{c ? 'Trocar' : 'Colar link'}</Button>
                </div>
              })()}</td>
              <td className="p-2.5"><Button tamanho="icone" variante="fantasma" aria-label={`Retirar ${m.nome}`} disabled={ocupado} onClick={() => { if (confirm(`Retirar ${m.nome} do grupo?`)) void definir(m.org_id, false) }}><UserMinus className="h-4 w-4" /></Button></td>
            </tr>
          })}</tbody>
        </table>
      </Card>
    )}
    <Modal aberto={!!editando} aoFechar={() => setEditando(null)} titulo={`Grupo do WhatsApp · ${editando?.nome ?? ''}`}>
      <form onSubmit={salvarConvite} className="space-y-3">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>No WhatsApp, crie um grupo com você e as pessoas da empresa.</li>
          <li>Abra o grupo → Convidar via link → Copiar link.</li>
          <li>Cole aqui. A empresa vê o botão "Entrar no grupo" na tela de Mentoria.</li>
        </ol>
        <Campo rotulo="Link de convite" htmlFor="convite-link" ajuda="Deixe vazio para remover."><Input id="convite-link" placeholder="https://chat.whatsapp.com/..." value={editando?.link ?? ''} onChange={(e) => setEditando((x) => x && { ...x, link: e.target.value })} /></Campo>
        <div className="flex justify-end gap-2"><Button type="button" variante="contorno" onClick={() => setEditando(null)}>Cancelar</Button><Button type="submit" carregando={ocupado}>Salvar</Button></div>
      </form>
    </Modal>
    <p className="text-xs text-muted-foreground">WhatsApp: crie o grupo de cada empresa no seu WhatsApp e cole o link aqui; para mandar um aviso ou uma cobrança no grupo, use "Mandar no WhatsApp" (abre o WhatsApp com a mensagem pronta, sem custo). Contado desde a entrada de cada empresa no grupo. "Oportunidades aproveitadas" = editais que você enviou e que o mentorado colocou nos processos. "Precisa de atenção" = sem acesso há mais de 7 dias ou lendo menos da metade dos avisos.</p>
  </div>
}

function Avisos({ grupo, aoMudar }: { grupo: GrupoMentor; aoMudar: () => Promise<unknown> }) {
  const [tipo, setTipo] = useState<TipoAviso>('dica')
  const [titulo, setTitulo] = useState(''), [texto, setTexto] = useState(''), [link, setLink] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function enviar(e: FormEvent) {
    e.preventDefault()
    setOcupado(true)
    try {
      const r = await enviarAviso({ grupo: grupo.id, tipo, titulo, texto, link })
      await aoMudar(); setTitulo(''); setTexto(''); setLink('')
      toast.success(`Aviso enviado a ${r.organizacoes} empresa(s).`)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  return <div className="space-y-4">
    <Card className="p-4">
      <form onSubmit={enviar} className="space-y-3">
        <p className="font-semibold">Novo aviso para o grupo</p>
        {!grupo.ativo && <Aviso>Grupo pausado: reative em Editar para mandar avisos.</Aviso>}
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <Campo rotulo="Tipo" htmlFor="aviso-tipo"><Select id="aviso-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoAviso)}>{TIPOS_AVISO.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}</Select></Campo>
          <Campo rotulo="Título" htmlFor="aviso-titulo"><Input id="aviso-titulo" required minLength={3} maxLength={160} value={titulo} onChange={(e) => setTitulo(e.target.value)} /></Campo>
        </div>
        <p className="text-xs text-muted-foreground">{TIPOS_AVISO.find((t) => t.id === tipo)?.ajuda}</p>
        <Campo rotulo="Texto" htmlFor="aviso-texto"><Textarea id="aviso-texto" rows={4} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)} /></Campo>
        <Campo rotulo="Link (opcional)" htmlFor="aviso-link" ajuda="Endereço do app (/app/…) ou https://…"><Input id="aviso-link" maxLength={2000} value={link} onChange={(e) => setLink(e.target.value)} /></Campo>
        <div className="flex justify-end"><Button type="submit" carregando={ocupado} disabled={!grupo.ativo || !grupo.membros.length}><Send className="h-4 w-4" />Enviar a {grupo.membros.length} empresa(s)</Button></div>
      </form>
    </Card>
    {grupo.avisos.length ? grupo.avisos.map((a) => <CartaoAvisoMentoria key={a.id} aviso={a} rodape={<div className="mt-2 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Entregue a {a.entregues} empresa(s) · lido por {a.lidos}</p><BotaoWhatsapp mensagem={textoWhatsapp(a.titulo, a.texto, a.link || `/app/mentoria#${a.id}`)} /></div>} />)
      : <Card className="p-6 text-center text-sm text-muted-foreground">Nenhum aviso enviado ainda.</Card>}
  </div>
}
