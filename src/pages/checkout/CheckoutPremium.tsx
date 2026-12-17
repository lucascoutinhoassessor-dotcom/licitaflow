import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Check, CheckCircle2, ChevronDown, Copy, CreditCard, Loader2, Lock, Pencil, QrCode, ShieldCheck, Ticket } from 'lucide-react'
import { descontoCupom, guardarCupomPendente, lerCupomPendente, normalizarCupom, previaCupom, rotuloCupomCliente } from '@/lib/cupom'
import { useAuth } from '@/providers/AuthProvider'
import { useCatalogoPlanos, type PlanoCatalogo } from '@/hooks/useCatalogoPlanos'
import { supabase, mensagemErro } from '@/lib/supabase'
import { carregarAssinatura, pagamentoAPI } from '@/lib/pagamentos'
import { formatarData, formatarMoeda, apenasDigitos } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CAMINHO_PAINEL_CLIENTE } from '@/lib/pwa'
import { Logo } from '@/components/ui'
import { textoEmpresas, textoProcessos, textoUsuarios } from '@/lib/planos'
import {
  bandeira, cartaoValido, documentoValido, lerValidade, mascaraCartao, mascaraCep, mascaraDocumento,
  mascaraTelefone, mascaraValidade, precoCiclo, type Ciclo,
  acessoPerdido,
} from '@/lib/checkout'
import './CheckoutPremium.css'

interface PagamentoAsaas {
  id: string; pago: boolean; status: string; forma: string; valor_centavos: number; vencimento: string
  pix: { imagem: string; codigo: string; expira_em: string } | null
  aviso: string | null
  link_fatura?: string | null
}
type ConsultaPagamento = PagamentoAsaas & { aguardando_fatura?: boolean; cartao_disponivel?: boolean }
type Metodo = 'pix' | 'cartao'
type DadosCobranca = { nome: string; email: string; documento: string; telefone: string }
const CHAVE_PEDIDO = (email: string) => `lf-pedido:${email.trim().toLowerCase()}`
const brl = (c: number) => formatarMoeda(c / 100)
const emailValido = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
const telefoneValido = (v: string) => [10, 11].includes(apenasDigitos(v).length)

// ---------------------------------------------------------------- peças visuais
function Rotulo({ htmlFor, children, extra }: { htmlFor: string; children: ReactNode; extra?: ReactNode }) {
  return <label htmlFor={htmlFor} className="mb-1.5 flex items-center justify-between text-[13px] font-medium text-foreground/80">{children}{extra}</label>
}
function Entrada(props: React.InputHTMLAttributes<HTMLInputElement> & { invalido?: boolean }) {
  const { invalido, className, ...resto } = props
  return <input {...resto} aria-invalid={invalido || undefined} className={cn(
    'lf-checkout-input h-12 w-full rounded-lg border px-3.5 text-base outline-none transition placeholder:text-muted-foreground/60',
    'focus:border-primary focus:ring-4 focus:ring-primary/15 disabled:opacity-60',
    invalido ? 'border-destructive/70' : 'border-border', className)} />
}
function Bloco({ numero, titulo, children, acao, apagado }: { numero: number; titulo: string; children: ReactNode; acao?: ReactNode; apagado?: boolean }) {
  return <section className={cn('lf-checkout-section min-w-0', apagado && 'lf-checkout-section-pending')}>
    <div className="mb-5 flex flex-wrap items-center gap-3">
      <span aria-hidden className="lf-checkout-step">{String(numero).padStart(2, '0')}</span>
      <h2 className="min-w-0 flex-1 text-lg font-semibold tracking-tight">{titulo}</h2>
      {acao}
    </div>
    {children}
  </section>
}
function Erro({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{children}</div>
}

function CamposCobranca({ dados, mudar, contato, validar, ocupado }: {
  dados: DadosCobranca; mudar: (dados: DadosCobranca) => void; contato: boolean; validar: boolean; ocupado: boolean
}) {
  return <fieldset disabled={ocupado} className="grid gap-4 sm:grid-cols-2">
    {contato && <>
      <div><Rotulo htmlFor="ck-pagador">Nome ou razão social do pagador</Rotulo><Entrada id="ck-pagador" autoComplete="billing name" maxLength={150} value={dados.nome} invalido={validar && dados.nome.trim().length < 2} onChange={e => mudar({ ...dados, nome: e.target.value })} /></div>
      <div><Rotulo htmlFor="ck-email-cobranca">E-mail da cobrança</Rotulo><Entrada id="ck-email-cobranca" type="email" autoComplete="billing email" maxLength={254} value={dados.email} invalido={validar && !emailValido(dados.email)} onChange={e => mudar({ ...dados, email: e.target.value })} /></div>
    </>}
    <div><Rotulo htmlFor="ck-doc" extra={<span className="text-xs font-normal text-muted-foreground">de quem paga</span>}>CPF ou CNPJ</Rotulo><Entrada id="ck-doc" inputMode="numeric" value={dados.documento} invalido={validar && !documentoValido(dados.documento)} onChange={e => mudar({ ...dados, documento: mascaraDocumento(e.target.value) })} placeholder="000.000.000-00" /></div>
    <div><Rotulo htmlFor="ck-tel">WhatsApp</Rotulo><Entrada id="ck-tel" inputMode="tel" autoComplete="billing tel" value={dados.telefone} invalido={validar && !telefoneValido(dados.telefone)} onChange={e => mudar({ ...dados, telefone: mascaraTelefone(e.target.value) })} placeholder="(00) 00000-0000" /></div>
  </fieldset>
}

// ---------------------------------------------------------------- página
export default function CheckoutPremium() {
  const { user, carregando: carregandoAuth, sair } = useAuth()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const catalogo = useCatalogoPlanos(true)
  const planos = useMemo(() => (catalogo.data ?? []).filter(p => !['trial', 'cancelado'].includes(p.id) && p.ativo && p.mensal_centavos >= 100), [catalogo.data])

  const [planoId, setPlanoId] = useState(params.get('plano') || '')
  const [ciclo, setCiclo] = useState<Ciclo>(params.get('ciclo') === 'mensal' ? 'mensal' : 'anual')
  const plano = planos.find(p => p.id === planoId) ?? planos.find(p => p.id === 'profissional') ?? planos[0]
  const preco = plano ? precoCiclo(plano, ciclo) : null
  const melhorPct = Math.max(0, ...planos.map(p => precoCiclo(p, 'anual').economiaPct))

  const [dados, setDados] = useState({ nome: '', email: '', empresa: '', documento: '', telefone: '', tipo: 'fornecedor' })
  const [erroDados, setErroDados] = useState<ReactNode>('')
  const [enviando, setEnviando] = useState(false)
  const [tentouEnviar, setTentouEnviar] = useState(false)
  const [org, setOrg] = useState(params.get('org') || '')
  const [pedido, setPedido] = useState<{ id: string; org: string; plano: string; ciclo: Ciclo; cupom: string | null } | null>(null)
  const [metodo, setMetodo] = useState<Metodo>('pix')
  const [escolhaInicial, setEscolhaInicial] = useState<Metodo | null>(null)
  const [pedidoPix, setPedidoPix] = useState<string | null>(null)
  const [rascunhoCobranca, setRascunhoCobranca] = useState<DadosCobranca | null>(null)
  const ultimoUsuario = useRef<string | null>(null)
  const [acaoCobranca, setAcaoCobranca] = useState<'abrir' | 'salvar' | null>(null)

  // ------------------------------------------------ cupom (digitado ou vindo do link ?cupom=)
  const [cupomCodigo, setCupomCodigo] = useState<string | null>(() => normalizarCupom(params.get('cupom')) ?? lerCupomPendente())
  const [cupomCampo, setCupomCampo] = useState(cupomCodigo ?? '')
  useEffect(() => { if (cupomCodigo) guardarCupomPendente(cupomCodigo) }, [cupomCodigo])
  const previa = useQuery({ queryKey: ['previa-cupom', cupomCodigo], enabled: !!cupomCodigo, retry: false, staleTime: 300_000, queryFn: () => previaCupom(cupomCodigo!) })
  const cupomInfo = cupomCodigo ? previa.data ?? null : null
  const cupomOutroPlano = !!cupomInfo && cupomInfo.tipo !== 'dias' && !!cupomInfo.plano && !!plano && cupomInfo.plano !== plano.id
  const cupomNoPedido = cupomInfo && cupomInfo.tipo !== 'dias' && !cupomOutroPlano ? cupomInfo.codigo : null
  function aplicarCupom(e?: FormEvent) {
    e?.preventDefault()
    const c = normalizarCupom(cupomCampo)
    if (!c) { toast.error('Digite um código de cupom válido.'); return }
    setCupomCodigo(c)
  }
  function removerCupom() { setCupomCodigo(null); setCupomCampo(''); guardarCupomPendente(null) }

  // Conta logada: descobre a organização administrada e um pedido em aberto, para continuar de onde parou.
  const conta = useQuery({
    queryKey: ['checkout-conta', user?.id, org],
    enabled: !!user, staleTime: 0, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.from('memberships').select('org_id,papel,organizations(nome,tipo)').eq('user_id', user!.id)
      if (error) throw error
      const admins = (data ?? []).filter(m => ['owner', 'admin'].includes(m.papel))
      const escolhida = org ? admins.find(m => m.org_id === org) : admins[0]
      if (!escolhida) return { org: null, assinatura: null, nome: '', orgInacessivel: !!org }
      const { assinatura } = await carregarAssinatura(escolhida.org_id)
      const o = escolhida.organizations as unknown as { nome: string } | null
      return { org: escolhida.org_id as string, assinatura, nome: o?.nome ?? '' }
    },
  })
  useEffect(() => {
    const c = conta.data
    if (!c?.org) return
    if (c.org !== org) setOrg(c.org)
    const a = c.assinatura
    if (a && a.status === 'pendente' && (a.gateway_assinatura_id || a.erro?.startsWith('asaas_assinatura_incerta:')) && pedido?.org !== c.org) {
      setPedido({ id: a.id, org: c.org, plano: a.plano_id, ciclo: a.ciclo, cupom: null })
      if (!params.get('plano')) { setPlanoId(a.plano_id); setCiclo(a.ciclo) }
    }
  }, [conta.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const anterior = ultimoUsuario.current
    ultimoUsuario.current = user?.id ?? null
    if (anterior && anterior !== user?.id) {
      setPedido(null)
      setPedidoPix(null)
      setEscolhaInicial(null)
      setRascunhoCobranca(null)
      setErroDados('')
      setTentouEnviar(false)
      setDados({ nome: '', email: user?.email ?? '', empresa: '', documento: '', telefone: '', tipo: 'fornecedor' })
      return
    }
    if (user) setDados(d => ({
      ...d, email: d.email || user.email || '',
      nome: d.nome || String(user.user_metadata?.nome || conta.data?.nome || ''),
    }))
  }, [user, conta.data?.nome])
  useEffect(() => { // mantém plano e ciclo no endereço (voltar/atualizar a página não perde a escolha)
    if (!plano) return
    const p = new URLSearchParams(params)
    p.set('plano', plano.id); p.set('ciclo', ciclo); if (org) p.set('org', org)
    if (p.toString() !== params.toString()) setParams(p, { replace: true })
  }, [plano?.id, ciclo, org]) // eslint-disable-line react-hooks/exhaustive-deps

  const assinaturaAtiva = !!user && conta.data?.assinatura && ['ativa', 'atrasada'].includes(conta.data.assinatura.status)
  const cupomMudou = !!pedido && pedido.cupom !== cupomNoPedido && !(previa.isFetching && !!cupomCodigo)
  const desatualizado = !!pedido && !!plano && (pedido.plano !== plano.id || pedido.ciclo !== ciclo || cupomMudou)
  const desconto = plano && preco ? descontoCupom(cupomInfo, preco.cobrado, plano.id) : 0

  // A aba de cartão e o acompanhamento do status nunca pedem o QR.
  const escopo = [pedido?.id, pedido?.org, user?.id]
  const pedidoAutorizado = !!user && !!pedido && pedido.org === org && pedido.org === conta.data?.org && !desatualizado
  const solicitouPix = pedidoPix === pedido?.id
  const modo = metodo === 'pix' && solicitouPix ? 'pix' : metodo === 'cartao' ? 'cartao' : 'status'
  const chaveCobranca = ['checkout-premium', ...escopo, modo]
  const cobranca = useQuery<ConsultaPagamento>({
    queryKey: chaveCobranca,
    enabled: pedidoAutorizado,
    queryFn: () => pagamentoAPI({ acao: 'checkout_assinatura', id: pedido!.id, org: pedido!.org, modo }),
    retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
    refetchInterval: q => !q.state.dataUpdateCount || q.state.dataUpdateCount > 4 || !q.state.data?.aguardando_fatura ? false : 3500,
  })
  const situacao = useQuery<ConsultaPagamento>({
    queryKey: ['checkout-premium-status', ...escopo],
    enabled: pedidoAutorizado && !!cobranca.data?.id && !cobranca.data.pago && !cobranca.data.aguardando_fatura,
    queryFn: () => pagamentoAPI({ acao: 'checkout_assinatura', id: pedido!.id, org: pedido!.org, modo: 'status' }),
    refetchInterval: 5000, refetchIntervalInBackground: false, retry: false,
  })
  const pagador = useQuery<DadosCobranca>({
    queryKey: ['checkout-pagador', ...escopo],
    enabled: pedidoAutorizado && metodo === 'cartao' && cobranca.data?.cartao_disponivel === true,
    queryFn: () => pagamentoAPI({ acao: 'dados_cobranca_assinatura', id: pedido!.id, org: pedido!.org }),
    retry: false, refetchOnWindowFocus: false, staleTime: 30_000,
  })
  const pago = pedidoAutorizado && !!(cobranca.data?.pago || situacao.data?.pago)
  const concluiu = useRef(false)
  useEffect(() => {
    if (!pago || concluiu.current) return
    concluiu.current = true
    for (const k of ['assinatura', 'organizacoes', 'plano-cliente', 'checkout-cliente']) void qc.invalidateQueries({ queryKey: [k] })
    guardarCupomPendente(null)
    toast.success('Pagamento confirmado!')
    setTimeout(() => navigate(`/obrigado?org=${org}`, { replace: true }), 900)
  }, [pago, org, navigate, qc])

  // ------------------------------------------------ dados → pedido
  const docOk = documentoValido(dados.documento)
  const telOk = telefoneValido(dados.telefone)
  const emailOk = emailValido(dados.email)
  const dadosOk = docOk && telOk && dados.nome.trim().length >= 2 && emailOk && (!!user || dados.empresa.trim().length >= 2)

  async function gerarPedido(orgId: string, escolha?: Metodo) {
    const r = await pagamentoAPI({ acao: 'assinar', org: orgId, plano: plano!.id, ciclo, ...(escolha ? { emitir_por: escolha } : { forma: 'UNDEFINED' }),
      documento: apenasDigitos(dados.documento), telefone: apenasDigitos(dados.telefone), cupom: cupomNoPedido ?? undefined,
      pagador: { nome: dados.nome.trim(), email: dados.email.trim() } })
    setPedido({ id: r.id, org: orgId, plano: plano!.id, ciclo, cupom: cupomNoPedido })
    if (escolha) {
      setMetodo(escolha)
      setPedidoPix(escolha === 'pix' ? r.id : null)
    }
    void qc.invalidateQueries({ queryKey: ['checkout-conta'] })
  }
  async function editarCobranca() {
    if (!pedido || acaoCobranca || pago) return
    setAcaoCobranca('abrir'); setErroDados(''); setTentouEnviar(false)
    try {
      const p: DadosCobranca = await pagamentoAPI({ acao: 'dados_cobranca_assinatura', id: pedido.id })
      const contato = { ...p, documento: mascaraDocumento(p.documento), telefone: mascaraTelefone(p.telefone) }
      setDados(d => ({ ...d, ...contato }))
      setRascunhoCobranca(contato)
    } catch (err) { if (!(await revalidarAcesso(err))) setErroDados(mensagemErro(err)) }
    finally { setAcaoCobranca(null) }
  }
  // Recusa de permissão: confere a sessão e a organização de novo; se o acesso acabou, troca para a tela de entrar na conta do pedido.
  async function revalidarAcesso(err: unknown) {
    if (!acessoPerdido(err)) return false
    const { data: sessao } = await supabase.auth.getUser()
    if (!sessao.user) { await sair(); return true }
    const r = await conta.refetch()
    if (r.data?.orgInacessivel || !r.data?.org) {
      setPedido(null); setPedidoPix(null)
      toast.error('Esta conta não administra mais a organização do pedido. Entre com a conta do dono ou de um administrador.')
      return true
    }
    return false
  }
  async function salvarCobranca(e: FormEvent) {
    e.preventDefault()
    if (!pedido || !rascunhoCobranca || acaoCobranca || pago) return
    setTentouEnviar(true); setErroDados('')
    const { nome, email, documento, telefone } = rascunhoCobranca
    if (nome.trim().length < 2 || !emailValido(email) || !documentoValido(documento) || !telefoneValido(telefone)) {
      setErroDados('Confira os campos destacados antes de salvar.')
      return
    }
    setAcaoCobranca('salvar')
    try {
      const p: DadosCobranca = await pagamentoAPI({ acao: 'dados_cobranca_assinatura', id: pedido.id, dados: rascunhoCobranca })
      setDados(d => ({ ...d, ...p, documento: mascaraDocumento(p.documento), telefone: mascaraTelefone(p.telefone) }))
      setRascunhoCobranca(null)
      void qc.invalidateQueries({ queryKey: ['checkout-premium', pedido.id] })
      void qc.invalidateQueries({ queryKey: ['checkout-pagador', pedido.id] })
      toast.success('Dados de cobrança atualizados.')
    } catch (err) { setErroDados(mensagemErro(err)) }
    finally { setAcaoCobranca(null) }
  }
  async function continuar(e?: FormEvent) {
    e?.preventDefault()
    setTentouEnviar(true)
    if (!plano || !dadosOk || enviando) return
    if (!escolhaInicial) { setErroDados('Escolha Pix ou cartão para continuar.'); return }
    setEnviando(true); setErroDados('')
    try {
      let orgId = org && user ? org : conta.data?.org || ''
      if (!user) {
        const chave = localStorage.getItem(CHAVE_PEDIDO(dados.email)) || undefined
        const r = await fetch('/api/usuarios', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          acao: 'iniciar_compra', nome: dados.nome, email: dados.email, empresa: dados.empresa, tipo: dados.tipo, telefone: apenasDigitos(dados.telefone), plano: plano.id, chave_pedido: chave }) })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) {
          if (d.entrar) { setErroDados(<>{d.error} <Link className="font-medium underline" to={`/entrar?voltar=${encodeURIComponent(`/checkout?plano=${plano.id}&ciclo=${ciclo}`)}`}>Entrar agora</Link></>); return }
          throw new Error(d.error || 'Não foi possível iniciar a compra.')
        }
        if (d.chave_pedido) localStorage.setItem(CHAVE_PEDIDO(dados.email), d.chave_pedido)
        const { error } = await supabase.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token })
        if (error) throw error
        orgId = d.org; setOrg(d.org)
      }
      if (!orgId) throw new Error('Não encontramos uma organização que você administre nesta conta.')
      await gerarPedido(orgId, escolhaInicial)
      setTimeout(() => document.getElementById('pagamento')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
    } catch (err) {
      if (await revalidarAcesso(err)) return
      setErroDados(mensagemErro(err))
    } finally { setEnviando(false) }
  }
  // Cupom de dias: quem já tem conta ativa os dias aqui mesmo e entra no sistema; quem não tem cria a conta pelo cadastro.
  const [ativandoDias, setAtivandoDias] = useState(false)
  async function ativarDias() {
    const destino = conta.data?.org || org
    if (!cupomInfo || !destino) return
    setAtivandoDias(true)
    try {
      const r = await pagamentoAPI({ acao: 'resgatar_cupom', org: destino, codigo: cupomInfo.codigo })
      guardarCupomPendente(null)
      await qc.invalidateQueries({ queryKey: ['organizacoes'] })
      toast.success(`Cupom aplicado: ${r.valor} dias de acesso, até ${formatarData(r.ate)}.`)
      navigate('/app', { replace: true })
    } catch (err) { toast.error(mensagemErro(err)) } finally { setAtivandoDias(false) }
  }
  // Troca de plano ou ciclo depois do pedido criado: refaz a cobrança com o valor novo.
  const [atualizando, setAtualizando] = useState(false)
  async function atualizarPedido() {
    if (!org || !plano || acaoCobranca || rascunhoCobranca) return
    if (!dadosOk) {
      setTentouEnviar(true)
      await editarCobranca()
      return
    }
    setAtualizando(true)
    try { await gerarPedido(org, metodo) } catch (err) { if (!(await revalidarAcesso(err))) toast.error(mensagemErro(err)) } finally { setAtualizando(false) }
  }

  if (carregandoAuth || catalogo.isLoading || (user && conta.isLoading)) return <Moldura><div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div></Moldura>
  if (org && (!user || conta.data?.orgInacessivel)) {
    const entrarNoPedido = `/entrar?voltar=${encodeURIComponent(`/checkout?${params.toString()}`)}`
    return <Moldura><div className="mx-auto max-w-md space-y-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">Entre na conta deste pedido</h1>
      <p className="text-muted-foreground">Use a conta que administra a empresa desta assinatura para acessar a cobrança.</p>
      {user ? <button type="button" className="rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground" onClick={() => void sair().then(ok => { if (ok) navigate(entrarNoPedido, { replace: true }) })}>Trocar de conta</button>
        : <Link className="inline-block rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground" to={entrarNoPedido}>Entrar</Link>}
    </div></Moldura>
  }
  if (catalogo.isError || !planos.length) return <Moldura><div className="mx-auto max-w-md py-24 text-center"><p className="text-muted-foreground">Não foi possível carregar os planos agora.</p><button className="mt-4 text-primary underline" onClick={() => catalogo.refetch()}>Tentar novamente</button></div></Moldura>
  if (assinaturaAtiva) return <Moldura><div className="mx-auto max-w-md space-y-4 py-24 text-center">
    <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
    <h1 className="text-2xl font-semibold">Seu plano já está ativo</h1>
    <p className="text-muted-foreground">Para trocar de plano ou ciclo, use “Meu plano” dentro do sistema.</p>
    <a href={CAMINHO_PAINEL_CLIENTE} className="inline-block rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground">Ir para o LicitaForce</a>
  </div></Moldura>

  const marcarInvalido = (ok: boolean) => tentouEnviar && !ok
  const totalPrevisto = preco!.cobrado - desconto
  const totalConfirmado = pedidoAutorizado && !cobranca.data?.aguardando_fatura
    && Number.isSafeInteger(cobranca.data?.valor_centavos) ? cobranca.data!.valor_centavos : null

  return <Moldura>
    <header className="lf-checkout-hero mx-auto max-w-6xl">
      <p className="lf-checkout-eyebrow"><span aria-hidden /> LicitaForce · Assinatura</p>
      <h1>Finalize sua assinatura</h1>
      <p className="max-w-lg text-sm leading-relaxed text-muted-foreground sm:text-base">Escolha seu plano, confira seus dados e pague com Pix ou cartão.</p>
    </header>
    <div className="mx-auto grid max-w-6xl items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
      <div className="min-w-0 space-y-4 sm:space-y-5">
        <a href="#resumo-assinatura" className="lf-checkout-mobile-summary lg:hidden">
          <span className="flex min-w-0 flex-col"><span className="text-xs text-muted-foreground">Total hoje</span><span className="truncate text-sm font-medium">Plano {plano!.nome} · {ciclo}</span></span>
          <span className="flex shrink-0 items-center gap-2 font-semibold tabular-nums">{brl(totalConfirmado ?? totalPrevisto)}<ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground" /></span>
        </a>

        {/* 1 · plano */}
        <Bloco numero={1} titulo="Escolha o plano" acao={<SeletorCiclo ciclo={ciclo} aoTrocar={setCiclo} pct={melhorPct} />}>
          <fieldset className="grid gap-2.5" disabled={enviando || atualizando}>
            <legend className="sr-only">Plano da assinatura</legend>
            {planos.map(p => {
              const pc = precoCiclo(p, ciclo), ativo = p.id === plano?.id
              return <label key={p.id} className={cn('lf-checkout-plan', ativo && 'lf-checkout-selected')}>
                <input type="radio" name="checkout-plano" className="sr-only peer" checked={ativo} onChange={() => setPlanoId(p.id)} />
                <span className="lf-checkout-radio" aria-hidden>{ativo && <Check className="h-3 w-3" strokeWidth={2.6} />}</span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5 text-sm font-semibold sm:text-base">
                    {p.nome}{p.id === 'profissional' && <span className="lf-checkout-tag">Mais escolhido</span>}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">{textoEmpresas(p.limite_empresas)} · {textoUsuarios(p.limite_usuarios)}</span>
                </span>
                <span className="text-right tabular-nums">
                  <span className="block whitespace-nowrap text-sm font-semibold sm:text-base">{brl(pc.cobrado)}</span>
                  <span className="block whitespace-nowrap text-[11px] text-muted-foreground">{ciclo === 'anual' ? 'por ano' : 'por mês'}</span>
                </span>
              </label>
            })}
          </fieldset>
        </Bloco>

        {/* 2 · dados */}
        <Bloco numero={2} titulo={user ? 'Dados para a cobrança' : 'Seus dados'} acao={pedido && !rascunhoCobranca && !pago ? <button type="button" disabled={!!acaoCobranca || atualizando} onClick={editarCobranca} className="inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-60">
          {acaoCobranca === 'abrir' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}Editar dados de cobrança
        </button> : undefined}>
          <form onSubmit={rascunhoCobranca ? salvarCobranca : continuar} noValidate className="space-y-4">
            {!user && <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><Rotulo htmlFor="ck-nome">Nome completo</Rotulo><Entrada id="ck-nome" autoComplete="name" value={dados.nome} invalido={marcarInvalido(dados.nome.trim().length >= 2)} onChange={e => setDados({ ...dados, nome: e.target.value })} /></div>
                <div><Rotulo htmlFor="ck-email">E-mail</Rotulo><Entrada id="ck-email" type="email" autoComplete="email" value={dados.email} invalido={marcarInvalido(emailOk)} onChange={e => setDados({ ...dados, email: e.target.value })} /></div>
              </div>
              <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                <div><Rotulo htmlFor="ck-empresa">Empresa ou assessoria</Rotulo><Entrada id="ck-empresa" autoComplete="organization" value={dados.empresa} invalido={marcarInvalido(dados.empresa.trim().length >= 2)} onChange={e => setDados({ ...dados, empresa: e.target.value })} /></div>
                <div><span className="mb-1.5 block text-[13px] font-medium text-foreground/80">Tipo de conta</span>
                  <div className="flex h-11 rounded-lg border border-border bg-background/60 p-1">
                    {(['fornecedor', 'assessoria'] as const).map(t => <button key={t} type="button" onClick={() => setDados({ ...dados, tipo: t })}
                      className={cn('rounded-md px-3.5 text-sm capitalize transition', dados.tipo === t ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}>{t}</button>)}
                  </div>
                </div>
              </div>
            </>}
            {user && <div className="lf-checkout-account">
              <ShieldCheck aria-hidden className="h-4 w-4 shrink-0 text-accent" />
              <span className="min-w-0"><span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Conta vinculada</span><span className="block break-words text-sm">{user.email}{conta.data?.nome && <> · {conta.data.nome}</>}</span></span>
            </div>}
            {(!pedido || rascunhoCobranca) && <CamposCobranca
              dados={rascunhoCobranca ?? dados}
              mudar={v => rascunhoCobranca ? setRascunhoCobranca(v) : setDados(d => ({ ...d, ...v }))}
              contato={!!user} validar={tentouEnviar} ocupado={enviando || !!acaoCobranca}
            />}
            {!pedido && tentouEnviar && !dadosOk && <p className="text-sm text-destructive">Confira os campos destacados{!docOk && dados.documento ? ' (CPF/CNPJ inválido)' : ''}.</p>}
            {!pedido && <fieldset className="lf-checkout-methods">
              <legend className="text-sm font-semibold">Forma de pagamento</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {([['pix', 'Pix', 'Pague com QR Code ou Copia e Cola', QrCode], ['cartao', 'Cartão de crédito', 'Renovação automática no cartão', CreditCard]] as const).map(([m, titulo, descricao, Icone]) =>
                  <label key={m} className={cn('lf-checkout-method', escolhaInicial === m && 'lf-checkout-selected')}>
                    <input className="sr-only peer" type="radio" name="checkout-forma-inicial" value={m} checked={escolhaInicial === m} disabled={enviando} onChange={() => { setEscolhaInicial(m); setErroDados('') }} />
                    <Icone aria-hidden className="h-5 w-5 shrink-0" />
                    <span className="flex-1"><span className="block text-sm font-semibold">{titulo}</span><span className="block text-xs leading-snug text-muted-foreground">{descricao}</span></span>
                    <span className="lf-checkout-radio" aria-hidden>{escolhaInicial === m && <Check className="h-3 w-3" strokeWidth={2.6} />}</span>
                  </label>)}
              </div>
              {escolhaInicial === 'cartao' && <p className="text-xs leading-relaxed text-muted-foreground">À vista, com renovação {ciclo === 'anual' ? 'anual' : 'mensal'}. Você confere o valor antes de pagar.</p>}
            </fieldset>}
            {erroDados && <Erro>{erroDados}</Erro>}
            {rascunhoCobranca && <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={!!acaoCobranca || pago} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-60">{acaoCobranca === 'salvar' && <Loader2 className="h-4 w-4 animate-spin" />}Salvar dados de cobrança</button>
              <button type="button" disabled={!!acaoCobranca} onClick={() => { setRascunhoCobranca(null); setErroDados(''); setTentouEnviar(false) }} className="rounded-lg border px-4 py-2.5 text-sm font-medium hover:bg-muted">Cancelar</button>
            </div>}
            {!rascunhoCobranca && (!pedido || desatualizado) && preco && <div className="flex items-baseline justify-between rounded-lg bg-muted/40 px-4 py-2.5 text-sm lg:hidden"><span className="text-muted-foreground">Total hoje · {plano?.nome} {ciclo}</span><strong className="tabular-nums">{brl(preco.cobrado - desconto)}</strong></div>}
            {!rascunhoCobranca && (!pedido || desatualizado) && <BotaoPrincipal carregando={enviando || atualizando} disabled={!!acaoCobranca} onClick={pedido ? atualizarPedido : undefined} type={pedido ? 'button' : 'submit'}>
              {!pedido ? escolhaInicial === 'pix' ? 'Continuar para o Pix' : escolhaInicial === 'cartao' ? 'Continuar para o cartão' : 'Continuar para o pagamento' : cupomMudou && pedido.plano === plano?.id && pedido.ciclo === ciclo ? (cupomNoPedido ? 'Atualizar o pedido com o cupom' : 'Atualizar o pedido sem cupom') : `Atualizar para ${plano?.nome} ${ciclo}`}
            </BotaoPrincipal>}
            {!user && !pedido && <p className="text-center text-xs text-muted-foreground">Já tem conta? <Link className="text-primary hover:underline" to={`/entrar?voltar=${encodeURIComponent(`/checkout?plano=${plano?.id ?? ''}&ciclo=${ciclo}`)}`}>Entre para assinar</Link></p>}
          </form>
        </Bloco>

        {/* 3 · pagamento */}
        <div id="pagamento" className="scroll-mt-6" hidden={!pedido}>
          <Bloco numero={3} titulo="Pagamento" apagado={!pedido || desatualizado || !!rascunhoCobranca || !!acaoCobranca}>
            {rascunhoCobranca || acaoCobranca ? <p className="text-sm text-muted-foreground">Conclua a edição dos dados de cobrança para continuar.</p>
              : !pedido ? <p className="text-sm text-muted-foreground">Preencha seus dados para liberar Pix e cartão de crédito.</p>
              : desatualizado ? <p className="text-sm text-muted-foreground">Você mudou o plano, o ciclo ou o cupom. Atualize o pedido acima para gerar a cobrança com o novo valor.</p>
              : <>
                <div role="tablist" className="mb-5 grid grid-cols-2 gap-2 rounded-xl bg-muted/60 p-1">
                  {([['pix', 'Pix', QrCode, 'Aprovação imediata'], ['cartao', 'Cartão de crédito', CreditCard, ciclo === 'anual' ? 'Cobrança anual' : 'Cobrança mensal']] as const).map(([id, t, I, sub]) =>
                    <button key={id} role="tab" aria-selected={metodo === id} onClick={() => setMetodo(id)}
                      className={cn('flex items-center justify-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition', metodo === id ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                      <I className="h-4 w-4" /><span className="text-left leading-tight">{t}<span className="hidden text-[11px] font-normal text-muted-foreground sm:block">{sub}</span></span>
                    </button>)}
                </div>
                {cobranca.isLoading && <div role="status" className="flex items-center gap-3 py-4 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Consultando o pedido no Asaas…</div>}
                {pago && <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-4 text-success"><CheckCircle2 className="h-6 w-6" /><span className="font-medium">Pagamento confirmado! Liberando seu acesso…</span></div>}
                {!pago && pedidoAutorizado && metodo === 'cartao' && <div className="space-y-4">
                  <CondicoesCartao valor={cobranca.data?.aguardando_fatura ? undefined : cobranca.data?.valor_centavos} ciclo={pedido.ciclo} />
                  {cobranca.data?.cartao_disponivel === true && (pagador.data
                    ? <PainelCartao key={`${user?.id ?? ''}:${cobranca.data.id}`} pedido={pedido.id} org={pedido.org} fatura={cobranca.data.id} valor={cobranca.data.valor_centavos} dados={pagador.data}
                        aoPagar={r => { qc.setQueryData(chaveCobranca, r) }} />
                    : pagador.isError
                      ? <Erro>Não foi possível confirmar os dados do pagador para este pedido. <button type="button" className="underline" onClick={() => void pagador.refetch()}>Consultar novamente</button></Erro>
                      : <p role="status" className="text-sm text-muted-foreground">Conferindo os dados do pagador…</p>)}
                  {cobranca.data?.cartao_disponivel === false && !cobranca.data?.aguardando_fatura && <p className="text-sm text-muted-foreground">A cobrança consultada não está disponível para pagamento por cartão.</p>}
                </div>}
                {!pago && pedidoAutorizado && metodo === 'pix' && (!solicitouPix
                  ? <BotaoPrincipal type="button" onClick={() => setPedidoPix(pedido.id)}><QrCode className="h-4 w-4" />Exibir QR Code Pix</BotaoPrincipal>
                  : cobranca.data && !cobranca.data.aguardando_fatura && (cobranca.data.forma === 'CREDIT_CARD'
                    ? <p className="text-sm text-muted-foreground">Esta cobrança foi emitida para cartão. Use a aba Cartão de crédito para continuar com o mesmo pedido.</p>
                    : <PainelPix p={cobranca.data} recarregar={() => cobranca.refetch()} recarregando={cobranca.isFetching} />))}
                {!pago && cobranca.data?.aguardando_fatura && <StatusPrimeiraCobranca
                  key={pedido.id} pedido={pedido.id} consultando={cobranca.isFetching}
                  reconsultar={() => void cobranca.refetch()} />}
                {cobranca.isError && <Erro>{mensagemErro(cobranca.error)} <button type="button" className="font-medium underline" onClick={() => void cobranca.refetch()} disabled={cobranca.isFetching}>Consultar novamente</button><span className="mt-2 block break-all text-xs text-muted-foreground">Referência do pedido {pedido.id}</span></Erro>}

              </>}
          </Bloco>
        </div>
      </div>

      {/* resumo */}
      <aside id="resumo-assinatura" aria-label="Resumo da assinatura" className="min-w-0 scroll-mt-6 lg:sticky lg:top-6 lg:self-start">
        <Resumo plano={plano!} ciclo={ciclo} preco={preco!} desconto={desconto} cupom={cupomNoPedido} totalConfirmado={totalConfirmado}>
          <details className="lf-checkout-coupon" open={cupomCodigo ? true : undefined}>
            <summary><span className="flex items-center gap-2"><Ticket aria-hidden className="h-4 w-4" />Cupom de desconto</span><ChevronDown aria-hidden className="h-4 w-4" /></summary>
            <div className="space-y-2 pt-3">
            {!cupomCodigo || previa.isError ? <form onSubmit={aplicarCupom} className="space-y-1.5">
              <Rotulo htmlFor="ck-cupom">Cupom</Rotulo>
              <div className="flex gap-2">
                <Entrada id="ck-cupom" className="h-10 font-mono uppercase" maxLength={40} placeholder="Tem um cupom?" value={cupomCampo} onChange={e => setCupomCampo(e.target.value.toUpperCase().replace(/\s/g, ''))} />
                <button type="submit" className="h-10 shrink-0 rounded-lg border border-border px-4 text-sm font-medium transition hover:bg-muted">Aplicar</button>
              </div>
              {previa.isError && <p className="text-xs text-destructive">{mensagemErro(previa.error)}</p>}
            </form>
            : previa.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Conferindo o cupom {cupomCodigo}…</p>
            : cupomInfo && <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="flex min-w-0 items-center gap-2"><Ticket className="h-4 w-4 shrink-0 text-success" /><span className="truncate"><strong className="font-mono">{cupomInfo.codigo}</strong> · {rotuloCupomCliente(cupomInfo)}</span></span>
                <button type="button" onClick={removerCupom} className="shrink-0 text-xs text-muted-foreground underline hover:text-foreground">Remover</button>
              </div>
              {cupomOutroPlano && <p className="text-xs text-warning">Este cupom vale só para o plano {planos.find(p => p.id === cupomInfo.plano)?.nome ?? cupomInfo.plano}. <button type="button" className="underline" onClick={() => setPlanoId(cupomInfo.plano!)}>Trocar para ele</button></p>}
              {cupomInfo.tipo === 'dias' && (user && (conta.data?.org || org)
                ? <BotaoPrincipal type="button" carregando={ativandoDias} onClick={ativarDias}>Ativar {cupomInfo.valor} dias grátis</BotaoPrincipal>
                : <p className="text-xs text-muted-foreground">Este cupom libera dias de acesso grátis. <Link className="font-medium text-primary underline" to={`/cadastro?cupom=${encodeURIComponent(cupomInfo.codigo)}`}>Crie sua conta</Link> ou <Link className="font-medium text-primary underline" to={`/entrar?voltar=${encodeURIComponent(`/checkout?cupom=${cupomInfo.codigo}`)}`}>entre</Link> para usar.</p>)}
            </div>}
            </div>
          </details>
        </Resumo>
      </aside>
    </div>
  </Moldura>
}

// ---------------------------------------------------------------- moldura e resumo
function Moldura({ children }: { children: ReactNode }) {
  return <div className="lf-checkout-shell min-h-screen">
    <div className="lf-checkout-top">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
        <Link to="/" aria-label="Voltar ao site" className="lf-checkout-brand"><ArrowLeft aria-hidden className="h-4 w-4 text-muted-foreground" /><Logo /></Link>
        <span className="lf-checkout-secure"><Lock aria-hidden className="h-3.5 w-3.5" /> Ambiente seguro</span>
      </div>
    </div>
    <main className="px-4 pb-14 sm:px-6">{children}</main>
  </div>
}

function SeletorCiclo({ ciclo, aoTrocar, pct }: { ciclo: Ciclo; aoTrocar: (c: Ciclo) => void; pct: number }) {
  return <div role="radiogroup" aria-label="Ciclo de cobrança" className="flex rounded-full border border-border bg-background/60 p-0.5 text-[13px]">
    {(['mensal', 'anual'] as const).map(c => <button key={c} type="button" role="radio" aria-checked={ciclo === c} onClick={() => aoTrocar(c)}
      className={cn('flex items-center gap-1.5 rounded-full px-3.5 py-1.5 capitalize transition', ciclo === c ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}>
      {c}{c === 'anual' && pct > 0 && <span className={cn('rounded-full px-1.5 text-[10px] font-semibold', ciclo === c ? 'bg-success text-success-foreground' : 'bg-success/15 text-success')}>-{pct}%</span>}
    </button>)}
  </div>
}

function Resumo({ plano, ciclo, preco, desconto, cupom, totalConfirmado, children }: { plano: PlanoCatalogo; ciclo: Ciclo; preco: ReturnType<typeof precoCiclo>; desconto: number; cupom: string | null; totalConfirmado: number | null; children?: ReactNode }) {
  const itens = [
    plano.limite_empresas == null ? 'Empresas (CNPJs) ilimitadas' : textoEmpresas(plano.limite_empresas).replace(/empresas?$/, (e) => `${e} (${e === 'empresa' ? 'CNPJ' : 'CNPJs'})`),
    textoUsuarios(plano.limite_usuarios),
    plano.limite_processos == null ? 'Processos ilimitados' : `Até ${textoProcessos(plano.limite_processos)}`,
  ]
  return <div className="lf-checkout-summary">
    <div className="space-y-4 p-5 sm:p-6">
      <h2 className="lf-checkout-eyebrow">Resumo da assinatura</h2>
      <div className="flex items-center gap-3">
        <span aria-hidden className="lf-checkout-summary-icon"><ShieldCheck className="h-5 w-5" /></span>
        <div><p className="text-lg font-semibold tracking-tight">Plano {plano.nome}</p><p className="text-xs text-muted-foreground">Assinatura {ciclo}</p></div>
      </div>
      <ul className="space-y-2">{itens.map(i => <li key={i} className="flex gap-2.5 text-sm text-foreground/85"><Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" />{i}</li>)}</ul>
    </div>
    <div className="lf-checkout-total space-y-2.5 p-5 text-sm sm:p-6">
      {ciclo === 'anual' && preco.economia > 0 && <>
        <div className="flex justify-between text-muted-foreground"><span>12 × {brl(plano.mensal_centavos)}</span><span className="tabular-nums line-through">{brl(plano.mensal_centavos * 12)}</span></div>
        <div className="flex justify-between text-success"><span>Desconto do plano anual</span><span className="tabular-nums">−{brl(preco.economia)}</span></div>
      </>}
      {desconto > 0 && <div className="flex justify-between text-success"><span>Cupom {cupom}</span><span className="tabular-nums">−{brl(desconto)}</span></div>}
      <div className="flex items-baseline justify-between pt-1">
        <span className="font-medium">Total hoje</span>
        <strong className="lf-checkout-total-value tabular-nums">{brl(totalConfirmado ?? preco.cobrado - desconto)}</strong>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{ciclo === 'anual' ? 'Cobrança anual em única vez. Renovação a cada 12 meses.' : 'Cobrança e renovação mensais.'} Cancele quando quiser, sem multa.</p>
    </div>
    {children}
    <div className="lf-checkout-assurance">
      <Lock aria-hidden className="h-4 w-4 shrink-0 text-accent" />
      <span>Acesso liberado após a confirmação do pagamento.</span>
    </div>
  </div>
}

export function StatusPrimeiraCobranca({ pedido, consultando, reconsultar }: {
  pedido: string; consultando: boolean; reconsultar: () => void
}) {
  const [prazoEncerrado, setPrazoEncerrado] = useState(false)
  useEffect(() => {
    const limite = window.setTimeout(() => setPrazoEncerrado(true), 15_000)
    return () => window.clearTimeout(limite)
  }, [pedido])
  const aguardando = consultando || !prazoEncerrado
  return <div className="lf-checkout-status">
    <div role="status" aria-live="polite" className="space-y-1">
      <p className="font-semibold">{aguardando ? 'Conferindo a cobrança com o Asaas' : 'Pagamento indisponível para este pedido'}</p>
      <p className="text-muted-foreground">{aguardando ? 'O QR Code ou o cartão aparecerá aqui se a cobrança ficar disponível.' : 'O Asaas não retornou a primeira cobrança. Não faça outro pedido para tentar pagar este.'}</p>
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      <button type="button" className="text-sm font-semibold text-primary underline underline-offset-4 disabled:opacity-60" onClick={reconsultar} disabled={consultando}>Consultar este pagamento</button>
      {!aguardando && <Link className="text-sm font-semibold underline underline-offset-4" to="/suporte">Falar com o suporte</Link>}
    </div>
    <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Ver referência</summary><span className="mt-1 block break-all font-mono">{pedido}</span></details>
  </div>
}

function BotaoPrincipal({ carregando, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { carregando?: boolean }) {
  return <button {...props} disabled={carregando || props.disabled}
    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-[15px] font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-70">
    {carregando && <Loader2 className="h-4 w-4 animate-spin" />}{children}
  </button>
}

// ---------------------------------------------------------------- Pix
function PainelPix({ p, recarregar, recarregando }: { p: PagamentoAsaas; recarregar: () => void; recarregando: boolean }) {
  const [copiado, setCopiado] = useState(false)
  async function copiar() {
    try { await navigator.clipboard.writeText(p.pix!.codigo); setCopiado(true); toast.success('Código Pix copiado'); setTimeout(() => setCopiado(false), 2500) }
    catch { toast.error('Selecione e copie o código manualmente.') }
  }
  if (!p.pix) return <div className="space-y-3 text-sm"><p className="text-muted-foreground">{p.aviso || 'O Asaas ainda não disponibilizou o QR Code desta fatura.'}</p>
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      <button onClick={recarregar} className="font-medium text-primary hover:underline" disabled={recarregando}>{recarregando ? 'Consultando…' : 'Consultar QR Code'}</button>
      {p.link_fatura && <a href={p.link_fatura} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">Abrir fatura no Asaas</a>}
    </div></div>
  return <div className="grid items-center gap-6 sm:grid-cols-[200px_1fr]">
    <div className="mx-auto rounded-2xl border border-border bg-white p-3 shadow-sm">
      <img src={`data:image/png;base64,${p.pix.imagem}`} alt="QR Code do Pix" className="h-44 w-44" />
    </div>
    <div className="min-w-0 space-y-4">
      <div>
        <p className="text-sm text-muted-foreground">Valor</p>
        <p className="text-2xl font-semibold tabular-nums">{brl(p.valor_centavos)}</p>
      </div>
      <ol className="space-y-1.5 text-sm text-muted-foreground">
        <li>1. Abra o app do seu banco e escolha <strong className="text-foreground">Pix</strong></li>
        <li>2. Escaneie o QR Code ou use o <strong className="text-foreground">copia e cola</strong></li>
        <li>3. Confirme — o acesso é liberado em segundos</li>
      </ol>
      <div className="flex gap-2">
        <input readOnly value={p.pix.codigo} onFocus={e => e.target.select()} aria-label="Código Pix copia e cola" className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-muted/40 px-3 font-mono text-xs text-muted-foreground" />
        <button onClick={copiar} className="flex h-11 shrink-0 items-center gap-2 rounded-lg bg-foreground px-4 text-sm font-medium text-background transition hover:opacity-90">
          {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copiado ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-accent" /></span>Aguardando pagamento — esta página atualiza sozinha</p>
    </div>
  </div>
}

// ---------------------------------------------------------------- Cartão
export function CondicoesCartao({ valor, ciclo }: { valor?: number; ciclo: Ciclo }) {
  return <div className="space-y-1 rounded-lg border bg-muted/40 p-4 text-sm">
    <p><strong>Condições no cartão</strong></p>
    <p>{valor === undefined ? 'O valor será confirmado quando a primeira cobrança estiver disponível.' : <>Total a pagar agora: <strong>{brl(valor)}</strong>.</>} À vista, sem parcelamento.</p>
    <p>Renovação {ciclo === 'anual' ? 'anual' : 'mensal'} no mesmo cartão. A cobrança só é iniciada quando você confirmar.</p>
  </div>
}
function PainelCartao({ pedido, org, fatura, valor, dados, aoPagar }: {
  pedido: string; org: string; fatura: string; valor: number; dados: { nome: string; email: string; documento: string; telefone: string }
  aoPagar: (r: PagamentoAsaas) => void
}) {
  const [c, setC] = useState({ numero: '', nome: '', validade: '', cvv: '', cep: '', endereco: '' })
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [tentou, setTentou] = useState(false)
  const b = bandeira(c.numero)
  const validade = lerValidade(c.validade)
  const ok = {
    numero: cartaoValido(c.numero), nome: c.nome.trim().length >= 3, validade: !!validade,
    cvv: (b === 'amex' ? /^\d{4}$/ : /^\d{3}$/).test(c.cvv), cep: apenasDigitos(c.cep).length === 8, endereco: c.endereco.trim().length > 0,
  }
  const tudoOk = Object.values(ok).every(Boolean)
  const inv = (k: keyof typeof ok) => tentou && !ok[k]

  async function pagar(e: FormEvent) {
    e.preventDefault(); setTentou(true)
    if (!tudoOk || ocupado) return
    setOcupado(true); setErro('')
    try {
      const r = await pagamentoAPI({
        acao: 'pagar_cartao', id: pedido, org, modo: 'cartao', fatura_gateway: fatura, valor_centavos: valor,
        cartao: { nome: c.nome, numero: apenasDigitos(c.numero), mes: validade!.mes, ano: validade!.ano, cvv: c.cvv },
        titular: { nome: dados.nome || c.nome, email: dados.email, documento: apenasDigitos(dados.documento), cep: apenasDigitos(c.cep), numero: c.endereco, telefone: apenasDigitos(dados.telefone) },
      }) as PagamentoAsaas
      aoPagar(r)
      if (!r.pago) setErro('Pagamento em análise pela operadora. Avisaremos assim que for aprovado.')
      setC(v => ({ ...v, numero: '', cvv: '' }))
    } catch (err) {
      setErro(mensagemErro(err).replace(/^Asaas:\s*/, ''))
    } finally { setOcupado(false) }
  }

  return <form onSubmit={pagar} noValidate className="space-y-5">
    <p className="text-sm text-muted-foreground">Pagador deste pedido: <strong className="text-foreground">{dados.nome}</strong></p>
    <CartaoVisual numero={c.numero} nome={c.nome} validade={c.validade} bandeira={b} />
    <div className="space-y-4">
      <div><Rotulo htmlFor="cc-num" extra={b && <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{b}</span>}>Número do cartão</Rotulo>
        <Entrada id="cc-num" inputMode="numeric" autoComplete="cc-number" placeholder="0000 0000 0000 0000" value={c.numero} invalido={inv('numero')} onChange={e => setC({ ...c, numero: mascaraCartao(e.target.value) })} /></div>
      <div><Rotulo htmlFor="cc-nome">Nome impresso no cartão</Rotulo>
        <Entrada id="cc-nome" autoComplete="cc-name" value={c.nome} invalido={inv('nome')} onChange={e => setC({ ...c, nome: e.target.value.toUpperCase() })} /></div>
      <div className="grid grid-cols-2 gap-4">
        <div><Rotulo htmlFor="cc-val">Validade</Rotulo><Entrada id="cc-val" inputMode="numeric" autoComplete="cc-exp" placeholder="MM/AA" value={c.validade} invalido={inv('validade')} onChange={e => setC({ ...c, validade: mascaraValidade(e.target.value) })} /></div>
        <div><Rotulo htmlFor="cc-cvv">CVV</Rotulo><Entrada id="cc-cvv" inputMode="numeric" autoComplete="cc-csc" type="password" placeholder={b === 'amex' ? '4 dígitos' : '3 dígitos'} maxLength={4} value={c.cvv} invalido={inv('cvv')} onChange={e => setC({ ...c, cvv: apenasDigitos(e.target.value) })} /></div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div><Rotulo htmlFor="cc-cep">CEP do titular</Rotulo><Entrada id="cc-cep" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={c.cep} invalido={inv('cep')} onChange={e => setC({ ...c, cep: mascaraCep(e.target.value) })} /></div>
        <div><Rotulo htmlFor="cc-end">Nº do endereço</Rotulo><Entrada id="cc-end" maxLength={30} value={c.endereco} invalido={inv('endereco')} onChange={e => setC({ ...c, endereco: e.target.value })} /></div>
      </div>
    </div>
    {tentou && !tudoOk && <p className="text-sm text-destructive">Confira os campos destacados.</p>}
    {erro && <Erro>{erro}</Erro>}
    <BotaoPrincipal type="submit" carregando={ocupado}>{ocupado ? 'Processando…' : <><Lock className="h-4 w-4" />Pagar {brl(valor)}</>}</BotaoPrincipal>
  </form>
}

function CartaoVisual({ numero, nome, validade, bandeira: b }: { numero: string; nome: string; validade: string; bandeira: string | null }) {
  const n = (numero || '•••• •••• •••• ••••').padEnd(19, '•')
  return <div className="relative mx-auto aspect-[1.586] w-full max-w-[340px] overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 via-slate-900 to-black p-5 text-white shadow-xl">
    <div aria-hidden className="absolute -right-10 -top-16 h-48 w-48 rounded-full bg-primary/30 blur-3xl" />
    <div aria-hidden className="absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-accent/20 blur-3xl" />
    <div className="relative flex h-full flex-col justify-between">
      <div className="flex items-center justify-between">
        <div className="h-7 w-10 rounded-md bg-gradient-to-br from-amber-200 to-amber-500 opacity-90" />
        <span className="text-sm font-semibold uppercase italic tracking-wider opacity-90">{b ?? ''}</span>
      </div>
      <p className="font-mono text-[19px] tracking-[0.14em] tabular-nums">{n}</p>
      <div className="flex items-end justify-between text-[11px] uppercase">
        <div className="min-w-0"><p className="opacity-50">Titular</p><p className="truncate text-sm tracking-wide">{nome || 'NOME NO CARTÃO'}</p></div>
        <div className="text-right"><p className="opacity-50">Validade</p><p className="text-sm">{validade || 'MM/AA'}</p></div>
      </div>
    </div>
  </div>
}
