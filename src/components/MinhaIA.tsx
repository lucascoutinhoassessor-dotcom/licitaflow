import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, KeyRound, MessageSquarePlus, Sparkles, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { cn } from '@/lib/utils'
import { PROVEDORES_IA, type ChaveIA, type ProvedorIA } from '@/lib/minhaIA'
import { useChavesIA } from '@/hooks/useMinhaIA'
import { Aviso, Button, Campo, Input, InputSenha, Select } from '@/components/ui'
import { RoboFlutuante, RoboIA } from '@/components/RoboIA'
import { ChatMinhaIA, useConversa } from '@/components/ChatMinhaIA'
import { CreditosAssistente } from '@/components/AssistenteComercial'

/**
 * Robozinho flutuante "Minha IA". Sem a IA do cliente ligada, abre a tela de conexão (Claude, Gemini ou ChatGPT);
 * com ela ligada, abre a conversa, já com os dados da conta. A chave vai direto ao servidor, que testa, cifra e
 * guarda; o navegador nunca recebe a chave de volta.
 */
export default function MinhaIA() {
  const { org, podeAdministrar } = useOrg()
  const [aberto, setAberto] = useState(false)
  const [conexoes, setConexoes] = useState(false)
  const qc = useQueryClient()
  const chaves = useChavesIA()
  const conversa = useConversa(org?.id)
  // O assistente com a chave do cliente é independente da liberação da página de agentes da plataforma.
  if (!org) return null
  const ativa = chaves.data?.find((c) => c.ativa)
  const mostrarConexoes = conexoes || !ativa

  return (
    <>
      <RoboFlutuante
        ligado={!!ativa}
        escondido={aberto}
        aoAbrir={() => setAberto(true)}
        rotulo={ativa ? `Conversar com a sua IA (${PROVEDORES_IA[ativa.provedor].nome})` : 'Minha IA: ligar Claude, Gemini ou ChatGPT'}
      />

      <AnimatePresence>
        {aberto && (
          <motion.aside
            key="painel"
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', damping: 30, stiffness: 260 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-card text-card-foreground shadow-2xl sm:w-[440px]"
            aria-label="Minha IA"
          >
            <header className="flex items-center gap-3 border-b px-4 py-3">
              <RoboIA tamanho={36} ligado={!!ativa} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-tight">Minha IA</p>
                <p className="truncate text-xs text-muted-foreground">{ativa ? `${PROVEDORES_IA[ativa.provedor].nome} · ${ativa.modelo} · ${ativa.origem === 'plataforma' ? 'LicitaForce' : 'Sua chave'}` : 'Escolha sua IA ou uma IA do LicitaForce'}</p>
              </div>
              {ativa && !mostrarConexoes && conversa.mensagens.length > 0 && (
                <button type="button" onClick={conversa.nova} className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Nova conversa" title="Nova conversa"><MessageSquarePlus className="h-5 w-5" /></button>
              )}
              {ativa && (
                <button type="button" onClick={() => setConexoes(!conexoes)} className={cn('rounded-md p-2 hover:bg-muted', conexoes ? 'text-primary' : 'text-muted-foreground hover:text-foreground')} aria-label="Conexões de IA" title="Conexões de IA"><KeyRound className="h-5 w-5" /></button>
              )}
              <button type="button" onClick={() => setAberto(false)} className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Fechar"><X className="h-5 w-5" /></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {mostrarConexoes ? (
                <div className="p-4">
                  {!ativa && <p className="mb-4 text-sm text-muted-foreground">Ligue a sua conta do Claude, do Gemini ou do ChatGPT. Assim que conectar, esta tela vira uma conversa com a sua IA, já sabendo dos seus processos, prazos e editais no LicitaForce.</p>}
                  <PainelMinhaIA chaves={chaves.data ?? []} podeAdministrar={podeAdministrar} org={org.id}
                    aoMudar={async () => { await qc.invalidateQueries({ queryKey: ['ia-chaves', org.id] }); setConexoes(false) }} />
                  <CreditosAssistente org={org.id} podeAdministrar={podeAdministrar} />
                </div>
              ) : (
                <ChatMinhaIA org={org.id} conversa={conversa} ia={ativa!} />
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  )
}

function PainelMinhaIA({ chaves, podeAdministrar, org, aoMudar }: { chaves: ChaveIA[]; podeAdministrar: boolean; org: string; aoMudar: () => void }) {
  const ativa = chaves.find((c) => c.ativa)
  const [editando, setEditando] = useState<ProvedorIA | null>(null)
  const [ocupado, setOcupado] = useState('')

  async function rpc(nome: 'ia_ativar_chave' | 'ia_remover_chave', provedor: ProvedorIA | null, msg: string) {
    setOcupado(nome + provedor)
    const { error } = await supabase.rpc(nome, { p_org: org, p_provedor: provedor })
    setOcupado('')
    if (error) { toast.error(error.message); return }
    toast.success(msg); aoMudar()
  }

  return (
    <div className="space-y-4 text-sm">
      <div className={cn('flex items-start gap-3 rounded-lg border p-3', ativa ? 'border-emerald-500/40 bg-emerald-500/5' : 'bg-muted/40')}>
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div>
          <p className="font-medium">{ativa ? `Usando ${PROVEDORES_IA[ativa.provedor].nome} · ${ativa.origem === 'plataforma' ? 'fornecido pelo LicitaForce' : 'sua chave'}` : 'Escolha uma conexão abaixo'}</p>
          <p className="text-muted-foreground">
            {ativa?.origem === 'plataforma' ? `Modelo ${ativa.modelo}. Assistente fornecido pelo LicitaForce, usando a franquia do plano e depois os créditos extras pagos. Os agentes da plataforma têm configuração e limites separados.` : ativa
              ? `Modelo ${ativa.modelo}, chave terminada em ${ativa.final}. O assistente usa sua conta no provedor, sem consumir créditos do LicitaForce. Leitor e Jurídico usam a conexão dos agentes da plataforma e os limites do plano.`
              : 'Conecte sua chave para usar o assistente ou escolha uma conexão oferecida pelo LicitaForce. Os agentes da plataforma têm configuração separada.'}
          </p>
          {ativa && ativa.origem !== 'plataforma' && podeAdministrar && (
            <button type="button" className="mt-1 text-xs font-semibold text-primary hover:underline" disabled={!!ocupado} onClick={() => rpc('ia_ativar_chave', null, 'Voltou para a IA do LicitaForce.')}>
              Desativar minha chave no assistente
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3">
        {(Object.keys(PROVEDORES_IA) as ProvedorIA[]).map((id) => {
          const p = PROVEDORES_IA[id]
          const salva = chaves.find((c) => c.provedor === id && c.origem !== 'plataforma')
          return (
            <div key={id} className={cn('flex flex-col gap-2 rounded-lg border p-3', salva?.ativa && 'border-emerald-500/60')}>
              <p className="font-semibold">{p.nome}</p>
              <p className="text-xs text-muted-foreground">{salva ? `Chave ••••${salva.final} · ${salva.modelo}` : 'Nenhuma chave cadastrada.'}</p>
              {salva?.ativa && <p className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" />Em uso</p>}
              {salva && podeAdministrar && <SeletorModelo key={salva.updated_at} versao={salva.updated_at} org={org} provedor={id} atual={salva.modelo} aoMudar={aoMudar} />}
              {salva && podeAdministrar && <TestarConexao org={org} provedor={id} aoMudar={aoMudar} />}
              {podeAdministrar && (
                <div className="mt-auto flex flex-wrap gap-2">
                  {salva && !salva.ativa && <Button tamanho="sm" carregando={ocupado === 'ia_ativar_chave' + id} onClick={() => rpc('ia_ativar_chave', id, `${p.curto} ativado.`)}>Usar</Button>}
                  <Button tamanho="sm" variante="contorno" onClick={() => setEditando(id)}><KeyRound className="h-3.5 w-3.5" />{salva ? 'Trocar' : 'Ligar'}</Button>
                  {salva && <Button tamanho="sm" variante="contorno" aria-label={`Remover chave da ${p.nome}`} carregando={ocupado === 'ia_remover_chave' + id} onClick={() => rpc('ia_remover_chave', id, 'Chave removida.')}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <section className="space-y-3 border-t pt-4" aria-label="IAs do LicitaForce">
        <h3 className="font-bold">IAs disponibilizadas pelo LicitaForce</h3>
        <p className="text-xs text-muted-foreground">Você também pode usar uma conexão da plataforma, dentro da disponibilidade e dos limites oferecidos.</p>
        {chaves.filter((c) => c.origem === 'plataforma').length === 0 && <p className="text-sm">Nenhuma IA da plataforma está disponível neste momento.</p>}
        {chaves.filter((c) => c.origem === 'plataforma').map((c) => <ConexaoPlataforma key={`${c.provedor}-${c.updated_at}-${c.modelo}`} conexao={c} org={org} podeAdministrar={podeAdministrar} aoMudar={aoMudar} />)}
      </section>

      {editando && <FormChave provedor={editando} org={org} aoSalvar={() => { setEditando(null); aoMudar() }} aoCancelar={() => setEditando(null)} />}

      {!podeAdministrar && <Aviso tipo="info">Só o dono ou um administrador da organização liga ou troca a IA.</Aviso>}
      <p className="text-xs text-muted-foreground">
        A assinatura Pro, Plus ou Advanced do aplicativo (claude.ai, ChatGPT, Gemini) não serve aqui: é preciso uma <strong>chave de API</strong>,
        cobrada à parte pelo provedor conforme o uso. A chave é testada, guardada cifrada no servidor e nunca volta a aparecer na tela.
      </p>
    </div>
  )
}

function FormChave({ provedor, org, aoSalvar, aoCancelar }: { provedor: ProvedorIA; org: string; aoSalvar: () => void; aoCancelar: () => void }) {
  const p = PROVEDORES_IA[provedor]
  const [chave, setChave] = useState('')
  const [projeto, setProjeto] = useState('')
  const [regiao, setRegiao] = useState('')
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)

  async function salvar() {
    setOcupado(true); setErro('')
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=chave&org=${org}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ provedor, chave: chave.trim(), ...(provedor === 'google' && projeto.trim() ? { projeto: projeto.trim(), regiao: regiao.trim() } : {}) }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível salvar a chave.')
      setChave('')
      if (corpo?.funcionou === false) toast.warning(`${p.nome} ligado, mas nenhum modelo respondeu ao teste agora (limite de pedidos do provedor). Use "Testar conexão" daqui a pouco.`, { duration: 10_000 })
      else toast.success(`${p.nome} ligado com o modelo ${corpo?.modelo ?? ''}, que respondeu ao teste. Já pode conversar com o robô.`)
      aoSalvar()
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar a chave.') } finally { setOcupado(false) }
  }

  return (
    <div className="space-y-3 rounded-lg border border-primary/40 p-4">
      <p className="font-semibold">Ligar {p.nome}</p>
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>Abra o painel da {p.empresa} e crie uma chave de API: <a href={p.painel} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">{p.painelTexto}<ExternalLink className="h-3 w-3" /></a></li>
        <li>Coloque crédito ou um meio de pagamento na conta da {p.empresa}.</li>
        <li>Cole a chave abaixo (nunca em conversas ou e-mails). Ela é testada antes de ser salva.</li>
      </ol>
      <Campo rotulo="Chave de API" htmlFor="ia-chave">
        <InputSenha id="ia-chave" value={chave} onChange={(e) => setChave(e.target.value)} placeholder={p.exemplo} autoComplete="off" spellCheck={false} />
      </Campo>
      {provedor === 'google' && (
        <div className="space-y-3 rounded-md bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">
            Chaves do Google AI Studio, incluindo as que começam com <strong>AQ.</strong>, funcionam sem preencher estes campos.
            Informe projeto e região somente se você usa a Vertex AI do Google Cloud.
          </p>
          <Campo rotulo="ID do projeto do Google Cloud (opcional)" htmlFor="ia-projeto">
            <Input id="ia-projeto" value={projeto} onChange={(e) => setProjeto(e.target.value)} placeholder="meu-projeto-123" autoComplete="off" spellCheck={false} />
          </Campo>
          <Campo rotulo="Região (opcional)" htmlFor="ia-regiao" ajuda="Em branco tenta global e us-central1. Ex.: southamerica-east1 (São Paulo).">
            <Input id="ia-regiao" value={regiao} onChange={(e) => setRegiao(e.target.value)} placeholder="global" autoComplete="off" spellCheck={false} />
          </Campo>
        </div>
      )}
      <p className="text-xs text-muted-foreground">O modelo é escolhido sozinho: o LicitaForce pergunta à {p.empresa} quais modelos a sua chave pode usar e liga o mais completo. Dá para trocar depois.</p>
      {erro && <Aviso>{erro}</Aviso>}
      <div className="flex gap-2">
        <Button onClick={salvar} carregando={ocupado} disabled={chave.trim().length < 20}>Testar e salvar</Button>
        <Button variante="contorno" onClick={aoCancelar}>Cancelar</Button>
      </div>
    </div>
  )
}

/** Trocar o modelo de uma chave já salva: a lista vem do próprio provedor. */
function SeletorModelo({ org, provedor, atual, versao, aoMudar }: { org: string; provedor: ProvedorIA; atual: string; versao: string; aoMudar: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  async function chamar(corpo: Record<string, string>) {
    const { data } = await supabase.auth.getSession()
    if (!data.session) throw new Error('Entre na sua conta.')
    const r = await fetch(`/api/agentes?agente=chave&org=${org}`, { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ provedor, ...corpo }) })
    const j = await r.json().catch(() => null)
    if (!r.ok) throw new Error(j?.error ?? 'Não foi possível falar com o provedor.')
    return j
  }
  const q = useQuery({ queryKey: ['ia-modelos-chave', org, provedor, versao], staleTime: 60_000, retry: false, queryFn: async () => (await chamar({ acao: 'modelos' })).modelos as string[] })
  const modelos = q.data ?? []
  async function trocar(modelo: string) {
    setOcupado(true)
    try { await chamar({ acao: 'modelo', modelo }); toast.success(`Modelo trocado para ${modelo}.`); aoMudar() } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro') } finally { setOcupado(false) }
  }
  return (
    <div className="space-y-1">
      <label className="block text-xs font-semibold" htmlFor={`modelo-${provedor}`}>Modelos disponíveis nesta chave</label>
      <Select id={`modelo-${provedor}`} value={atual} disabled={ocupado || q.isFetching || !modelos.length} onChange={(e) => void trocar(e.target.value)} className="h-9 text-xs" aria-label={`Modelo da IA ${PROVEDORES_IA[provedor].nome}`}>
        {!modelos.includes(atual) && <option value={atual}>{atual} · atual, fora da lista</option>}
        {modelos.map((m) => <option key={m} value={m}>{m}</option>)}
      </Select>
      {q.error && <p className="text-xs text-destructive">{q.error.message}</p>}
      <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching} className="text-xs text-primary">{q.isFetching ? 'Consultando o provedor…' : `Atualizar lista (${modelos.length})`}</button>
    </div>
  )
}

function ConexaoPlataforma({ conexao: c, org, podeAdministrar, aoMudar }: { conexao: ChaveIA; org: string; podeAdministrar: boolean; aoMudar: () => void }) {
  const [modelo, setModelo] = useState(c.modelo)
  const [ocupado, setOcupado] = useState(false)
  async function usar() {
    setOcupado(true)
    try {
      const { error } = await supabase.rpc('ia_escolher_plataforma', { p_org: org, p_provedor: c.provedor, p_modelo: modelo })
      if (error) throw error
      toast.success(`Usando ${PROVEDORES_IA[c.provedor].nome} fornecido pelo LicitaForce.`)
      aoMudar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível mudar a conexão.') } finally { setOcupado(false) }
  }
  return <div className={cn('space-y-2 rounded-lg border p-3', c.ativa && 'border-emerald-500/60')}>
    <p className="font-bold">{PROVEDORES_IA[c.provedor].nome} · LicitaForce {c.ativa && <span className="text-emerald-600">· em uso</span>}</p>
      <p className="text-xs">{c.usadas ?? 0} de {c.limite_mensal ?? 'sem limite'} créditos da franquia mensal. Créditos extras: {c.saldo_extra ?? 0}.</p>
    <Select value={modelo} onChange={(e) => setModelo(e.target.value)} disabled={!podeAdministrar || ocupado} aria-label={`Modelo ${PROVEDORES_IA[c.provedor].nome} do LicitaForce`}>
      {(c.modelos ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
    </Select>
    {podeAdministrar && <Button tamanho="sm" carregando={ocupado} onClick={usar} disabled={c.ativa && modelo === c.modelo}>Usar esta IA</Button>}
  </div>
}

interface ResultadoTeste { modelo: string; ok: boolean; erro?: string }

/** Testa de verdade os modelos da chave salva e passa a usar o primeiro que responde. */
function TestarConexao({ org, provedor, aoMudar }: { org: string; provedor: ProvedorIA; aoMudar: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  const [resultados, setResultados] = useState<ResultadoTeste[] | null>(null)
  const [resumo, setResumo] = useState('')
  async function testar() {
    setOcupado(true); setResultados(null); setResumo('')
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=chave&org=${org}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'diagnosticar', provedor }),
      })
      const j = await r.json().catch(() => null)
      if (!r.ok) throw new Error(j?.error ?? 'Não foi possível testar agora.')
      setResultados(j.resultados ?? [])
      setResumo(j.ok ? (j.trocou ? `Funcionando. Passei a usar o ${j.modelo}, que respondeu.` : `Funcionando com o ${j.modelo}.`) : 'Nenhum modelo respondeu agora. Veja o motivo abaixo.')
      if (j.trocou) aoMudar()
    } catch (e) { setResumo(e instanceof Error ? e.message : 'Não foi possível testar agora.') } finally { setOcupado(false) }
  }
  return (
    <div className="space-y-1.5">
      <button type="button" onClick={testar} disabled={ocupado} className="text-xs font-medium text-primary hover:underline disabled:opacity-50">{ocupado ? 'Testando os modelos…' : 'Testar conexão'}</button>
      {resumo && <p className="text-xs">{resumo}</p>}
      {resultados && resultados.length > 0 && (
        <ul className="space-y-0.5 text-[11px]">
          {resultados.map((r) => (
            <li key={r.modelo} className={r.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>{r.ok ? '✓' : '✗'} {r.modelo}{r.erro ? ` — ${r.erro}` : ''}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
