import { useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { Aviso, Badge, Button, Card, Input, InputSenha, Select } from '@/components/ui'

/** Serviços aceitos na fila (o servidor tem a mesma lista, com os endereços, em server/iaCliente.js). */
export const SERVICOS_FILA: Record<string, { nome: string; site: string; sugestao: string; nota: string }> = {
  google: { nome: 'Gemini (Google AI Studio)', site: 'https://aistudio.google.com/apikey', sugestao: 'gemini-2.5-flash', nota: 'Lê PDF escaneado e é o único da fila que pesquisa na internet (Fornecedores). Chave grátis sem cartão.' },
  openrouter: { nome: 'OpenRouter', site: 'https://openrouter.ai/keys', sugestao: 'deepseek/deepseek-chat-v3.1:free', nota: 'Use modelos terminados em ":free". Atenção: nos modelos grátis, o provedor pode usar os pedidos para treinar.' },
  nvidia: { nome: 'NVIDIA', site: 'https://build.nvidia.com', sugestao: 'deepseek-ai/deepseek-v3.1', nota: 'Créditos grátis de teste; DeepSeek, Qwen, Llama e outros.' },
  groq: { nome: 'Groq', site: 'https://console.groq.com/keys', sugestao: 'llama-3.3-70b-versatile', nota: 'Muito rápido; limite de tokens por minuto baixo no plano grátis (editais grandes podem não caber).' },
  zai: { nome: 'Z.ai (GLM)', site: 'https://z.ai/manage-apikey/apikey-list', sugestao: 'glm-4.5-flash', nota: 'Modelos GLM; o "flash" é gratuito.' },
  cerebras: { nome: 'Cerebras', site: 'https://cloud.cerebras.ai', sugestao: 'gpt-oss-120b', nota: 'Rápido; limite diário de tokens no plano grátis.' },
  mistral: { nome: 'Mistral', site: 'https://console.mistral.ai/api-keys', sugestao: 'mistral-small-latest', nota: 'Plano gratuito "Experiment" com limites baixos.' },
  outro: { nome: 'Outro (compatível com OpenAI)', site: '', sugestao: '', nota: 'Qualquer serviço com /v1/chat/completions. Endereço https público (não funciona com programa no seu computador, como 127.0.0.1).' },
}

interface Item { servico: string; modelo: string; base?: string; chave: string; posicao: number | null; modelos?: string[] }
interface Salva { modelos: string[]; ativa: boolean; final: string; limite_mensal: number; updated_at: string }

async function api(corpo: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre no console master.')
  const r = await fetch('/api/agentes?agente=plataforma&destino=agentes', { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ provedor: 'fila', ...corpo }) })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw Object.assign(new Error(j?.error ?? 'Não foi possível concluir.'), { resultados: j?.resultados })
  return j
}

/** Fila de IAs dos agentes: várias chaves em ordem; quando uma falha ou bate o limite, a próxima responde. */
export default function FilaIAs({ salva, aoSalvar }: { salva?: Salva; aoSalvar: () => Promise<void> }) {
  const inicial: Item[] = (salva?.modelos ?? []).map((r, i) => { const [servico, ...m] = r.split('|'); return { servico, modelo: m.join('|'), chave: '', posicao: i } })
  const [itens, setItens] = useState<Item[]>(inicial.length ? inicial : [{ servico: 'google', modelo: 'gemini-2.5-flash', chave: '', posicao: null }])
  const [ativa, setAtiva] = useState(salva?.ativa ?? false)
  const [ocupado, setOcupado] = useState('')
  const [erro, setErro] = useState('')
  const [resultados, setResultados] = useState<{ servico: string; modelo: string; ok: boolean; erro?: string; ms?: number }[]>([])
  const finais = (salva?.final ?? '').split(',')

  const mudar = (i: number, p: Partial<Item>) => setItens((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const mover = (i: number, d: -1 | 1) => setItens((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n })
  const corpoFila = () => itens.map((x) => ({ servico: x.servico, modelo: x.modelo.trim(), chave: x.chave.trim(), posicao: x.posicao, ...(x.servico === 'outro' ? { base: x.base ?? '' } : {}) }))

  async function modelos(i: number) {
    const x = itens[i]
    setOcupado(`m${i}`); setErro('')
    try {
      const r = await api({ acao: 'modelos', item: { servico: x.servico, chave: x.chave.trim(), modelo: x.modelo || 'x-modelo', posicao: x.posicao, ...(x.servico === 'outro' ? { base: x.base } : {}) } })
      const lista: string[] = r.modelos ?? []
      mudar(i, { modelos: lista, modelo: lista.includes(x.modelo) ? x.modelo : lista.includes(SERVICOS_FILA[x.servico].sugestao) ? SERVICOS_FILA[x.servico].sugestao : x.modelo || lista[0] || '' })
      if (!lista.length) toast.info('O serviço não listou modelos. Digite o nome do modelo.')
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falhou.') } finally { setOcupado('') }
  }
  async function executar(acao: 'testar' | 'salvar' | 'desativar') {
    setOcupado(acao); setErro(''); setResultados([])
    try {
      const r = await api(acao === 'desativar' ? { acao } : { acao, fila: corpoFila(), ativa })
      if (acao === 'testar') setResultados(r.resultados ?? [])
      else { toast.success(acao === 'desativar' ? 'Fila desativada.' : ativa ? 'Fila ativada nos agentes.' : 'Fila salva (desativada).'); await aoSalvar() }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falhou.')
      const rs = (e as { resultados?: typeof resultados }).resultados
      if (rs) setResultados(rs)
    } finally { setOcupado('') }
  }

  return <Card id="conexao-fila" className="scroll-mt-24 space-y-4 p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-lg font-bold">Fila de IAs (gratuitas)</h2>
        <p className="text-sm text-muted-foreground">Várias chaves em ordem. Os agentes usam a primeira; se ela falhar, bater o limite do dia ou responder fora do formato, a próxima assume.</p>
      </div>
      {salva && <Badge cor={salva.ativa ? 'verde' : 'neutro'}>{salva.ativa ? 'Em uso nos agentes' : 'Salva, desativada'}</Badge>}
    </div>
    <Aviso tipo="info">
      <strong>Antes de ativar:</strong> só o Gemini da fila lê PDF escaneado e pesquisa fornecedores na internet; os outros recebem só texto.
      Nos planos grátis, alguns serviços podem usar os pedidos para treinar os modelos deles; os editais são públicos, mas as análises levam dados das empresas dos clientes.
      Modelos gratuitos erram mais o formato das respostas: quando isso acontece, a fila tenta o próximo.
    </Aviso>
    <ol className="space-y-3">
      {itens.map((x, i) => {
        const s = SERVICOS_FILA[x.servico] ?? SERVICOS_FILA.outro
        return <li key={i} className="space-y-2 rounded-xl border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
            <Select className="h-9 max-w-[16rem]" aria-label={`Serviço da posição ${i + 1}`} value={x.servico} onChange={(e) => mudar(i, { servico: e.target.value, modelo: SERVICOS_FILA[e.target.value].sugestao, chave: '', posicao: null, modelos: undefined })}>
              {Object.entries(SERVICOS_FILA).map(([id, v]) => <option key={id} value={id}>{v.nome}</option>)}
            </Select>
            {s.site && <a href={s.site} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary underline">Pegar chave<ExternalLink className="h-3 w-3" /></a>}
            <div className="ml-auto flex gap-1">
              <Button tamanho="icone" variante="fantasma" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
              <Button tamanho="icone" variante="fantasma" aria-label="Descer" disabled={i === itens.length - 1} onClick={() => mover(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
              <Button tamanho="icone" variante="fantasma" aria-label="Remover" disabled={itens.length === 1} onClick={() => setItens((l) => l.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{s.nota}</p>
          {x.servico === 'outro' && <Input value={x.base ?? ''} onChange={(e) => mudar(i, { base: e.target.value })} placeholder="https://api.exemplo.com/v1" aria-label={`Endereço da posição ${i + 1}`} />}
          <div className="grid gap-2 sm:grid-cols-2">
            <InputSenha value={x.chave} onChange={(e) => mudar(i, { chave: e.target.value })} autoComplete="off" spellCheck={false} aria-label={`Chave da posição ${i + 1}`}
              placeholder={x.posicao != null && finais[x.posicao] ? `Chave salva ••••${finais[x.posicao]} (deixe em branco para manter)` : 'Cole a chave de API'} />
            <div className="flex gap-2">
              {x.modelos?.length
                ? <Select className="h-10 min-w-0 flex-1" value={x.modelo} onChange={(e) => mudar(i, { modelo: e.target.value })} aria-label={`Modelo da posição ${i + 1}`}>{x.modelos.map((m) => <option key={m} value={m}>{m}</option>)}</Select>
                : <Input className="min-w-0 flex-1" value={x.modelo} onChange={(e) => mudar(i, { modelo: e.target.value })} placeholder="Modelo" aria-label={`Modelo da posição ${i + 1}`} />}
              <Button variante="contorno" carregando={ocupado === `m${i}`} disabled={!!ocupado || (!x.chave.trim() && x.posicao == null)} onClick={() => modelos(i)}>Modelos</Button>
            </div>
          </div>
        </li>
      })}
    </ol>
    {itens.length < 6 && <Button variante="contorno" onClick={() => setItens((l) => [...l, { servico: 'openrouter', modelo: SERVICOS_FILA.openrouter.sugestao, chave: '', posicao: null }])}><Plus className="h-4 w-4" />Adicionar IA à fila</Button>}
    <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} className="mt-1 accent-primary" />Usar esta fila nos agentes da plataforma (desativa a conexão atual dos agentes)</label>
    <p className="text-xs text-muted-foreground">Ativar testa cada IA com um pedido mínimo; a fila só entra se ao menos uma responder. O Gemini da fila respeita a liberação do Gemini por cliente (abaixo): sem ela, o cliente usa as outras IAs da fila.</p>
    {erro && <Aviso>{erro}</Aviso>}
    {!!resultados.length && <ul className="space-y-1 text-sm">{resultados.map((r, i) => <li key={i} className={r.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}>{i + 1}. {SERVICOS_FILA[r.servico]?.nome ?? r.servico} ({r.modelo}): {r.ok ? `respondeu em ${((r.ms ?? 0) / 1000).toFixed(1)} s` : r.erro}</li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => executar('salvar')} carregando={ocupado === 'salvar'} disabled={!!ocupado || itens.some((x) => !x.modelo.trim() || (!x.chave.trim() && x.posicao == null))}>Salvar fila</Button>
      <Button variante="contorno" onClick={() => executar('testar')} carregando={ocupado === 'testar'} disabled={!!ocupado || itens.some((x) => !x.modelo.trim() || (!x.chave.trim() && x.posicao == null))}>Testar cada IA</Button>
      {salva?.ativa && <Button variante="contorno" onClick={() => executar('desativar')} disabled={!!ocupado}>Desativar</Button>}
    </div>
  </Card>
}
