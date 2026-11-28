import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { AlertTriangle, FileText, FolderOpen, History, Lightbulb, Mic, MicOff, Paperclip, SendHorizontal, Trash2, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { PROVEDORES_IA, type ChaveIA } from '@/lib/minhaIA'
import { cn } from '@/lib/utils'
import { RoboIA } from '@/components/RoboIA'
import { TextoIA } from '@/components/TextoIA'

export interface MensagemChat { papel: 'usuario' | 'ia'; texto: string; em: string; anexos?: string[] }
interface Conversa { id: string; titulo: string; em: string; mensagens: MensagemChat[] }
interface Anexo { nome: string; tipo: string; dados: string; tamanho: number }

const SUGESTOES = [
  'Quais são os meus próximos prazos?',
  'Quais processos têm sessão nesta semana?',
  'Resuma os riscos do edital deste processo.',
  'Quais documentos de habilitação este edital pede?',
  'Me ajude a escrever um pedido de esclarecimento.',
  'Monte um checklist para a proposta deste processo.',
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

type Reconhecimento = {
  lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void
  onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void
  onend: () => void; onerror: () => void
}

/** Reconhecimento de voz do navegador (Chrome e Edge), em português. */
function useMicrofone(aoFalar: (texto: string) => void) {
  const [ouvindo, setOuvindo] = useState(false)
  const rec = useRef<Reconhecimento | null>(null)
  const w = window as unknown as { SpeechRecognition?: new () => Reconhecimento; webkitSpeechRecognition?: new () => Reconhecimento }
  const Classe = w.SpeechRecognition ?? w.webkitSpeechRecognition
  const alternar = () => {
    if (ouvindo) { rec.current?.stop(); return }
    if (!Classe) return
    const r = new Classe()
    r.lang = 'pt-BR'; r.interimResults = false; r.continuous = true
    r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) aoFalar(e.results[i][0].transcript.trim()) }
    r.onend = () => setOuvindo(false)
    r.onerror = () => setOuvindo(false)
    rec.current = r
    r.start(); setOuvindo(true)
  }
  useEffect(() => () => rec.current?.stop(), [])
  return { disponivel: !!Classe, ouvindo, alternar }
}

const lerArquivo = (f: File) => new Promise<string>((ok, falha) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => falha(new Error('Não foi possível ler ' + f.name))
  r.readAsDataURL(f)
})
const tipoDe = (f: File) => f.type || (/\.md$/i.test(f.name) ? 'text/markdown' : /\.csv$/i.test(f.name) ? 'text/csv' : /\.txt$/i.test(f.name) ? 'text/plain' : '')

export function ChatMinhaIA({ org, conversa, ia }: { org: string; conversa: ReturnType<typeof useConversa>; ia: ChaveIA }) {
  const { pathname } = useLocation()
  const processoId = /^\/app\/processos\/([0-9a-f-]{36})/i.exec(pathname)?.[1] ?? null
  const [texto, setTexto] = useState('')
  const [anexos, setAnexos] = useState<Anexo[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [historico, setHistorico] = useState(false)
  const [sugestoes, setSugestoes] = useState(false)
  const fim = useRef<HTMLDivElement>(null)
  const arquivo = useRef<HTMLInputElement>(null)
  const { mensagens, salvar } = conversa
  const mic = useMicrofone((falado) => setTexto((t) => (t ? t.trimEnd() + ' ' : '') + falado))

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
    salvar(lista); setTexto(''); setAnexos([]); setErro(''); setOcupado(true); setSugestoes(false)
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
      salvar([...lista, { papel: 'ia', texto: corpo.texto, em: new Date().toISOString() }])
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'A IA não respondeu agora. Tente de novo.')
    } finally { setOcupado(false) }
  }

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
            </div>
          </div>
        ))}
        {ocupado && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RoboIA tamanho={26} ligado />
            <span className="animate-pulse">Pensando…</span>
          </div>
        )}
        {erro && <p className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{erro}</p>}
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
        <div className="flex items-end gap-2">
          <textarea
            value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={teclar} rows={2} maxLength={8000}
            placeholder={mic.ouvindo ? 'Ouvindo… fale a sua pergunta' : 'Pergunte sobre seus processos, editais, prazos…'}
            className="max-h-40 min-h-[44px] flex-1 resize-none rounded-xl border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            aria-label="Mensagem para a sua IA"
          />
          <button type="button" onClick={() => void enviar(texto)} disabled={ocupado || (!texto.trim() && !anexos.length)} aria-label="Enviar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40">
            <SendHorizontal className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-1">
          <input ref={arquivo} type="file" accept={ACEITOS} multiple className="hidden" onChange={anexar} />
          <button type="button" onClick={() => arquivo.current?.click()} disabled={anexos.length >= 4} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" title="Anexar PDF, imagem ou texto (até 4, 3 MB)"><Paperclip className="h-4 w-4" />Anexar</button>
          <button type="button" onClick={mic.alternar} disabled={!mic.disponivel} className={cn('flex items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-muted disabled:opacity-40', mic.ouvindo ? 'text-destructive' : 'text-muted-foreground hover:text-foreground')}
            title={mic.disponivel ? (mic.ouvindo ? 'Parar de ouvir' : 'Falar a pergunta') : 'O microfone funciona no Chrome e no Edge'}>
            {mic.ouvindo ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}{mic.ouvindo ? 'Parar' : 'Falar'}
          </button>
          <button type="button" onClick={() => setSugestoes(!sugestoes)} className={cn('flex items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-muted', sugestoes ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}><Lightbulb className="h-4 w-4" />Sugestões</button>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">Usa a sua conta da {PROVEDORES_IA[ia.provedor].empresa} ({ia.modelo}). Confira as respostas antes de protocolar ou enviar algo.</p>
      </div>
    </div>
  )
}
