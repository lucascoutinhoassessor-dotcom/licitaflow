import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { PROVEDORES_IA, type ProvedorIA } from '@/lib/minhaIA'
import { Aviso, Button, CabecalhoPagina, Campo, Card, Carregando, Input, InputSenha, Select } from '@/components/ui'

interface Conexao { provedor: ProvedorIA; modelo: string; modelos: string[]; disponiveis: string[]; final: string; ativa: boolean; limite_mensal: number; updated_at: string }
async function api(corpo?: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre no console master.')
  const r = await fetch('/api/agentes?agente=plataforma', { method: corpo ? 'POST' : 'GET', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(j?.error ?? 'Não foi possível consultar as conexões.')
  return j
}

export default function IAsPlataforma() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['master-ias-plataforma'], queryFn: async () => (await api()).conexoes as Conexao[], retry: false })
  return <>
    <CabecalhoPagina titulo="IAs da plataforma" descricao="Ofereça Gemini, ChatGPT e Claude aos clientes com as suas chaves. Escolha os modelos disponíveis e controle o uso por organização." />
    <Aviso tipo="info">As chaves ficam cifradas no servidor. O cliente escolhe entre a própria conexão e as IAs que você disponibilizar aqui. O custo das conexões da plataforma é da sua conta no provedor.</Aviso>
    {q.isLoading ? <Carregando /> : q.error ? <Aviso>{q.error.message}</Aviso> : <div className="mt-5 grid items-start gap-5 xl:grid-cols-3">
      {(Object.keys(PROVEDORES_IA) as ProvedorIA[]).map((p) => {
        const c = q.data?.find((x) => x.provedor === p)
        return <FormConexao key={`${p}-${c?.updated_at ?? 'nova'}`} provedor={p} salva={c} aoSalvar={async () => { await qc.invalidateQueries({ queryKey: ['master-ias-plataforma'] }); await qc.invalidateQueries({ queryKey: ['ia-chaves'] }) }} />
      })}
    </div>}
  </>
}

function FormConexao({ provedor, salva, aoSalvar }: { provedor: ProvedorIA; salva?: Conexao; aoSalvar: () => Promise<void> }) {
  const [chave, setChave] = useState('')
  const [projeto, setProjeto] = useState('')
  const [regiao, setRegiao] = useState('')
  const [disponiveis, setDisponiveis] = useState(salva?.disponiveis ?? [])
  const [modelos, setModelos] = useState(salva?.modelos ?? [])
  const [modelo, setModelo] = useState(salva?.modelo ?? '')
  const [ativa, setAtiva] = useState(salva?.ativa ?? false)
  const [limite, setLimite] = useState(salva?.limite_mensal ?? 100)
  const [ocupado, setOcupado] = useState('')
  const [erro, setErro] = useState('')
  const [diagnostico, setDiagnostico] = useState('')
  const dados = () => ({ provedor, ...(chave.trim() ? { chave: chave.trim(), projeto, regiao } : {}), modelo, modelos, ativa, limite_mensal: limite })
  async function executar(acao: 'modelos' | 'salvar' | 'testar' | 'desativar') {
    setOcupado(acao); setErro(''); setDiagnostico('')
    try {
      const r = await api({ ...dados(), acao })
      if (acao === 'modelos') {
        const lista: string[] = r.modelos ?? []
        setDisponiveis(lista)
        const padrao = lista.includes(modelo) ? modelo : lista[0] ?? ''
        setModelo(padrao)
        setModelos([...new Set([padrao, ...modelos.filter((m) => lista.includes(m))])].filter(Boolean))
      } else if (acao === 'testar') setDiagnostico((r.resultados ?? []).map((x: { modelo: string; ok: boolean; erro?: string }) => `${x.modelo}: ${x.ok ? 'conexão confirmada' : x.erro}`).join('\n'))
      else { setChave(''); toast.success(acao === 'salvar' ? 'Conexão da plataforma salva.' : 'Conexão desativada.'); await aoSalvar() }
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.') } finally { setOcupado('') }
  }
  return <Card className="space-y-4 p-5">
    <div><h2 className="text-lg font-bold">{PROVEDORES_IA[provedor].nome}</h2><p className="text-sm text-muted-foreground">{salva ? `Chave ••••${salva.final} · ${salva.ativa ? 'disponível aos clientes' : 'desativada'}` : 'Nenhuma chave da plataforma cadastrada.'}</p></div>
    <Campo rotulo={salva ? 'Nova chave (opcional para trocar)' : 'Chave de API'} htmlFor={`master-chave-${provedor}`}>
      <InputSenha id={`master-chave-${provedor}`} value={chave} onChange={(e) => { setChave(e.target.value); setDisponiveis([]); setModelos([]); setAtiva(false) }} autoComplete="off" spellCheck={false} placeholder={PROVEDORES_IA[provedor].exemplo} />
    </Campo>
    {provedor === 'google' && <details className="text-sm"><summary>Vertex AI: projeto e região opcionais</summary><div className="mt-3 space-y-2"><Input value={projeto} onChange={(e) => setProjeto(e.target.value)} placeholder="ID do projeto" aria-label="ID do projeto da plataforma" /><Input value={regiao} onChange={(e) => setRegiao(e.target.value)} placeholder="Região" aria-label="Região da plataforma" /></div></details>}
    <Button variante="contorno" carregando={ocupado === 'modelos'} disabled={!!ocupado || (!chave.trim() && !salva)} onClick={() => executar('modelos')}>Consultar modelos desta chave</Button>
    {!!disponiveis.length && <>
      <Campo rotulo="Modelo padrão" htmlFor={`padrao-${provedor}`}><Select id={`padrao-${provedor}`} value={modelo} onChange={(e) => { setModelo(e.target.value); setModelos([...new Set([...modelos, e.target.value])]) }}>{disponiveis.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Campo>
      <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Modelos que o cliente pode escolher</legend><div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border p-3">
        {disponiveis.map((m) => <label key={m} className="flex gap-2 break-all text-xs"><input type="checkbox" className="accent-primary" checked={modelos.includes(m)} disabled={m === modelo} onChange={(e) => setModelos(e.target.checked ? [...modelos, m] : modelos.filter((x) => x !== m))} />{m}</label>)}
      </div></fieldset>
    </>}
    <Campo rotulo="Solicitações por organização / mês" htmlFor={`limite-${provedor}`}><Input id={`limite-${provedor}`} type="number" min={1} max={100000} value={limite} onChange={(e) => setLimite(Number(e.target.value))} /></Campo>
    <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} className="mt-1 accent-primary" />Disponibilizar aos clientes · custo da plataforma</label>
    {erro && <Aviso>{erro}</Aviso>}{diagnostico && <p className="whitespace-pre-wrap break-words text-sm">{diagnostico}</p>}
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => executar('salvar')} carregando={ocupado === 'salvar'} disabled={!!ocupado || !modelos.length}>Salvar configuração</Button>
      <Button variante="contorno" onClick={() => executar('testar')} carregando={ocupado === 'testar'} disabled={!!ocupado || !modelo}>Testar conexão</Button>
      {salva?.ativa && <Button variante="contorno" onClick={() => executar('desativar')} disabled={!!ocupado}>Desativar</Button>}
    </div>
  </Card>
}
