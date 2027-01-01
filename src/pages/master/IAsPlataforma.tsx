import { CentralAssistentesWhatsapp } from './CentralAssistentesWhatsapp'
import { centralConsultasInternasAtivas, centralPainelAtivo } from '@/lib/centralGate'
import {CotaGratuitaCentral} from './CotaGratuitaCentral'
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import CentralInteligenciaDesativada from './CentralInteligenciaDesativada'
import { ExternalLink } from 'lucide-react'
import { AssistenteComercialMaster } from '@/components/AssistenteComercial'
import GeminiPorCliente from '@/components/master/GeminiPorCliente'
import PassoAPassoFornecedores from '@/components/master/PassoAPassoFornecedores'
import FilaIAs from '@/components/master/FilaIAs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { PROVEDORES_IA, type ProvedorIA } from '@/lib/minhaIA'
import { Aviso, Button, CabecalhoPagina, Campo, Card, Carregando, Input, InputSenha, Select } from '@/components/ui'

interface Conexao { provedor: ProvedorIA | 'fila'; modelo: string; modelos: string[]; disponiveis: string[]; final: string; ativa: boolean; limite_mensal: number; updated_at: string }
const PROVEDORES: ProvedorIA[] = ['google', 'anthropic', 'openai']
const LINK_GUIA = 'font-semibold text-primary underline underline-offset-2'

const PORTAIS_PROVEDOR: Record<ProvedorIA, { acao: string; criar: string; ajuda: string; documentacao: string }> = {
  google: { acao: 'Abrir chaves no Google AI Studio', criar: 'Abra o Google AI Studio, escolha seu projeto e use “Criar chave de API”. Para uma chave do Vertex AI, preencha o projeto e a região no formulário.', ajuda: 'Guia da API Gemini', documentacao: 'https://ai.google.dev/gemini-api/docs/api-key' },
  anthropic: { acao: 'Abrir chaves no Console Anthropic', criar: 'Abra o Console Anthropic, escolha o workspace e use “Create Key” na página de chaves.', ajuda: 'Guia da API Claude', documentacao: 'https://platform.claude.com/docs/en/get-started' },
  openai: { acao: 'Abrir chaves na plataforma OpenAI', criar: 'Abra a plataforma OpenAI, escolha o projeto e use “Create new secret key”.', ajuda: 'Guia da API OpenAI', documentacao: 'https://platform.openai.com/docs/quickstart' },
}

function LinkProvedor({ href, children }: { href: string; children: string }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={`${LINK_GUIA} inline-flex items-center gap-1`}>
    {children}<ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  </a>
}

function GuiaIA({ agentes, conexao }: { agentes: boolean; conexao?: Conexao }) {
  return <Card className="mt-5 space-y-3 p-5 text-sm">
    <h2 className="text-lg font-bold">Passo a passo {agentes ? 'dos agentes' : 'do assistente'}</h2>
    {conexao && <p className="text-muted-foreground">{conexao.provedor === 'fila' ? 'A fila de IAs' : PROVEDORES_IA[conexao.provedor].nome} está {agentes ? 'em uso nos agentes' : 'ativo no assistente'} com {conexao.provedor === 'fila' ? <>as IAs <strong className="break-all text-foreground">{conexao.modelos.map((m) => m.replace('|', ' · ')).join(' → ')}</strong></> : <>o modelo <strong className="break-all text-foreground">{conexao.modelo}</strong></>}. A conexão cadastrada pode ser testada no cartão do provedor.</p>}
    <ol className="list-decimal space-y-2 pl-5">
      <li>Abra o cartão para consultar os modelos, testar e salvar a conexão. <span className="inline-flex flex-wrap gap-x-3 gap-y-1">{PROVEDORES.map((p) => <a className={LINK_GUIA} key={p} href={`#conexao-${p}`}>{PROVEDORES_IA[p].nome}</a>)}</span></li>
      <li>Confira a liberação em <Link className={LINK_GUIA} to="/master/funcionalidades">Funcionalidades</Link> e ajuste os limites em <Link className={LINK_GUIA} to="/master/planos">Planos e franquias</Link>.</li>
      {agentes ? <li>Teste o fluxo em <Link className={LINK_GUIA} to="/app/oportunidades">Oportunidades</Link> → “Ler edital com IA”, <Link className={LINK_GUIA} to="/app/juridico/impugnacao">Jurídico</Link> ou <Link className={LINK_GUIA} to="/master/fornecedores">Fornecedores pelo Master</Link>.</li>
        : <li>Configure a liberação comercial em <a className={LINK_GUIA} href="#condicoes-assistente">Franquias e pacotes</a>. Para testar, abra o robô Minha IA em uma conta cliente com acesso.</li>}
      <li>Confira as solicitações realizadas em <Link className={LINK_GUIA} to="/master/consumo-ia">Consumo de IA</Link>.</li>
    </ol>
  </Card>
}
async function api(corpo?: Record<string, unknown>, destino = 'assistente') {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre no console master.')
  const r = await fetch(`/api/agentes?agente=plataforma&destino=${destino}`, { method: corpo ? 'POST' : 'GET', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(j?.error ?? 'Não foi possível consultar as conexões.')
  return j
}

export default function IAsPlataforma() {
  const { pathname, hash } = useLocation()
  const destino = pathname.endsWith('ias-agentes') ? 'agentes' : 'assistente'
  const agentes = destino === 'agentes'
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['master-ias-plataforma', destino], queryFn: async () => (await api(undefined, destino)).conexoes as Conexao[], retry: false })
  useEffect(() => {
    if (q.isSuccess && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [q.isSuccess, hash])
  return <>
    <CabecalhoPagina titulo={agentes ? 'IA dos agentes da plataforma' : 'IA do assistente dos clientes'} descricao={agentes ? 'Conexão exclusiva do Leitor de editais, do Jurídico com IA e dos Fornecedores com IA. Cada agente respeita a liberação e os limites dos planos.' : 'Conexões oferecidas no robô, franquias dos planos e venda de pacotes adicionais. A chave própria continua sendo opção do cliente.'} />
    <nav aria-label="Configuração de IA" className="mb-4 flex flex-wrap gap-2 text-sm font-semibold">
      <NavLink to="/master/ias-agentes" className={({ isActive }) => `rounded-full border px-4 py-2 ${isActive ? 'bg-primary text-primary-foreground' : 'text-primary'}`}>Agentes da plataforma</NavLink>
      <NavLink to="/master/ias" end className={({ isActive }) => `rounded-full border px-4 py-2 ${isActive ? 'bg-primary text-primary-foreground' : 'text-primary'}`}>Assistente dos clientes</NavLink>
    </nav>
    {agentes && (centralConsultasInternasAtivas() ? <>{centralPainelAtivo() && <CotaGratuitaCentral />}<CentralAssistentesWhatsapp /></> : <CentralInteligenciaDesativada />)}
    <GuiaIA agentes={agentes} conexao={q.data?.find((c) => c.ativa)} />
    {agentes && q.isSuccess && <div className="mt-5"><FilaIAs key={q.data.find((x) => x.provedor === 'fila')?.updated_at ?? 'nova'} salva={q.data.find((x) => x.provedor === 'fila')} aoSalvar={async () => { await qc.invalidateQueries({ queryKey: ['master-ias-plataforma'] }) }} /></div>}
    {q.isLoading ? <Carregando /> : q.error ? <Aviso>{q.error.message}</Aviso> : <div className="mt-5 grid items-start gap-5 xl:grid-cols-3">
      {PROVEDORES.map((p) => {
        const c = q.data?.find((x) => x.provedor === p)
        return <FormConexao key={`${destino}-${p}-${c?.updated_at ?? 'nova'}`} destino={destino} provedor={p} salva={c} aoSalvar={async () => { await qc.invalidateQueries({ queryKey: ['master-ias-plataforma'] }); await qc.invalidateQueries({ queryKey: ['ia-chaves'] }) }} />
      })}
    </div>}
    <div className="mt-5"><GeminiPorCliente key={destino} destino={destino} /></div>
    {agentes ? <div className="mt-5"><PassoAPassoFornecedores /></div> : <div id="condicoes-assistente" className="scroll-mt-24"><AssistenteComercialMaster /></div>}
  </>
}

function FormConexao({ provedor, salva, destino, aoSalvar }: { provedor: ProvedorIA; salva?: Conexao; destino: string; aoSalvar: () => Promise<void> }) {
  const [chave, setChave] = useState('')
  const [projeto, setProjeto] = useState('')
  const [regiao, setRegiao] = useState('')
  const [disponiveis, setDisponiveis] = useState(salva?.disponiveis ?? [])
  const [modelos, setModelos] = useState(salva?.modelos ?? [])
  const [modelo, setModelo] = useState(salva?.modelo ?? '')
  const [ativa, setAtiva] = useState(salva?.ativa ?? false)
  const [ocupado, setOcupado] = useState('')
  const [erro, setErro] = useState('')
  const [diagnostico, setDiagnostico] = useState('')
  const agentes = destino === 'agentes'
  const portal = PORTAIS_PROVEDOR[provedor]
  const dados = () => ({ provedor, ...(chave.trim() ? { chave: chave.trim(), projeto, regiao } : {}), modelo, modelos, ativa })
  async function executar(acao: 'modelos' | 'salvar' | 'testar' | 'desativar') {
    setOcupado(acao); setErro(''); setDiagnostico('')
    try {
      const r = await api({ ...dados(), acao }, destino)
      if (acao === 'modelos') {
        const lista: string[] = r.modelos ?? []
        setDisponiveis(lista)
        const padrao = lista.includes(modelo) ? modelo : lista[0] ?? ''
        setModelo(padrao)
        setModelos([...new Set([padrao, ...modelos.filter((m) => lista.includes(m))])].filter(Boolean))
      } else if (acao === 'testar') setDiagnostico((r.resultados ?? []).map((x: { modelo: string; ok: boolean; erro?: string }) => `${x.modelo}: ${x.ok ? 'conexão confirmada' : x.erro}`).join('\n'))
      else {
        setChave('')
        if (acao === 'salvar' && !ativa) toast.warning('Conexão salva, mas desativada: a IA não responde por ela. Ligue o botão de ativar e salve de novo.')
        else toast.success(acao === 'salvar' ? 'Conexão salva e ativa.' : 'Conexão desativada.')
        await aoSalvar()
      }
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.') } finally { setOcupado('') }
  }
  return <Card id={`conexao-${provedor}`} className="scroll-mt-24 space-y-4 p-5">
    <div><h2 className="text-lg font-bold">{PROVEDORES_IA[provedor].nome}</h2><p className="text-sm text-muted-foreground">{salva ? `Chave ••••${salva.final} · ${salva.ativa ? agentes ? 'em uso nos agentes' : 'disponível no assistente' : 'desativada'}` : 'Nenhuma chave cadastrada nesta aba.'}</p></div>
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Como configurar e testar {PROVEDORES_IA[provedor].nome}</summary>
      <ol className="mt-2 list-decimal space-y-2 pl-5 text-muted-foreground">
        <li>{salva && 'Para usar a chave salva, deixe “Nova chave” em branco. Para trocá-la, gere outra no provedor. '}{portal.criar} <LinkProvedor href={PROVEDORES_IA[provedor].painel}>{portal.acao}</LinkProvedor></li>
        <li>{salva ? 'Use “Consultar modelos desta chave” para atualizar a lista.' : 'Cole a chave de API e clique em “Consultar modelos desta chave”.'} Escolha um modelo padrão.</li>
        <li>Clique em “Testar conexão”. Quando o teste confirmar, {agentes ? 'marque “Usar esta conexão nos agentes da plataforma”' : 'marque “Oferecer esta conexão no assistente dos clientes”'} e salve a configuração.</li>
      </ol>
      <p className="mt-2"><LinkProvedor href={portal.documentacao}>{portal.ajuda}</LinkProvedor></p>
    </details>
    <Campo rotulo={salva ? 'Nova chave (opcional para trocar)' : 'Chave de API'} htmlFor={`master-chave-${provedor}`}>
      <InputSenha id={`master-chave-${provedor}`} value={chave} onChange={(e) => { setChave(e.target.value); setDisponiveis([]); setModelos([]) }} autoComplete="off" spellCheck={false} placeholder={PROVEDORES_IA[provedor].exemplo} />
    </Campo>
    {provedor === 'google' && <details className="text-sm"><summary>Vertex AI: projeto e região opcionais</summary><div className="mt-3 space-y-2"><Input value={projeto} onChange={(e) => setProjeto(e.target.value)} placeholder="ID do projeto" aria-label="ID do projeto da plataforma" /><Input value={regiao} onChange={(e) => setRegiao(e.target.value)} placeholder="Região" aria-label="Região da plataforma" /></div></details>}
    <Button variante="contorno" carregando={ocupado === 'modelos'} disabled={!!ocupado || (!chave.trim() && !salva)} onClick={() => executar('modelos')}>Consultar modelos desta chave</Button>
    {!!disponiveis.length && <>
      <Campo rotulo="Modelo padrão" htmlFor={`padrao-${provedor}`}><Select id={`padrao-${provedor}`} value={modelo} onChange={(e) => { setModelo(e.target.value); setModelos([...new Set([...modelos, e.target.value])]) }}>{disponiveis.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Campo>
      {!agentes && <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Modelos que o cliente pode escolher</legend><div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border p-3">
        {disponiveis.map((m) => <label key={m} className="flex gap-2 break-all text-xs"><input type="checkbox" className="accent-primary" checked={modelos.includes(m)} disabled={m === modelo} onChange={(e) => setModelos(e.target.checked ? [...modelos, m] : modelos.filter((x) => x !== m))} />{m}</label>)}
      </div></fieldset>}
    </>}
    <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" role="switch" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} className="mt-1 accent-primary" />{provedor === 'google' ? 'Ativar conexão para clientes autorizados no Gemini' : destino === 'agentes' ? 'Usar esta conexão nos agentes da plataforma' : 'Oferecer esta conexão no assistente dos clientes'}</label>
    <p className="text-xs text-muted-foreground">{provedor === 'google' ? (agentes ? 'Autorize cada cliente abaixo. Ao ativar o Gemini, a conexão anterior dos agentes é desativada.' : 'Autorize cada cliente abaixo. A franquia e os créditos do cliente continuam valendo.') : destino === 'agentes' ? 'O Leitor, o Jurídico e os Fornecedores com IA passam a usar esta conexão, respeitando os limites dos planos. A conexão anterior dos agentes é desativada.' : 'Esta conexão aparece em Minha IA quando o uso do assistente estiver liberado nas condições comerciais abaixo. A franquia vem do plano; pacotes extras têm saldo próprio.'} Ativar faz um pequeno teste no provedor.</p>
    {erro && <Aviso>{erro}</Aviso>}{diagnostico && <p className="whitespace-pre-wrap break-words text-sm">{diagnostico}</p>}
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => executar('salvar')} carregando={ocupado === 'salvar'} disabled={!!ocupado || !modelos.length}>Salvar configuração</Button>
      <Button variante="contorno" onClick={() => executar('testar')} carregando={ocupado === 'testar'} disabled={!!ocupado || !modelo}>Testar conexão</Button>
      {salva?.ativa && <Button variante="contorno" onClick={() => executar('desativar')} disabled={!!ocupado}>Desativar</Button>}
    </div>
  </Card>
}
