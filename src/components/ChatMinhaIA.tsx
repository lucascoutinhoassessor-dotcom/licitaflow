import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowUp, RotateCcw, FileText, FolderOpen, History, Lightbulb, Loader2, Mic, Paperclip, Square, Trash2, X } from 'lucide-react'
import { useVoz } from '@/hooks/useVoz'
import { supabase } from '@/lib/supabase'
import { PROVEDORES_IA, type ChaveIA } from '@/lib/minhaIA'
import { cn } from '@/lib/utils'
import { RoboIA } from '@/components/RoboIA'
import { TextoIA } from '@/components/TextoIA'

interface AcaoFeita { ferramenta: string; ok: boolean; erro?: string }
interface Pendente { ferramenta: string; args: Record<string, unknown>; descricao: string }
interface OportunidadeChat { controle: string; numero?: string; objeto: string; orgao?: string; uf?: string; municipio?: string; portal?: string; valor_estimado?: number | null; encerramento_propostas?: string | null; abrir: string; link_portal?: string | null }
export interface MensagemChat {
  papel: 'usuario' | 'ia'; texto: string; em: string; anexos?: string[]
  /** O que o assistente fez nesta resposta (ferramentas usadas). */
  acoes?: AcaoFeita[]
  /** Telas para abrir o que foi criado/encontrado. */
  links?: string[]
  oportunidades?: OportunidadeChat[]
  /** Arquivar/excluir esperando a confirmação do usuário. */
  pendente?: Pendente | null
  resolvido?: 'confirmado' | 'cancelado'
}
interface Conversa { id: string; titulo: string; em: string; mensagens: MensagemChat[] }
interface Anexo { nome: string; tipo: string; dados: string; tamanho: number }

const ROTULO_ACAO: Record<string, string> = {
  listar_processos: 'Consultou os processos', ver_processo: 'Abriu o processo', ler_edital: 'Leu o edital', listar_prazos: 'Consultou os prazos',
  listar_tarefas: 'Consultou as tarefas', listar_empresas: 'Consultou as empresas', buscar_oportunidades: 'Prospectou oportunidades',
  criar_processo: 'Criou o processo', atualizar_processo: 'Alterou o processo', anotar_processo: 'Anotou no processo', criar_prazo: 'Criou o prazo',
  concluir_prazo: 'Concluiu o prazo', criar_tarefa: 'Criou a tarefa', concluir_tarefa: 'Concluiu a tarefa', abrir_tela: 'Abriu a tela',
  arquivar_processo: 'Arquivou o processo', excluir_processo: 'Excluiu o processo', excluir_prazo: 'Excluiu o prazo', excluir_tarefa: 'Excluiu a tarefa',
}
const rotuloLink = (rota: string) => (/[?&]tarefa=/.test(rota) ? 'Abrir tarefa' : /\/app\/processos\//.test(rota) ? 'Abrir processo' : /\/app\/oportunidades\//.test(rota) ? 'Abrir edital' : /\/app\/prazos/.test(rota) ? 'Abrir agenda' : 'Abrir')

const SUGESTOES = [
  'Quais são os meus próximos prazos?',
  'Quais processos têm sessão nesta semana?',
  'Prospecte editais abertos de papel A4 no Paraná.',
  'Crie um prazo para eu enviar a proposta amanhã às 10h.',
  'Resuma os riscos do edital deste processo.',
  'Crie as tarefas para preparar a habilitação deste processo.',
  'Mude este processo para a etapa de disputa.',
  'Analise o edital que eu anexar e aponte o que pode ser impugnado.',
]
const ACEITOS = 'application/pdf,image/png,image/jpeg,image/webp,text/plain,text/csv,text/markdown,.md,.csv,.txt'
const LIMITE_ANEXOS = 3 * 1024 * 1024

const novoId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
const tituloDe = (m: MensagemChat[]) => (m.find((x) => x.papel === 'usuario')?.texto ?? 'Nova conversa').replace(/\s+/g, ' ').slice(0, 60)

/** Conversas guardadas neste navegador, por organização (as 30 mais recentes). */
export function useConversa(org?: string) {
  const chave = `licitaforce:minha-ia:v2:${org ?? '-'}`
  const [conversas, setConversas] = useState<Conversa[]>([])
  const [atualId, setAtualId] = useState<string>('')
  useEffect(() => {
    try {
      const salvo = JSON.parse(localStorage.getItem(chave) ?? 'null') as { conversas: Conversa[]; atual: string } | null
      // Conversa da versão anterior (uma só) entra no histórico.
      const antiga = JSON.parse(localStorage.getItem(`licitaforce:minha-ia:${org ?? '-'}`) ?? '[]') as MensagemChat[]
      const lista = salvo?.conversas ?? (antiga.length ? [{ id: novoId(), titulo: tituloDe(antiga), em: antiga[antiga.length - 1].em, mensagens: antiga }] : [])
      setConversas(lista); setAtualId(salvo?.atual ?? lista[0]?.id ?? '')
    } catch { setConversas([]); setAtualId('') }
  }, [chave, org])
  const gravar = useCallback((lista: Conversa[], atual: string) => {
    const enxuta = lista.slice(0, 30)
    setConversas(enxuta); setAtualId(atual)
    try { localStorage.setItem(chave, JSON.stringify({ conversas: enxuta, atual })) } catch { /* navegador sem espaço */ }
  }, [chave])
  const atual = conversas.find((c) => c.id === atualId)
  return {
    conversas, atualId,
    mensagens: atual?.mensagens ?? [],
    salvar: (mensagens: MensagemChat[]) => {
      const id = atual?.id ?? novoId()
      const item = { id, titulo: tituloDe(mensagens), em: new Date().toISOString(), mensagens: mensagens.slice(-80) }
      gravar([item, ...conversas.filter((c) => c.id !== id)], id)
    },
    abrir: (id: string) => gravar(conversas, id),
    nova: () => gravar(conversas, ''),
    apagar: (id: string) => gravar(conversas.filter((c) => c.id !== id), atualId === id ? '' : atualId),
    limpar: () => gravar(conversas, ''),
  }
}

const lerArquivo = (f: File) => new Promise<string>((ok, falha) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => falha(new Error('Não foi possível ler ' + f.name))
  r.readAsDataURL(f)
})
const tipoDe = (f: File) => f.type || (/\.md$/i.test(f.name) ? 'text/markdown' : /\.csv$/i.test(f.name) ? 'text/csv' : /\.txt$/i.test(f.name) ? 'text/plain' : '')

export function ChatMinhaIA({ org, conversa, ia }: { org: string; conversa: ReturnType<typeof useConversa>; ia: ChaveIA }) {
  const qc = useQueryClient()
  const atualizarDados = () => Promise.all(['tarefas', 'prazos', 'processos', 'processo_eventos', 'contagem', 'ia-assistente-creditos', 'ia-chaves'].map((t) => qc.invalidateQueries({ queryKey: [t] })))
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const processoId = /^\/app\/processos\/([0-9a-f-]{36})/i.exec(pathname)?.[1] ?? null
  const [texto, setTexto] = useState('')
  const [anexos, setAnexos] = useState<Anexo[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [historico, setHistorico] = useState(false)
  const [sugestoes, setSugestoes] = useState(false)
  const fim = useRef<HTMLDivElement>(null)
  const arquivo = useRef<HTMLInputElement>(null)
  const { mensagens, salvar } = conversa
  // Microfone: depois de 4,2 s sem fala, o texto transcrito é enviado sozinho.
  const enviarRef = useRef<(t: string) => void>(() => {})
  const voz = useVoz({ org, provedor: ia.provedor, somenteNavegador: ia.origem === 'plataforma' && ia.provedor === 'openai', aoTexto: (t) => enviarRef.current((texto ? texto.trimEnd() + ' ' : '') + t) })
  const ligando = voz.estado === 'ligando'
  const ouvindo = voz.estado === 'ouvindo'
  const transcrevendo = voz.estado === 'transcrevendo'

  useEffect(() => { fim.current?.scrollIntoView({ behavior: 'smooth' }) }, [mensagens.length, ocupado])

  async function anexar(e: ChangeEvent<HTMLInputElement>) {
    setErro('')
    const novos: Anexo[] = []
    for (const f of Array.from(e.target.files ?? [])) {
      const tipo = tipoDe(f)
      if (!/^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/(plain|csv|markdown))$/.test(tipo)) { setErro(`Tipo não aceito: ${f.name}. Envie PDF, imagem ou texto.`); continue }
      novos.push({ nome: f.name, tipo, dados: await lerArquivo(f), tamanho: f.size })
    }
    e.target.value = ''
    const lista = [...anexos, ...novos].slice(0, 4)
    if (lista.reduce((t, a) => t + a.tamanho, 0) > LIMITE_ANEXOS) { setErro('Os anexos passam de 3 MB. Envie arquivos menores.'); return }
    setAnexos(lista)
  }

  async function enviar(pergunta: string) {
    const p = pergunta.trim() || (anexos.length ? 'Analise o(s) arquivo(s) anexado(s).' : '')
    if (!p || ocupado) return
    const enviados = anexos
    const lista: MensagemChat[] = [...mensagens, { papel: 'usuario', texto: p, em: new Date().toISOString(), ...(enviados.length ? { anexos: enviados.map((a) => a.nome) } : {}) }]
    salvar(lista); setTexto(''); setAnexos([]); setSugestoes(false)
    await pedir(lista, enviados)
  }

  /** Manda a conversa para a IA (também usado pelo "Tentar de novo", sem repetir a pergunta). */
  async function pedir(lista: MensagemChat[], enviados: Anexo[] = []) {
    setErro(''); setAviso(''); setOcupado(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=chat&org=${org}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensagens: lista.slice(-20).map(({ papel, texto }) => ({ papel, texto })), processo_id: processoId,
          anexos: enviados.map(({ nome, tipo, dados }) => ({ nome, tipo, dados })),
        }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? (r.status === 413 ? 'Os anexos ficaram grandes demais para enviar.' : 'A IA não respondeu agora. Tente de novo.'))
      salvar([...lista, { papel: 'ia', texto: corpo.texto, em: new Date().toISOString(), acoes: corpo.acoes ?? [], links: corpo.links ?? [], oportunidades: corpo.oportunidades ?? [], pendente: corpo.pendente ?? null }])
      if (corpo.acoes?.some((a: AcaoFeita) => a.ok)) await atualizarDados()
      if (corpo.aviso) setAviso(corpo.aviso)
      // O assistente pediu para abrir uma tela: leva o usuário até ela.
      if (typeof corpo.abrir === 'string' && corpo.abrir.startsWith('/app')) navigate(corpo.abrir)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'A IA não respondeu agora. Tente de novo.')
    } finally { setOcupado(false) }
  }

  /** Confirmar ou cancelar um arquivamento/exclusão pedido pelo assistente. */
  async function decidir(indice: number, confirmar: boolean) {
    const m = mensagens[indice]
    if (!m?.pendente || m.resolvido) return
    const marcadas = mensagens.map((x, i) => (i === indice ? { ...x, resolvido: confirmar ? 'confirmado' as const : 'cancelado' as const } : x))
    if (!confirmar) { salvar([...marcadas, { papel: 'ia', texto: 'Cancelado. Nada foi alterado.', em: new Date().toISOString() }]); return }
    setErro(''); setOcupado(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=chat&org=${org}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'confirmar', ferramenta: m.pendente.ferramenta, args: m.pendente.args }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível concluir a ação.')
      salvar([...marcadas, { papel: 'ia', texto: corpo.texto ?? 'Feito.', em: new Date().toISOString(), acoes: corpo.acoes ?? [] }])
      await atualizarDados()
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível concluir a ação.')
    } finally { setOcupado(false) }
  }
  const podeRepetir = !ocupado && mensagens.length > 0 && mensagens[mensagens.length - 1].papel === 'usuario'

  enviarRef.current = (t) => { setTexto(''); void enviar(t) }

  const teclar = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void enviar(texto) }
  }

  if (historico) {
    return (
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <p className="font-semibold">Conversas anteriores</p>
          <button type="button" onClick={() => setHistorico(false)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted" aria-label="Voltar"><X className="h-4 w-4" /></button>
        </div>
        {!conversa.conversas.length && <p className="text-sm text-muted-foreground">Nenhuma conversa ainda.</p>}
        <ul className="space-y-2">
          {conversa.conversas.map((c) => (
            <li key={c.id} className={cn('flex items-center gap-2 rounded-lg border p-2.5', c.id === conversa.atualId && 'border-primary/60')}>
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { conversa.abrir(c.id); setHistorico(false) }}>
                <p className="truncate text-sm font-medium">{c.titulo}</p>
                <p className="text-xs text-muted-foreground">{new Date(c.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · {c.mensagens.length} mensagens</p>
              </button>
              <button type="button" onClick={() => conversa.apagar(c.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive" aria-label="Apagar conversa"><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-4 py-2 text-xs">
        <span className="truncate text-muted-foreground">{mensagens.length ? tituloDe(mensagens) : 'Nova conversa'}</span>
        <button type="button" onClick={() => setHistorico(true)} className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-medium text-primary hover:bg-muted"><History className="h-3.5 w-3.5" />Histórico ({conversa.conversas.length})</button>
      </div>
      <div className="flex-1 space-y-4 p-4">
        {mensagens.length === 0 && (
          <div className="flex flex-col items-center gap-3 pt-4 text-center">
            <RoboIA tamanho={72} ligado />
            <p className="font-semibold">Olá! Sou o seu {PROVEDORES_IA[ia.provedor].nome} dentro do LicitaForce.</p>
            <p className="text-sm text-muted-foreground">Já sei dos seus processos em andamento e dos próximos prazos. Aberta num processo, também leio os itens e a leitura do edital. Você pode falar pelo microfone e anexar PDFs e imagens.</p>
            <div className="mt-2 grid w-full gap-2">
              {SUGESTOES.slice(0, 4).map((s) => (
                <button key={s} type="button" onClick={() => void enviar(s)} className="rounded-lg border px-3 py-2 text-left text-sm hover:border-primary/50 hover:bg-muted/50">{s}</button>
              ))}
            </div>
          </div>
        )}
        {mensagens.map((m, i) => (
          <div key={i} className={cn('flex gap-2', m.papel === 'usuario' ? 'justify-end' : 'justify-start')}>
            {m.papel === 'ia' && <span className="mt-1 shrink-0"><RoboIA tamanho={26} ligado animado={false} /></span>}
            <div className={cn('max-w-[85%] rounded-2xl px-3.5 py-2.5', m.papel === 'usuario' ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm bg-muted/60')}>
              {m.anexos?.length ? <p className="mb-1 flex flex-wrap gap-1 text-xs opacity-90">{m.anexos.map((n) => <span key={n} className="inline-flex items-center gap-1 rounded bg-black/15 px-1.5 py-0.5"><FileText className="h-3 w-3" />{n}</span>)}</p> : null}
              {m.papel === 'usuario' ? <p className="whitespace-pre-wrap text-sm">{m.texto}</p> : <TextoIA texto={m.texto} />}
              {m.papel === 'ia' && !!m.oportunidades?.length && (
                <div className="mt-3 space-y-3">
                  {m.oportunidades.map((o) => (
                    <article key={o.controle} className="rounded-lg border border-primary/30 bg-background p-3 text-sm">
                      <p className="font-bold text-primary">Compra {o.numero ?? o.controle}</p>
                      <p className="mt-1 font-semibold">{o.orgao ?? 'Órgão não informado'} · {[o.municipio, o.uf].filter(Boolean).join('/')}</p>
                      <p className="mt-1">{o.objeto}</p>
                      <p className="mt-2"><strong>Portal:</strong> {o.portal ?? 'não informado'}</p>
                      <p><strong>Valor estimado:</strong> {o.valor_estimado != null ? o.valor_estimado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'não informado'}</p>
                      <p><strong>Propostas até:</strong> {o.encerramento_propostas ? new Date(o.encerramento_propostas).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'não informado'}</p>
                      <p className="mt-1 break-all text-xs text-muted-foreground">PNCP: {o.controle}</p>
                      <div className="mt-2 flex flex-wrap gap-3 font-semibold text-primary">
                        <button type="button" onClick={() => navigate(o.abrir)}>Abrir edital →</button>
                        {o.link_portal && /^https?:\/\//i.test(o.link_portal) && <a href={o.link_portal} target="_blank" rel="noopener noreferrer">Abrir portal ↗</a>}
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {m.papel === 'ia' && !!m.acoes?.length && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {m.acoes.map((a, j) => <span key={j} className={cn('rounded-md px-1.5 py-0.5 text-[11px]', a.ok ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-destructive/10 text-destructive')} title={a.erro}>{a.ok ? '✓' : '✗'} {ROTULO_ACAO[a.ferramenta] ?? a.ferramenta}</span>)}
                </div>
              )}
              {m.papel === 'ia' && !!m.links?.length && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.links.map((l) => <button key={l} type="button" onClick={() => navigate(l)} className="rounded-md border px-2 py-1 text-xs font-medium text-primary hover:bg-muted">{rotuloLink(l)} →</button>)}
                </div>
              )}
              {m.papel === 'ia' && m.pendente && (
                <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-sm">
                  <p className="font-medium">{m.pendente.descricao}?</p>
                  {m.resolvido ? (
                    <p className="mt-1 text-xs text-muted-foreground">{m.resolvido === 'confirmado' ? 'Confirmado.' : 'Cancelado.'}</p>
                  ) : (
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={ocupado} onClick={() => void decidir(i, true)} className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">Confirmar</button>
                      <button type="button" disabled={ocupado} onClick={() => void decidir(i, false)} className="rounded-md border px-3 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50">Cancelar</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {ocupado && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RoboIA tamanho={26} ligado />
            <span className="animate-pulse">Pensando…</span>
          </div>
        )}
        {erro && (
          <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            <p className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{erro}</p>
            {podeRepetir && <button type="button" onClick={() => void pedir(mensagens)} className="mt-2 flex items-center gap-1.5 rounded-md border border-destructive/40 px-2.5 py-1 text-xs font-medium hover:bg-destructive/10"><RotateCcw className="h-3.5 w-3.5" />Tentar de novo</button>}
          </div>
        )}
        {aviso && <p className="text-xs text-muted-foreground">{aviso}</p>}
        <div ref={fim} />
      </div>
      <div className="sticky bottom-0 border-t bg-card p-3">
        {sugestoes && (
          <div className="mb-2 grid gap-1.5">
            {SUGESTOES.map((s) => <button key={s} type="button" onClick={() => { setTexto(s); setSugestoes(false) }} className="rounded-md border px-2.5 py-1.5 text-left text-xs hover:bg-muted">{s}</button>)}
          </div>
        )}
        {processoId && <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground"><FolderOpen className="h-3.5 w-3.5" />Usando o processo aberto na tela</p>}
        {anexos.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {anexos.map((a, i) => (
              <span key={a.nome + i} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
                <FileText className="h-3.5 w-3.5" />{a.nome}
                <button type="button" onClick={() => setAnexos(anexos.filter((_, j) => j !== i))} aria-label={`Tirar ${a.nome}`}><X className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
        )}
        {voz.erro && <p role="status" className="mb-2 flex items-start gap-2 rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{voz.erro}</p>}
        {/* Caixa de mensagem: um campo só, com os botões dentro (como numa conversa). */}
        <div className={cn('rounded-2xl border bg-background shadow-sm transition-colors focus-within:border-primary/60', ouvindo && 'border-destructive/60 ring-2 ring-destructive/20')}>
          {(ouvindo || transcrevendo) && voz.gravandoAudio && (
            <div className="flex items-center gap-2 px-4 pt-3 text-xs" aria-live="polite">
              {ouvindo ? (
                <>
                  <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
                  <span className="font-medium tabular-nums">Gravando {Math.floor(voz.segundos / 60)}:{String(voz.segundos % 60).padStart(2, '0')}</span>
                  <span className="flex h-3 flex-1 items-end gap-0.5" aria-hidden="true">
                    {Array.from({ length: 16 }, (_, i) => (
                      <span key={i} className="w-1 rounded-sm bg-destructive/70 transition-all" style={{ height: `${Math.max(15, Math.min(100, voz.nivel * 100 * (0.6 + 0.4 * Math.sin(i + voz.segundos))))}%` }} />
                    ))}
                  </span>
                  <span className="text-muted-foreground">{voz.envioManual ? 'toque em parar para enviar' : 'envia sozinho ao parar de falar'}</span>
                </>
              ) : (
                <><Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /><span className="text-muted-foreground">Transcrevendo com o seu {PROVEDORES_IA[ia.provedor].nome}…</span></>
              )}
            </div>
          )}
          <textarea
            value={ouvindo && voz.provisorio ? `${texto}${texto ? ' ' : ''}${voz.provisorio}` : texto}
            onChange={(e) => setTexto(e.target.value)} onKeyDown={teclar} rows={2} maxLength={8000} readOnly={ouvindo || transcrevendo}
            placeholder={ligando ? 'Aguardando permissão do microfone…' : ouvindo ? (voz.envioManual ? 'Gravando… toque em parar quando terminar' : 'Ouvindo… quando você parar de falar, eu envio sozinho') : transcrevendo ? 'Transcrevendo o que você falou…' : 'Pergunte sobre seus processos, editais e prazos'}
            className="block max-h-48 min-h-[52px] w-full resize-none bg-transparent px-4 pb-1 pt-3 text-sm outline-none placeholder:text-muted-foreground/70"
            aria-label="Mensagem para a sua IA"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            <input ref={arquivo} type="file" accept={ACEITOS} multiple className="hidden" onChange={anexar} />
            <button type="button" onClick={() => arquivo.current?.click()} disabled={anexos.length >= 4}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
              aria-label="Anexar arquivo" title="Anexar PDF, imagem ou texto (até 4 arquivos, 3 MB)"><Paperclip className="h-[18px] w-[18px]" /></button>
            <button type="button" onClick={() => setSugestoes(!sugestoes)}
              className={cn('flex h-8 w-8 items-center justify-center rounded-lg hover:bg-muted', sugestoes ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
              aria-label="Sugestões de perguntas" title="Sugestões de perguntas"><Lightbulb className="h-[18px] w-[18px]" /></button>
            <span className="ml-1 truncate text-[11px] text-muted-foreground">{PROVEDORES_IA[ia.provedor].nome} · {ia.modelo}</span>
            <div className="ml-auto flex items-center gap-1.5">
              <button type="button" onClick={voz.alternar} disabled={ligando || transcrevendo}
                className={cn('relative flex h-8 w-8 items-center justify-center rounded-lg', ouvindo ? 'bg-destructive text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                aria-label={ouvindo ? 'Terminar e enviar' : 'Falar a pergunta'} title={ouvindo ? 'Terminar e enviar agora' : 'Falar a pergunta (envia sozinho depois de 4 segundos em silêncio)'}>
                {ouvindo && <span className="absolute inset-0 animate-ping rounded-lg bg-destructive/40" />}
                {ligando || transcrevendo ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : ouvindo ? <Square className="relative h-4 w-4 fill-current" /> : <Mic className="h-[18px] w-[18px]" />}
              </button>
              <button type="button" onClick={() => void enviar(texto)} disabled={ocupado || ouvindo || transcrevendo || (!texto.trim() && !anexos.length)} aria-label="Enviar"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity disabled:opacity-30">
                <ArrowUp className="h-[18px] w-[18px]" />
              </button>
            </div>
          </div>
        </div>
        <p className="mt-1.5 text-center text-[11px] text-muted-foreground">{ia.origem === 'plataforma' ? 'Usa a IA disponibilizada pelo LicitaForce, dentro dos limites da sua organização.' : `Usa a sua conta da ${PROVEDORES_IA[ia.provedor].empresa}.`} Confira as respostas antes de protocolar ou enviar algo.</p>
      </div>
    </div>
  )
}
