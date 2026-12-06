import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Building2, Check, Copy, ExternalLink, Mail, MessageCircle, Phone, Plus, Search, Sparkles, Trash2, Users, X } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useLista } from '@/hooks/useDados'
import { useRecursos } from '@/hooks/useModulos'
import { ETAPAS_FINAIS } from '@/lib/dominio'
import { formatarCnpj, formatarData, formatarMoeda } from '@/lib/format'
import { textoLimite, type LimiteIA } from '@/lib/agentesIA'
import { buscarCatalogo, type ItemCatalogo } from '@/lib/precos'
import { consultarItens } from '@/lib/filtrosOportunidades'
import { buscarCompra, partesControle } from '@/lib/importarOportunidade'
import type { CompraPNCP } from '@/lib/pncp'
import { MAX_ITENS_BUSCA, NOME_PAPEL, codigoDoEdital, formatarTelefone, itensDaOportunidade, itensDoProcesso, linkWhatsapp, type BuscaFornecedores, type FornecedorEncontrado, type ItemBusca, type ItemSemCodigo } from '@/lib/fornecedoresIA'
import type { Processo, ProcessoItem } from '@/types/db'
import { cn } from '@/lib/utils'
import { Aviso, Badge, Button, Card, Carregando, Input, Select, Textarea, Vazio } from '@/components/ui'

type Origem = 'processo' | 'oportunidade' | 'livre'
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
const chaveItem = (i: ItemBusca) => `${i.tipo}${i.codigo}${i.exato ? 'x' : ''}`

/** Itens de um processo: códigos exatos do edital no PNCP (quando há) e os do Cotador. */
async function carregarProcesso(p: Processo, org: string) {
  const { data, error } = await supabase.from('processo_itens').select('*').eq('processo_id', p.id).eq('org_id', org).order('numero_item', { ascending: true })
  if (error) throw error
  const doEdital = new Map<number, { tipo: 'M' | 'S'; codigo: number }>()
  const partes = partesControle(p.pncp_controle)
  let itensEdital: ReturnType<typeof itensDaOportunidade> | null = null
  if (partes) {
    const brutos = await consultarItens({ orgaoEntidade: { cnpj: partes.cnpj }, anoCompra: Number(partes.ano), sequencialCompra: Number(partes.seq) } as CompraPNCP).catch(() => [])
    for (const i of brutos) { const c = codigoDoEdital(i); if (c) doEdital.set(i.numeroItem, c) }
    if (!(data ?? []).length && brutos.length) itensEdital = itensDaOportunidade(brutos)
  }
  return itensEdital ?? itensDoProcesso((data ?? []) as ProcessoItem[], doEdital)
}

function Contatos({ f, mensagem }: { f: FornecedorEncontrado; mensagem: string }) {
  const r = f.receita
  if (!r) return <p className="text-xs text-muted-foreground">Dados da Receita indisponíveis agora.</p>
  const tel = formatarTelefone(r.telefone), zap = linkWhatsapp(r.telefone, mensagem)
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      {tel && <a href={`tel:+55${r.telefone}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Phone className="h-3.5 w-3.5" />{tel}</a>}
      {zap && <a href={zap} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>}
      {r.email && <a href={`mailto:${r.email}?subject=${encodeURIComponent('Pedido de cotação')}&body=${encodeURIComponent(mensagem.slice(0, 1500))}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Mail className="h-3.5 w-3.5" />{r.email}</a>}
      <Link to={`/app/analise-empresas/${f.cnpj}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Building2 className="h-3.5 w-3.5" />Análise da empresa</Link>
      {!tel && !r.email && <span className="self-center text-muted-foreground">Sem telefone ou e-mail na Receita: procure pelo nome.</span>}
    </div>
  )
}

function CartaoFornecedor({ f, pos, itens, mensagem }: { f: FornecedorEncontrado; pos: number; itens: ItemBusca[]; mensagem: string }) {
  const cor = f.aderencia >= 75 ? 'bg-emerald-500' : f.aderencia >= 50 ? 'bg-sky-500' : 'bg-amber-500'
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">#{pos} · CNPJ {formatarCnpj(f.cnpj)}{f.receita?.porte ? ` · ${f.receita.porte}` : ''}</p>
          <h3 className="break-words font-semibold">{f.receita?.nome_fantasia || f.nome}</h3>
          {f.receita?.nome_fantasia && <p className="text-xs text-muted-foreground">{f.nome}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5"><Badge cor={f.papel === 'fabricante' || f.papel === 'distribuidor' ? 'verde' : 'neutro'}>{NOME_PAPEL[f.papel]}</Badge>{f.vendeu_na_uf && <Badge cor="azul">Já vendeu na UF</Badge>}</div>
      </div>
      <div>
        <div className="flex items-center justify-between text-xs"><span className="font-medium">Aderência</span><span className="font-semibold tabular-nums">{f.aderencia}%</span></div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', cor)} style={{ width: `${f.aderencia}%` }} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div><p className="text-muted-foreground">Itens que já vendeu</p><p className="font-medium">{f.itens.length} de {itens.length}</p></div>
        <div><p className="text-muted-foreground">Vendas ao governo</p><p className="font-medium">{f.vendas} · {formatarMoeda(f.valor)}</p></div>
        <div><p className="text-muted-foreground">Última venda</p><p className="font-medium">{f.ultima_venda ? formatarData(f.ultima_venda) : '—'}</p></div>
        <div><p className="text-muted-foreground">Preço praticado</p><p className="font-medium">{f.preco_relativo == null ? '—' : f.preco_relativo <= 0.97 ? `${Math.round((1 - f.preco_relativo) * 100)}% abaixo da mediana` : f.preco_relativo >= 1.03 ? `${Math.round((f.preco_relativo - 1) * 100)}% acima da mediana` : 'Na mediana'}</p></div>
      </div>
      <p className="text-xs"><strong>Sede:</strong> {f.receita?.municipio ? `${f.receita.municipio}/${f.receita.uf}` : 'não informada'} · <strong>Vendeu em:</strong> {f.ufs.map((u) => `${u.uf} (${u.n})`).join(', ') || '—'}{f.marcas.length ? <> · <strong>Marcas:</strong> {f.marcas.join(', ')}</> : null}</p>
      {f.receita?.atividade && <p className="text-xs text-muted-foreground">Atividade: {f.receita.atividade}</p>}
      <p className="text-xs text-muted-foreground">Itens: {f.itens.map((k) => itens[k]?.descricao.slice(0, 60)).filter(Boolean).join(' · ')}</p>
      {(f.motivos.length > 0 || f.cuidados.length > 0) && (
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          {f.motivos.length > 0 && <ul className="space-y-1">{f.motivos.map((m) => <li key={m} className="flex gap-1.5"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />{m}</li>)}</ul>}
          {f.cuidados.length > 0 && <ul className="space-y-1">{f.cuidados.map((m) => <li key={m} className="flex gap-1.5 text-amber-700 dark:text-amber-300"><X className="mt-0.5 h-3.5 w-3.5 shrink-0" />{m}</li>)}</ul>}
        </div>
      )}
      <Contatos f={f} mensagem={mensagem} />
    </Card>
  )
}

function Resultado({ busca }: { busca: BuscaFornecedores }) {
  const r = busca.resultado
  const [copiado, setCopiado] = useState(false)
  async function copiar() { try { await navigator.clipboard.writeText(r.mensagem_cotacao); setCopiado(true); setTimeout(() => setCopiado(false), 2000) } catch { toast.error('Não foi possível copiar.') } }
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4 sm:p-5">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary"><Sparkles className="h-4 w-4" />{r.com_ia ? 'Análise da IA' : 'Resultado'} · {formatarData(busca.created_at)}</p>
        <h2 className="font-semibold">{busca.titulo}</h2>
        <p className="text-sm">{r.resumo}</p>
        <p className="text-xs text-muted-foreground">Fonte: vendas homologadas ao governo de {formatarData(r.periodo.de)} a {formatarData(r.periodo.ate)} (Painel de Preços do Compras.gov.br) e dados públicos do CNPJ (Receita Federal).{busca.uf ? ` UF de entrega: ${busca.uf}.` : ''}</p>
        {r.avisos.map((a) => <p key={a} className="text-xs text-amber-700 dark:text-amber-300">{a}</p>)}
        <details className="text-xs"><summary className="cursor-pointer font-medium">Itens pesquisados ({r.itens.length})</summary>
          <ul className="mt-2 space-y-1">{r.itens.map((i) => <li key={chaveItem(i)}>{i.numero != null ? `Item ${i.numero}: ` : ''}{i.descricao} · {i.tipo === 'S' ? 'CATSER' : i.exato ? 'CATMAT' : 'Família'} {i.codigo} · <strong>{i.vendas} vendas, {i.fornecedores} empresas</strong></li>)}</ul>
        </details>
      </Card>
      {(r.estrategia.length > 0 || r.marcas_sugeridas.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {r.estrategia.length > 0 && <Card className="p-4"><h3 className="mb-2 text-sm font-semibold">Como cotar e negociar</h3><ul className="list-disc space-y-1 pl-5 text-sm">{r.estrategia.map((e) => <li key={e}>{e}</li>)}</ul></Card>}
          {r.marcas_sugeridas.length > 0 && <Card className="p-4"><h3 className="mb-2 text-sm font-semibold">Marcas para pedir cotação</h3><ul className="space-y-1 text-sm">{r.marcas_sugeridas.map((m) => <li key={m.marca}><strong>{m.marca}</strong>: {m.motivo}</li>)}</ul></Card>}
        </div>
      )}
      {r.mensagem_cotacao && (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Pedido de cotação pronto</h3><Button variante="contorno" tamanho="sm" onClick={copiar}>{copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copiado ? 'Copiado' : 'Copiar'}</Button></div>
          <p className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm">{r.mensagem_cotacao}</p>
          <p className="mt-1 text-xs text-muted-foreground">Troque os marcadores entre colchetes. O botão de e-mail e o de WhatsApp de cada fornecedor já abrem com esta mensagem.</p>
        </Card>
      )}
      {r.fornecedores.length ? (
        <div className="grid gap-3 xl:grid-cols-2">{r.fornecedores.map((f, k) => <CartaoFornecedor key={f.cnpj} f={f} pos={k + 1} itens={r.itens} mensagem={r.mensagem_cotacao} />)}</div>
      ) : <Vazio icone={Users} titulo="Nenhum fornecedor encontrado" texto="Nenhuma empresa vendeu estes itens ao governo nos últimos 24 meses pelo código do catálogo. Tente a família do item na busca livre." />}
    </div>
  )
}

/** Busca livre: escolher itens do catálogo (família do material ou código do serviço). */
function EscolherCatalogo({ aoEscolher }: { aoEscolher: (i: ItemBusca) => void }) {
  const [termo, setTermo] = useState('')
  const [lista, setLista] = useState<ItemCatalogo[] | null>(null)
  const [busy, setBusy] = useState(false)
  async function procurar() {
    if (termo.trim().length < 3) return
    setBusy(true)
    try { setLista((await buscarCatalogo(termo.trim(), '')).data.slice(0, 15)) } catch (e) { toast.error(mensagemErro(e)) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); procurar() }}>
        <Input value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Ex.: papel A4, cadeira giratória, limpeza predial" />
        <Button type="submit" carregando={busy}><Search className="h-4 w-4" />Procurar</Button>
      </form>
      {lista && (lista.length ? (
        <ul className="max-h-64 divide-y overflow-y-auto rounded-md border">
          {lista.map((c) => (
            <li key={`${c.tipo}${c.codigo}`}>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => aoEscolher({ tipo: c.tipo, codigo: c.codigo, exato: c.tipo === 'S', descricao: c.nome, unidade: null, quantidade: null, numero: null })}>
                <Plus className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 flex-1"><span className="font-medium">{c.nome}</span>{c.classe && <span className="block text-xs text-muted-foreground">{c.classe}</span>}</span><Badge>{c.tipo === 'M' ? 'Material' : 'Serviço'}</Badge>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Nada encontrado. Tente outra palavra.</p>)}
    </div>
  )
}

/** Liberação própria do agente (Master → Funcionalidades → Agentes de IA). */
export default function FornecedoresIA() {
  const { estado } = useRecursos()
  const e = estado('recurso-fornecedores-ia')
  if (e === 'liberado') return <BuscaDeFornecedores />
  return (
    <div className="mx-auto max-w-lg py-12 text-center">
      <Users className="mx-auto h-9 w-9 text-muted-foreground" />
      <h1 className="mt-3 text-lg font-semibold">Fornecedores com IA {e === 'em_breve' ? 'chega em breve' : 'não está disponível na sua conta'}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{e === 'em_breve' ? 'O agente está sendo preparado e aparece aqui assim que for liberado.' : 'Fale com o suporte para saber como incluir este agente no seu plano.'}</p>
      <Link to="/app/agentes" className="mt-4 inline-block text-sm font-semibold text-primary">Voltar aos agentes</Link>
    </div>
  )
}

function BuscaDeFornecedores() {
  const { org, podeEditar } = useOrg()
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [origem, setOrigem] = useState<Origem>(params.get('controle') ? 'oportunidade' : params.get('processo') ? 'processo' : 'processo')
  const [processoId, setProcessoId] = useState(params.get('processo') ?? '')
  const [controle, setControle] = useState(params.get('controle') ?? '')
  const [itens, setItens] = useState<ItemBusca[]>([])
  const [semCodigo, setSemCodigo] = useState<ItemSemCodigo[]>([])
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [titulo, setTitulo] = useState('')
  const [uf, setUf] = useState('')
  const [pedido, setPedido] = useState('')
  const [carregandoItens, setCarregandoItens] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [aberta, setAberta] = useState<BuscaFornecedores | null>(null)

  const processos = useLista<Processo>('processos', { porEmpresa: false, ordem: ['data_abertura', true] })
  const ativos = (processos.data ?? []).filter((p) => !ETAPAS_FINAIS.includes(p.etapa) && !p.arquivado_em)
  const uso = useQuery({ queryKey: ['ia-uso-resumo', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.rpc('ia_uso_resumo', { p_org: org!.id }); if (error) throw error; return data as Record<string, LimiteIA>
  } })
  const historico = useQuery({ queryKey: ['ia-fornecedores-buscas', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.from('ia_fornecedores_buscas').select('id,titulo,pedido,uf,processo_id,controle,itens,resultado,created_at').eq('org_id', org!.id).order('created_at', { ascending: false }).limit(20)
    if (error) return [] as BuscaFornecedores[]
    return (data ?? []) as BuscaFornecedores[]
  } })
  const u = uso.data?.['fornecedores-ia']
  const esgotado = !!u && u.limite != null && (u.usadas ?? 0) >= u.limite
  const foraDoPlano = !!uso.data && (!u || u.limite === 0)

  function definirItens(lista: { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] }) {
    setItens(lista.itens); setSemCodigo(lista.semCodigo)
    setMarcados(new Set(lista.itens.slice(0, MAX_ITENS_BUSCA).map(chaveItem)))
  }

  // Processo escolhido: itens e UF de entrega.
  useEffect(() => {
    if (origem !== 'processo' || !processoId || !org) return
    const p = (processos.data ?? []).find((x) => x.id === processoId)
    if (!p) return
    let ativo = true
    setCarregandoItens(true); setTitulo([p.numero, p.objeto].filter(Boolean).join(' · ')); setUf(p.uf ?? '')
    carregarProcesso(p, org.id).then((l) => { if (ativo) definirItens(l) }).catch((e) => toast.error(mensagemErro(e))).finally(() => ativo && setCarregandoItens(false))
    return () => { ativo = false }
  }, [origem, processoId, org, processos.data])

  // Oportunidade (edital do PNCP).
  useEffect(() => {
    if (origem !== 'oportunidade' || !controle) return
    const partes = partesControle(controle)
    if (!partes) return
    let ativo = true
    setCarregandoItens(true)
    buscarCompra(partes.cnpj, partes.ano, partes.seq).then(async (c) => {
      const brutos = await consultarItens(c)
      if (!ativo) return
      setTitulo(c.objetoCompra?.slice(0, 280) ?? controle); setUf(c.unidadeOrgao?.ufSigla ?? '')
      definirItens(itensDaOportunidade(brutos))
    }).catch((e) => toast.error(mensagemErro(e))).finally(() => ativo && setCarregandoItens(false))
    return () => { ativo = false }
  }, [origem, controle])

  function trocarOrigem(o: Origem) {
    setOrigem(o); setItens([]); setSemCodigo([]); setMarcados(new Set()); setTitulo(''); setAberta(null)
    if (o === 'livre') { setUf(''); setParams({}) }
  }
  const selecionados = useMemo(() => itens.filter((i) => marcados.has(chaveItem(i))), [itens, marcados])
  function alternar(i: ItemBusca) {
    setMarcados((m) => { const n = new Set(m); const k = chaveItem(i); if (n.has(k)) n.delete(k); else if (n.size < MAX_ITENS_BUSCA) n.add(k); else toast.info(`Escolha até ${MAX_ITENS_BUSCA} itens por busca.`); return n })
  }

  async function buscar() {
    if (!selecionados.length) { toast.error('Escolha ao menos um item.'); return }
    setBuscando(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre na sua conta.')
      const r = await fetch(`/api/agentes?agente=fornecedores&org=${org!.id}`, {
        method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ itens: selecionados, uf: uf || null, pedido, titulo, processo_id: origem === 'processo' ? processoId || null : null, controle: origem === 'oportunidade' ? controle || null : null }),
      })
      const corpo = await r.json().catch(() => null)
      if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível buscar fornecedores agora.')
      setAberta(corpo.busca as BuscaFornecedores)
      await Promise.all([qc.invalidateQueries({ queryKey: ['ia-uso-resumo'] }), qc.invalidateQueries({ queryKey: ['ia-fornecedores-buscas'] })])
      setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setBuscando(false) }
  }
  async function apagar(id: string) {
    const { error } = await supabase.from('ia_fornecedores_buscas').delete().eq('id', id).eq('org_id', org!.id)
    if (error) toast.error(mensagemErro(error)); else { if (aberta?.id === id) setAberta(null); qc.invalidateQueries({ queryKey: ['ia-fornecedores-buscas'] }) }
  }

  return (
    <>
      <Link to="/app/agentes" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Central de assistentes</Link>
      <Card className="mb-5 p-5 sm:p-6">
        <h1 className="flex items-center gap-2 text-xl font-semibold"><Users className="h-6 w-6 text-primary" />Fornecedores com IA</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Encontra empresas que já venderam os itens da sua oportunidade ao governo, mede a aderência de cada uma (itens que atende, frequência, região de entrega e preço praticado), traz os contatos públicos do CNPJ e escreve o pedido de cotação.</p>
        {u && <p className="mt-3 text-xs text-muted-foreground">{u.limite === 0 ? 'Não incluído no seu plano.' : `Buscas neste mês: ${u.usadas ?? 0}${u.limite == null ? '' : ` de ${textoLimite(u.limite).replace(' por mês', '')}`}. Cada busca conta uma; as anteriores ficam salvas abaixo. Renova no dia 1º.`}</p>}
      </Card>

      {foraDoPlano ? <Aviso tipo="info">A busca de fornecedores com IA não está incluída no seu plano. Fale com o atendimento para incluir.</Aviso> : podeEditar && (
        <Card className="mb-5 space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap gap-2">
            {([['processo', 'De um processo'], ['oportunidade', 'De uma oportunidade'], ['livre', 'Descrever o que procuro']] as const).map(([id, rotulo]) => (
              <button key={id} type="button" onClick={() => trocarOrigem(id)} className={cn('min-h-10 rounded-full border px-4 text-sm', origem === id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{rotulo}</button>
            ))}
          </div>
          {origem === 'processo' && (
            <label className="block"><span className="text-sm font-medium">Processo</span>
              <Select value={processoId} onChange={(e) => { setProcessoId(e.target.value); setParams(e.target.value ? { processo: e.target.value } : {}) }}>
                <option value="">Escolha…</option>
                {ativos.map((p) => <option key={p.id} value={p.id}>{p.numero ? `${p.numero} · ` : ''}{p.objeto.slice(0, 90)}</option>)}
              </Select></label>
          )}
          {origem === 'oportunidade' && (
            <label className="block"><span className="text-sm font-medium">Número de controle do PNCP</span>
              <Input value={controle} onChange={(e) => setControle(e.target.value.trim())} placeholder="12345678000190-1-000123/2026" /></label>
          )}
          {origem === 'livre' && <EscolherCatalogo aoEscolher={(i) => { if (itens.some((x) => chaveItem(x) === chaveItem(i))) return; setItens((l) => [...l, i]); setMarcados((m) => new Set(m).add(chaveItem(i))) }} />}

          {carregandoItens ? <Carregando texto="Lendo os itens…" /> : itens.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-medium">Itens da busca ({selecionados.length} de no máximo {MAX_ITENS_BUSCA})</p>
              <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
                {itens.map((i) => (
                  <li key={chaveItem(i) + (i.numero ?? '')}>
                    <label className="flex cursor-pointer items-start gap-2 px-3 py-2 text-sm hover:bg-muted/50">
                      <input type="checkbox" className="mt-1 h-4 w-4" checked={marcados.has(chaveItem(i))} onChange={() => alternar(i)} />
                      <span className="min-w-0 flex-1">{i.numero != null ? <strong>Item {i.numero}: </strong> : null}{i.descricao}<span className="block text-xs text-muted-foreground">{i.tipo === 'S' ? 'CATSER' : i.exato ? 'CATMAT' : 'Família do catálogo'} {i.codigo}{i.quantidade ? ` · ${i.quantidade.toLocaleString('pt-BR')} ${i.unidade ?? ''}` : ''}</span></span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {semCodigo.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{semCodigo.length} item(ns) sem código do catálogo ficaram de fora{origem === 'processo' ? ': gere o estudo de preços no Cotador ou escolha o catálogo do item para incluí-los' : ''}.</p>}
          {!carregandoItens && !itens.length && origem !== 'livre' && (processoId || controle) && <p className="text-sm text-muted-foreground">Nenhum item com código do catálogo. Use "Descrever o que procuro".</p>}

          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <label className="block"><span className="text-sm font-medium">UF de entrega</span>
              <Select value={uf} onChange={(e) => setUf(e.target.value)}><option value="">Qualquer</option>{UFS.map((x) => <option key={x}>{x}</option>)}</Select></label>
            <label className="block"><span className="text-sm font-medium">O que é importante para você? (opcional)</span>
              <Textarea rows={2} maxLength={1000} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Ex.: prefiro fabricante ou distribuidor, entrega em até 10 dias, que já tenha vendido para prefeituras" /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={buscar} carregando={buscando} disabled={!selecionados.length || esgotado}><Sparkles className="h-4 w-4" />Buscar fornecedores</Button>
            {esgotado && <span className="text-sm text-amber-700 dark:text-amber-300">Limite do mês alcançado. Renova no dia 1º.</span>}
            {buscando && <span className="text-sm text-muted-foreground">Consultando as vendas ao governo e os CNPJs… pode levar até 1 minuto.</span>}
          </div>
        </Card>
      )}

      <div id="resultado-fornecedores" className="scroll-mt-4">{aberta && <Resultado busca={aberta} />}</div>

      {(historico.data ?? []).length > 0 && (
        <div className="mt-6">
          <h2 className="mb-3 text-lg font-semibold">Buscas anteriores</h2>
          <Card className="divide-y">
            {historico.data!.map((b) => (
              <div key={b.id} className={cn('flex items-center gap-2 p-3', aberta?.id === b.id && 'bg-muted/40')}>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setAberta(b); setTimeout(() => document.getElementById('resultado-fornecedores')?.scrollIntoView({ behavior: 'smooth' }), 50) }}>
                  <span className="block truncate text-sm font-medium">{b.titulo}</span>
                  <span className="text-xs text-muted-foreground">{formatarData(b.created_at)} · {b.resultado.fornecedores.length} fornecedores · {b.itens.length} itens{b.uf ? ` · ${b.uf}` : ''}</span>
                </button>
                {b.processo_id && <Link to={`/app/agentes/cotador/${b.processo_id}`} title="Abrir no Cotador" className="rounded-md p-2 hover:bg-muted"><ExternalLink className="h-4 w-4" /></Link>}
                {podeEditar && <button type="button" title="Apagar busca" className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-red-600" onClick={() => b.id && apagar(b.id)}><Trash2 className="h-4 w-4" /></button>}
              </div>
            ))}
          </Card>
        </div>
      )}
    </>
  )
}
