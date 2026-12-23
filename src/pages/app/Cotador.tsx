import {classificarCatalogo,estudarPrecos,type EstudoPreco} from '@/lib/estudoPrecos'
import { useMemo, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, BarChart3, Calculator, Download, FileDown, Search, Sparkles, Users, Wand2 } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useLista, useRegistro } from '@/hooks/useDados'
import { formatarMoeda } from '@/lib/format'
import { totalItens } from '@/lib/dominio'
import { consultarItens } from '@/lib/filtrosOportunidades'
import { buscarCatalogo, historicoPrecos, type HistoricoPrecos, type ItemCatalogo } from '@/lib/precos'
import { casarComIA, emLotesIA, type ResultadoIA } from '@/lib/cotadorIA'
import { comparacaoOrgao, cotarItem, itemDoEdital, margemLiquida, METODO_COMPARAVEIS, nomeCotacao, planilhaProposta, precoMinimo, sugerirPreenchimento, temComprasComparaveis, termoDeBusca, unidadeCurta, type ParametrosCotacao } from '@/lib/cotador'
import type { CompraPNCP } from '@/lib/pncp'
import type { Processo, ProcessoItem } from '@/types/db'
import { cn } from '@/lib/utils'
import { useModulos, useRecursos } from '@/hooks/useModulos'
import { Aviso, Badge, Button, Card, Carregando, Input, Modal, Vazio } from '@/components/ui'
import { EtiquetaDaTela } from '@/components/EtiquetaDaTela'

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const num = (s: string) => { const t = s.trim(); if (!t) return null; const n = Number(t.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : undefined }
const txt = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))

/** Itens do edital do PNCP a partir do número de controle (só usa CNPJ, ano e sequencial). */
async function itensDoPncp(controle: string) {
  const m = /^(\d{14})-1-0*(\d+)\/(\d{4})$/.exec(controle)
  if (!m) throw new Error('Este processo não tem o edital de origem vinculado.')
  return consultarItens({ orgaoEntidade: { cnpj: m[1] }, anoCompra: Number(m[3]), sequencialCompra: Number(m[2]) } as CompraPNCP)
}

type CodigoExato = { codigo: number; tipo: 'M' | 'S' }
/** Código exato de cada item no catálogo do Compras.gov.br (CATMAT/CATSER), por número do item, como o edital informa no PNCP. */
async function dadosDoEdital(controle: string | null | undefined) {
  const codigos = new Map<number, CodigoExato>()
  const unidades = new Map<number, string>()
  if (!controle) return { codigos, unidades }
  const itens = await itensDoPncp(controle).catch(() => [])
  for (const i of itens) {
    if (i.unidadeMedida?.trim()) unidades.set(i.numeroItem, i.unidadeMedida.trim())
    const codigo = Number(i.catalogoCodigoItem)
    const doComprasGov = !i.catalogo || i.catalogo.id === 1 || /compras\.gov/i.test(i.catalogo.nome ?? '')
    if (doComprasGov && Number.isInteger(codigo) && codigo > 0 && (i.materialOuServico === 'M' || i.materialOuServico === 'S')) codigos.set(i.numeroItem, { codigo, tipo: i.materialOuServico })
  }
  return { codigos, unidades }
}

/** Primeiro item do catálogo para a descrição, tentando com menos palavras se não achar. */
async function casarCatalogo(descricao: string, tipo: 'M' | 'S' | null | undefined): Promise<ItemCatalogo | null> {
  for (const n of [3, 2, 1]) {
    const termo = termoDeBusca(descricao, n)
    if (!termo) continue
    const r = await buscarCatalogo(termo, tipo ?? '').catch(() => null)
    if (r?.data?.length) {const candidatos=classificarCatalogo(descricao,r.data);if(candidatos.length&&(!candidatos[1]||candidatos[0].confianca>candidatos[1].confianca))return candidatos[0].item}
  }
  return null
}

function TrocarCatalogo({ item, org, aoEscolher }: { item: ProcessoItem; org: string; aoEscolher: (c: ItemCatalogo) => void }) {
  const [termo, setTermo] = useState(termoDeBusca(item.descricao, 3))
  const [lista, setLista] = useState<ItemCatalogo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [ia, setIa] = useState<ResultadoIA | null>(null)
  const [busyIA, setBusyIA] = useState(false)
  async function procurar() {
    setBusy(true)
    try { setLista((await buscarCatalogo(termo, item.catalogo_tipo ?? '')).data) } catch (e) { toast.error(mensagemErro(e)) } finally { setBusy(false) }
  }
  async function sugerirIA() {
    setBusyIA(true)
    try {
      const r = (await casarComIA(org, [{ id: item.id, descricao: item.descricao, unidade: item.unidade, tipo: item.catalogo_tipo }])).resultados[0] ?? null
      setIa(r)
      if (r && !r.escolha) toast.info(r.motivo)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setBusyIA(false) }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{item.descricao}</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); procurar() }}>
        <Input value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Ex.: papel para impressão" />
        <Button type="submit" carregando={busy}><Search className="h-4 w-4" />Procurar</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" tamanho="sm" variante="contorno" carregando={busyIA} onClick={sugerirIA}><Sparkles className="h-4 w-4" />Sugerir com IA</Button>
        <span className="text-xs text-muted-foreground">Para descrições que a busca por palavras não acha. Conta no limite do plano.</span>
      </div>
      {ia?.escolha && (
        <div className="rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Sugestão da IA · {ia.confianca}% de confiança</p>
          <button type="button" className="mt-1 w-full text-left hover:underline" onClick={() => aoEscolher(ia.escolha!)}>
            <span className="font-medium">{ia.escolha.nome}</span> <Badge>{ia.escolha.tipo === 'M' ? 'Material' : 'Serviço'} {ia.escolha.codigo}</Badge>
          </button>
          <p className="mt-1 text-xs text-muted-foreground">{ia.motivo}</p>
        </div>
      )}
      {lista && (lista.length ? (
        <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
          {lista.map((c) => (
            <li key={`${c.tipo}${c.codigo}`}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => aoEscolher(c)}>
                <span className="font-medium">{c.nome}</span> <Badge>{c.tipo === 'M' ? 'Material' : 'Serviço'} {c.codigo}</Badge>
                {c.classe && <span className="block text-xs text-muted-foreground">{c.classe}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Nada encontrado. Tente outra palavra.</p>)}
    </div>
  )
}

const pctTxt = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const NOME_CONFIANCA = { alta: { rotulo: 'Confiança alta', cor: 'verde' }, media: { rotulo: 'Confiança média', cor: 'amarelo' }, baixa: { rotulo: 'Confiança baixa', cor: 'vermelho' } } as const

function Valor({ rotulo, valor, detalhe, destaque }: { rotulo: string; valor: number | null; detalhe?: string | null; destaque?: boolean }) {
  return (
    <div className={cn('rounded-lg border p-2.5', destaque && 'border-primary/40 bg-primary/5')}>
      <p className="text-[11px] text-muted-foreground">{rotulo}</p>
      <p className={cn('text-sm font-semibold tabular-nums', destaque && 'text-primary')}>{valor != null ? formatarMoeda(valor) : '—'}</p>
      {detalhe && <p className="text-[11px] text-muted-foreground">{detalhe}</p>}
    </div>
  )
}

function LinhaItem({ i, parametros, salvarItem, aplicarSugestao, aoTrocar }: { i: ProcessoItem; parametros: ParametrosCotacao | null; salvarItem: (id: string, dados: Partial<ProcessoItem>) => Promise<void>; aplicarSugestao: (id: string, preco: number) => Promise<boolean>; aoTrocar: () => void }) {
  const [custo, setCusto] = useState(txt(i.custo_unit))
  const [margem, setMargem] = useState(txt(i.margem_min_pct))
  const [preco, setPreco] = useState(txt(i.preco_proposto_unit))
  const [marca, setMarca] = useState(i.marca_modelo ?? '')
  const m = i.mercado ?? null
  const cot = cotarItem({ mercado: m, custo: num(custo) ?? null, margem: num(margem) ?? null, parametros })
  const sit = nomeCotacao(cot.situacao)
  const gravar = (dados: Partial<ProcessoItem>) => salvarItem(i.id, dados)
  const campo = (rotulo: string, valor: string, set: (v: string) => void, aoSair: () => void, dica?: string) => (
    <label className="block min-w-0"><span className="text-[11px] text-muted-foreground">{rotulo}</span>
      <Input className="h-8 text-sm" inputMode="decimal" value={valor} placeholder={dica} onChange={(e) => set(e.target.value)} onBlur={aoSair} /></label>
  )
  const ref = cot.alvo
  const anterior = !!m && m.metodo !== METODO_COMPARAVEIS
  const conf = m?.confianca ? NOME_CONFIANCA[m.confianca] : null
  const recortes = Object.values(m?.recortes ?? {}).filter(Boolean)
  return (
    <div className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">Item {i.numero_item ?? '—'}{i.lote ? ` · Lote ${i.lote}` : ''} · {Number(i.quantidade).toLocaleString('pt-BR')} {i.unidade ?? ''} · Estimativa do órgão/TR: {i.valor_ref_unit ? formatarMoeda(i.valor_ref_unit) : 'não informada'}</p>
          <p className="line-clamp-2 text-sm font-medium">{i.descricao}</p>
        </div>
        <Badge cor={sit.cor} title={cot.texto}>{sit.rotulo}</Badge>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Valor rotulo="Proposta inicial sugerida" valor={cot.abertura} detalhe={cot.abertura != null ? "Faixa das compras comparáveis" : "Sem sugestão automática"} />
        <Valor rotulo="Referência do mercado" valor={cot.alvo} destaque detalhe={cot.chance_alvo != null ? `${pctTxt(cot.chance_alvo)} da amostra ponderada acima*` : ref == null ? "Histórico insuficiente" : null} />
        <Valor rotulo="Seu preço mínimo (piso)" valor={cot.piso} detalhe={cot.piso == null ? "Informe custo e margem/composição" : "Calculado a partir dos seus custos"} />
        <Valor rotulo="Lance final sugerido" valor={cot.lance} detalhe={cot.margem_alvo != null ? `Margem líquida no alvo: ${String(cot.margem_alvo).replace('.', ',')}%` : null} />
      </div>
      <p className={cn('mt-1.5 text-xs', ['acima_teto', 'dificil'].includes(cot.situacao) ? 'text-red-600' : cot.situacao === 'apertado' ? 'text-amber-600' : 'text-muted-foreground')}>{cot.texto}</p>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {campo('Seu custo unitário (R$)', custo, setCusto, () => { const v = num(custo); if (v !== undefined) gravar({ custo_unit: v, preco_limite_unit: precoMinimo(v, num(margem) ?? null, parametros) }) }, 'quanto você paga')}
        {campo('Margem do item (%)', margem, setMargem, () => { const v = num(margem); if (v !== undefined && (v == null || v < 100)) gravar({ margem_min_pct: v, preco_limite_unit: precoMinimo(num(custo) ?? null, v, parametros) }) }, parametros?.margem_pct != null ? `padrão ${txt(parametros.margem_pct)}` : 'ex.: 15')}
        <label className="block min-w-0"><span className="text-[11px] text-muted-foreground">Preço da proposta (R$)</span>
          <div className="flex gap-1">
            <Input className="h-8 text-sm" inputMode="decimal" value={preco} placeholder={cot.abertura != null ? txt(cot.abertura) : ''} onChange={(e) => setPreco(e.target.value)} onBlur={() => { const v = num(preco); if (v !== undefined && v !== (i.preco_proposto_unit ?? null)) gravar({ preco_proposto_unit: v }) }} />
            {cot.abertura != null && i.preco_proposto_unit == null && !preco.trim() && <button type="button" title="Usar a proposta inicial sugerida" className="rounded-md border px-2 text-primary hover:bg-muted" onClick={async () => {
              const sugestao = cot.abertura
              if (sugestao != null && await aplicarSugestao(i.id, sugestao)) setPreco(txt(sugestao))
            }}><Wand2 className="h-3.5 w-3.5" /></button>}
          </div>
        </label>
        <label className="block min-w-0"><span className="text-[11px] text-muted-foreground">Marca / modelo</span>
          <Input className="h-8 text-sm" value={marca} placeholder={m?.marcas?.[0]?.nome ? `ex.: ${m.marcas[0].nome}` : ''} onChange={(e) => setMarca(e.target.value)} onBlur={() => gravar({ marca_modelo: marca.trim() || null })} /></label>
      </div>

      <details className="mt-3 rounded-lg border bg-muted/30 p-3 text-xs">
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
          <strong className="text-sm">Pesquisa de mercado</strong>
          {m ? <span className="tabular-nums">{anterior ? 'Estudo anterior · recalcule' : `${m.compras_distintas ?? 0} compras distintas`}{ref != null && ` · referência ${formatarMoeda(ref)}`}</span> : <span className="text-muted-foreground">Sem compras comparáveis confirmadas no estudo atual</span>}
          {conf && <Badge cor={conf.cor}>{conf.rotulo}</Badge>}
          {m?.outra_unidade && <Badge cor="amarelo">Outra unidade</Badge>}
        </summary>
        <div className="mt-2 space-y-2">
          <button type="button" className="text-primary hover:underline" onClick={aoTrocar}>{i.catalogo_nome ? `Catálogo: ${i.catalogo_nome.slice(0, 50)} · trocar` : 'Escolher item do catálogo'}</button>
          {m && <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div><p className="text-muted-foreground">Referência ponderada</p><p className="text-sm font-semibold tabular-nums">{ref == null ? "—" : formatarMoeda(ref)}</p></div>
              <div><p className="text-muted-foreground">Mediana simples dos registros</p><p className="text-sm tabular-nums">{formatarMoeda(m.mediana)}</p></div>
              <div><p className="text-muted-foreground">Faixa central ponderada</p><p className="text-sm tabular-nums">{m.p25 != null && m.p75 != null ? `${formatarMoeda(m.p25)} e ${formatarMoeda(m.p75)}` : m.q1 != null && m.q3 != null ? `${formatarMoeda(m.q1)} e ${formatarMoeda(m.q3)}` : '—'}</p></div>
              <div><p className="text-muted-foreground">Base</p><p className="text-sm">{(m.compras_distintas ?? 0) < 3 ? 'Poucas compras comprovadas pelo estudo atual' : m.base === 'item_exato' ? 'Mesmo item do edital' : 'Família do catálogo'}{m.codigo_item ? ` · ${i.catalogo_tipo === 'S' ? 'CATSER' : 'CATMAT'} ${m.codigo_item}` : ''}</p></div>
            </div>
            {comparacaoOrgao(i.valor_ref_unit, ref) && <p className="font-medium">{comparacaoOrgao(i.valor_ref_unit, ref)!.replace('mediana', 'referência')}</p>}
            {recortes.length > 0 && <div className="flex flex-wrap gap-1.5">{recortes.map((r) => <span key={r!.rotulo} className="rounded-full border bg-card px-2 py-0.5">{r!.rotulo}: <strong className="tabular-nums">{formatarMoeda(r!.mediana)}</strong> ({r!.n})</span>)}</div>}
            {m.periodo && <p>Período: {m.periodo.de.split('-').reverse().join('/')} a {m.periodo.ate.split('-').reverse().join('/')} · Fonte: Painel de Preços do Compras.gov.br (compras homologadas) · Consultado em {new Date(m.consultado_em).toLocaleDateString('pt-BR')}{m.excluidos ? ` · ${m.excluidos} valor(es) atípico(s) separado(s)` : ''}{m.menos_aderentes ? ` · ${m.menos_aderentes} compra(s) de descrição pouco parecida deixada(s) de lado` : ''}.</p>}
            {m.incompleto && <p className="text-amber-600">Consulta parcial da fonte.</p>}
            {!!m.marcas?.length && <p><strong>Marcas mais vendidas:</strong> {m.marcas.map((x) => `${x.nome} (${x.n})`).join(', ')}</p>}
            {!!m.fornecedores?.length && <p><strong>Quem mais vendeu:</strong> {m.fornecedores.slice(0, 3).map((x) => `${x.nome} (${x.n})`).join(', ')}</p>}
            {m.avisos?.map((a) => <p key={a} className="text-muted-foreground">{a}</p>)}
            {m.evidencias?.length ? <details><summary className="cursor-pointer py-1 font-semibold text-primary">Conferir as compras usadas ({m.evidencias.length}{(m.amostra ?? 0) > m.evidencias.length ? ' mais parecidas' : ''})</summary>
              <ul className="mt-2 max-h-96 space-y-2 overflow-y-auto">{m.evidencias.map((e) => <li key={e.idCompra + ':' + e.item + ':' + e.preco} className="rounded-lg border bg-card p-2">
                <div className="flex flex-wrap items-center justify-between gap-2"><strong>{formatarMoeda(e.preco)} / {e.unidade}</strong>{e.aderencia != null && <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', e.aderencia >= 0.7 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : e.aderencia >= 0.5 ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'bg-muted text-muted-foreground')}>Aderência {Math.round(e.aderencia * 100)}%</span>}</div>
                <p className="break-words">{e.descricao}</p>
                <p>{e.orgao}{e.municipio ? ` · ${e.municipio}` : ''} · {e.uf} · {e.data?.slice(0, 10).split('-').reverse().join('/')} · Qtd. {e.quantidade?.toLocaleString('pt-BR') ?? 'não informada'}</p>
                {(e.marca || e.fornecedor) && <p>{e.marca ? `Marca ${e.marca}` : ''}{e.marca && e.fornecedor ? ' · ' : ''}{e.fornecedor ?? ''}</p>}
                {/^\d{15,20}$/.test(e.idCompra) && <Link to={`/app/compras/${e.idCompra}`} className="inline-block py-1 text-primary underline">Abrir compra e conferir especificação</Link>}
              </li>)}</ul></details> : <p className="text-muted-foreground">Atualize a pesquisa para guardar as compras usadas.</p>}
            {anterior && <p className="text-amber-600">Amostra anterior, apenas para consulta. Gere o estudo novamente antes de usá-la para definir preço.</p>}
          </>}
        </div>
      </details>
    </div>
  )
}

/** Composição do preço do processo: vale para todos os itens (a margem do item, quando preenchida, vale no lugar da padrão). */
function Composicao({ processo, itens, aoSalvar }: { processo: Processo; itens: ProcessoItem[]; aoSalvar: () => void }) {
  const { org } = useOrg()
  const atual = processo.cotacao ?? {}
  const [f, setF] = useState({ impostos_pct: txt(atual.impostos_pct), despesas_pct: txt(atual.despesas_pct), frete_pct: txt(atual.frete_pct), margem_pct: txt(atual.margem_pct) })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  async function salvar(e: FormEvent) {
    e.preventDefault()
    const valores = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, num(v)])) as Record<string, number | null | undefined>
    if (Object.values(valores).some((v) => v === undefined || (v != null && v >= 90))) { toast.error('Use percentuais entre 0 e 90.'); return }
    const soma = ['impostos_pct', 'despesas_pct', 'margem_pct'].reduce((s, k) => s + (valores[k] ?? 0), 0)
    if (soma >= 95) { toast.error('Impostos, despesas e margem somam 95% ou mais: o preço não fecha.'); return }
    const cotacao = valores as ParametrosCotacao
    setBusy(true)
    try {
      const { error } = await supabase.from('processos').update({ cotacao }).eq('id', processo.id).eq('org_id', org!.id)
      if (error) throw /cotacao/.test(error.message) ? new Error('A composição do preço ainda não está disponível: falta aplicar a atualização do banco (20261207100000).') : error
      // Recalcula o preço mínimo guardado nos itens com custo.
      for (const i of itens.filter((x) => x.custo_unit != null)) {
        await supabase.from('processo_itens').update({ preco_limite_unit: precoMinimo(i.custo_unit, i.margem_min_pct, cotacao) }).eq('id', i.id).eq('org_id', org!.id)
      }
      toast.success('Composição do preço salva.')
      aoSalvar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setBusy(false) }
  }
  const campo = (k: keyof typeof f, rotulo: string, dica: string) => (
    <label className="block min-w-0"><span className="text-[11px] text-muted-foreground">{rotulo}</span><Input className="h-9 text-sm" inputMode="decimal" value={f[k]} onChange={set(k)} placeholder={dica} /></label>
  )
  return (
    <form onSubmit={salvar} className="mt-4 rounded-lg border p-3">
      <p className="text-sm font-semibold">Composição do seu preço</p>
      <p className="mb-2 text-xs text-muted-foreground">Preço mínimo = custo com frete ÷ (1 − impostos − despesas − margem). Usado em todos os itens.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {campo('impostos_pct', 'Impostos sobre a venda (%)', 'Simples: ex. 6')}
        {campo('despesas_pct', 'Despesas e garantia (%)', 'ex.: 3')}
        {campo('frete_pct', 'Frete sobre o custo (%)', 'ex.: 5')}
        {campo('margem_pct', 'Margem padrão (%)', 'ex.: 12')}
        <div className="flex items-end"><Button type="submit" className="w-full" carregando={busy}>Salvar composição</Button></div>
      </div>
    </form>
  )
}

export default function Cotador() {
  const { processoId } = useParams()
  const { org, empresas, podeEditar } = useOrg()
  const fornecedoresIA = useRecursos().estado('recurso-fornecedores-ia')
  const { estado } = useModulos()
  const qc = useQueryClient()
  const proc = useRegistro<Processo>('processos', processoId)
  const itens = useLista<ProcessoItem>('processo_itens', { porEmpresa: false, chave: [processoId], filtro: (x) => x.eq('processo_id', processoId!), ordem: ['numero_item', true], habilitado: !!processoId })
  const [progresso, setProgresso] = useState<{ feito: number; total: number; texto: string } | null>(null)
  const [trocando, setTrocando] = useState<ProcessoItem | null>(null)
  const lista = useMemo(() => itens.data ?? [], [itens.data])
  const parametros = proc.data?.cotacao ?? null
  const resumo = useMemo(() => {
    let alvo = 0, abertura = 0, piso = 0, lucro = 0, comCusto = 0, competitivos = 0, problemas = 0, altaConfianca = 0
    for (const i of lista) {
      const q = Number(i.quantidade) || 0
      const c = cotarItem({ mercado: i.mercado, custo: i.custo_unit, margem: i.margem_min_pct, parametros })
      alvo += (c.alvo ?? 0) * q; abertura += (c.abertura ?? 0) * q
      if (temComprasComparaveis(i.mercado) && i.mercado?.confianca === 'alta') altaConfianca++
      if (c.situacao === 'competitivo') competitivos++
      if (c.situacao === 'acima_teto' || c.situacao === 'dificil') problemas++
      if (c.piso != null && i.custo_unit != null) { comCusto++; piso += c.piso * q; const ml = margemLiquida(c.lance, i.custo_unit, parametros); if (ml != null && c.lance) lucro += (c.lance * ml / 100) * q }
    }
    return { alvo, abertura, piso, lucro, comCusto, competitivos, problemas, altaConfianca }
  }, [lista, parametros])
  const recarregar = () => qc.invalidateQueries({ queryKey: ['processo_itens'] })

  async function salvarItem(id: string, dados: Partial<ProcessoItem>) {
    const { error } = await supabase.from('processo_itens').update(dados).eq('id', id).eq('org_id', org!.id)
    if (error) toast.error(mensagemErro(error)); else recarregar()
  }
  async function usar() {
    const { error } = await supabase.rpc('cotador_usar', { p_processo: processoId })
    if (error) throw error
  }

  async function importar() {
    const p = proc.data!
    setProgresso({ feito: 0, total: 1, texto: 'Buscando os itens publicados do edital…' })
    try {
      await usar()
      const doEdital = await itensDoPncp(p.pncp_controle ?? '')
      const existentes = new Set(lista.map((i) => i.numero_item))
      const novos = doEdital.filter((i) => !existentes.has(i.numeroItem)).map((i) => ({ ...itemDoEdital(i), org_id: org!.id, processo_id: p.id }))
      if (!novos.length) { toast.info(doEdital.length ? 'Todos os itens do edital já estão no processo.' : 'A fonte ainda não trouxe itens para este edital.'); return }
      for (let k = 0; k < novos.length; k += 200) {
        const { error } = await supabase.from('processo_itens').insert(novos.slice(k, k + 200))
        if (error) throw error
      }
      toast.success(`${novos.length} ${novos.length === 1 ? 'item importado' : 'itens importados'} do edital.`)
      await recarregar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setProgresso(null) }
  }

  /**
   * Estudo de preços de cada item, do mais preciso ao mais amplo, parando no primeiro com ao menos 3 compras comparáveis:
   * 1. o código exato do item no catálogo (CATMAT/CATSER) que o edital informa no PNCP, últimos 12 meses;
   * 2. o mesmo código, últimos 24 meses;
   * 3. a família do catálogo (PDM) escolhida pelo texto ou à mão, últimos 12 meses.
   * `manual`: o usuário trocou o catálogo à mão, então vale só a escolha dele.
   */
  async function pesquisar(alvo: ProcessoItem[] = lista, { manual = false } = {}) {
    if (!alvo.length) return
    try { await usar() } catch (e) { toast.error(mensagemErro(e)); return }
    const dia = (dias: number) => new Date(Date.now() - dias * 864e5).toISOString().slice(0, 10)
    const ate = dia(0), de12 = dia(365), de24 = dia(730)
    let feito = 0, comPreco = 0, exatos = 0, pelaIA = 0
    const total = alvo.length
    const paraIA: ProcessoItem[] = []
    const consultas = new Map<string, HistoricoPrecos | null>()
    const consultar = async (cat: Pick<ItemCatalogo, 'tipo' | 'codigo'>, exato: boolean, de: string) => {
      const k = `${cat.tipo}${cat.codigo}|${exato ? 'x' : ''}|${de}`
      if (consultas.has(k)) return consultas.get(k) ?? null
      const filtros = { uf: '', de, ate, exato: exato && cat.tipo === 'M' ? '1' : '' }
      let h: HistoricoPrecos | null = null
      try { h = await historicoPrecos(cat, filtros) } catch (e) {
        if (/muitas consultas/i.test(mensagemErro(e))) { setProgresso({ feito, total, texto: 'Pausa de 1 minuto pelo limite de consultas da fonte…' }); await esperar(61_000); h = await historicoPrecos(cat, filtros).catch(() => null) }
      }
      consultas.set(k, h)
      await esperar(2100) // 30 consultas por minuto
      return h
    }
    try {
      setProgresso({ feito: 0, total, texto: 'Lendo os códigos de catálogo informados no edital…' })
      const { codigos, unidades } = await dadosDoEdital(proc.data?.pncp_controle)
      const itemParaEstudo = (i: ProcessoItem) => {
        const original = i.origem === 'edital' && i.numero_item != null ? unidades.get(i.numero_item) : undefined
        return original && i.unidade === unidadeCurta(original)
          ? { ...i, unidade: original }
          : i
      }
      for (const i of alvo) {
        setProgresso({ feito: ++feito, total, texto: `Estudo de preços: item ${i.numero_item ?? ''}` })
        const exato = !manual && i.numero_item != null ? codigos.get(i.numero_item) : undefined
        let melhor: EstudoPreco | null = null, catSalvar: ItemCatalogo | null = null
        const aceitar = (e: EstudoPreco | null, extra?: string) => {
          if (!e) return false
          if (extra) e.avisos = [extra, ...e.avisos]
          if (!melhor || e.compras_distintas > melhor.compras_distintas) melhor = e
          return temComprasComparaveis(e)
        }
        let pronto = false
        if (exato) {
          for (const [de, extra] of [[de12, ''], [de24, 'Poucas compras nos últimos 12 meses: o período foi ampliado para 24 meses.']] as const) {
            const h = await consultar(exato, true, de)
            if (!h) continue
            if (!catSalvar) catSalvar = exato.tipo === 'M' && h.pdm ? { tipo: 'M', codigo: h.pdm.codigo, nome: h.pdm.nome, classe: '' } : exato.tipo === 'S' ? { tipo: 'S', codigo: exato.codigo, nome: i.catalogo_nome ?? h.compras[0]?.descricao?.slice(0, 120) ?? `Serviço ${exato.codigo}`, classe: '' } : null
            pronto = aceitar(estudarPrecos(h, { ...itemParaEstudo(i), catalogo_nome: catSalvar?.nome ?? i.catalogo_nome }, { de, ate }, { base: 'item_exato', codigo_item: exato.codigo, quantidade: Number(i.quantidade) || null, uf: proc.data?.uf }), extra || undefined)
            if (pronto) { exatos++; break }
          }
        }
        if (!pronto) {
          let cat: ItemCatalogo | null = i.catalogo_codigo && i.catalogo_tipo ? { tipo: i.catalogo_tipo, codigo: i.catalogo_codigo, nome: i.catalogo_nome ?? '', classe: '' } : (catSalvar?.tipo === 'M' ? catSalvar : null)
          if (!cat && !manual) cat = await casarCatalogo(i.descricao, i.catalogo_tipo)
          if (!cat && !manual && !exato) paraIA.push(i)
          if (cat && !(exato?.tipo === 'S' && cat.tipo === 'S' && cat.codigo === exato.codigo)) {
            const h = await consultar(cat, false, de12)
            if (h) pronto = aceitar(estudarPrecos(h, { ...itemParaEstudo(i), catalogo_nome: cat.nome }, { de: de12, ate }, { base: 'familia', codigo_item: exato?.codigo ?? null, quantidade: Number(i.quantidade) || null, uf: proc.data?.uf }))
          }
          if (!catSalvar && cat && !i.catalogo_codigo) catSalvar = cat
        }
        const dados: Partial<ProcessoItem> = { mercado: melhor }
        if (catSalvar && !i.catalogo_codigo) Object.assign(dados, { catalogo_tipo: catSalvar.tipo, catalogo_codigo: catSalvar.codigo, catalogo_nome: catSalvar.nome })
        const { error } = await supabase.from('processo_itens').update(dados).eq('id', i.id).eq('org_id', org!.id)
        if (error) throw error
        if (temComprasComparaveis(melhor)) comPreco++
      }
      // Descrições que a busca por palavras não casou: a IA propõe os termos do catálogo e escolhe o item (limite do plano).
      for (const lote of emLotesIA(paraIA)) {
        setProgresso({ feito, total, texto: `Casando ${paraIA.length} descrição(ões) difícil(eis) com o catálogo (IA)…` })
        let r
        try { r = await casarComIA(org!.id, lote.map((i) => ({ id: i.id, descricao: i.descricao, unidade: i.unidade, tipo: i.catalogo_tipo }))) } catch (e) {
          const status = (e as { status?: number }).status
          if (status !== 403 && status !== 503) toast.info(mensagemErro(e))
          break
        }
        for (const aviso of r.avisos) toast.info(aviso)
        for (const res of r.resultados) {
          const i = lote.find((x) => x.id === res.id)
          if (!i || !res.escolha) continue
          const h = await consultar(res.escolha, false, de12)
          const e = h ? estudarPrecos(h, { ...itemParaEstudo(i), catalogo_nome: res.escolha.nome }, { de: de12, ate }, { base: 'familia', codigo_item: null, quantidade: Number(i.quantidade) || null, uf: proc.data?.uf }) : null
          if (e) e.avisos = [`Item do catálogo escolhido pela IA (${res.confianca}% de confiança): ${res.motivo}`, ...e.avisos]
          const { error } = await supabase.from('processo_itens').update({ catalogo_tipo: res.escolha.tipo, catalogo_codigo: res.escolha.codigo, catalogo_nome: res.escolha.nome, ...(e ? { mercado: e } : {}) }).eq('id', i.id).eq('org_id', org!.id)
          if (error) throw error
          pelaIA++
          if (temComprasComparaveis(e)) comPreco++
        }
      }
      if (pelaIA) toast.success(`A IA encontrou o item do catálogo para ${pelaIA} ${pelaIA === 1 ? 'descrição difícil' : 'descrições difíceis'}.`)
      if (comPreco) toast.success(`Estudo de preços pronto para ${comPreco} de ${alvo.length} itens${exatos ? ` (${exatos} pelo código exato do item no catálogo)` : ''}.`)
      else toast.info('O estudo não confirmou compras comparáveis suficientes. Confira a unidade/embalagem e tente escolher o item do catálogo à mão.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setProgresso(null); await recarregar() }
  }

  async function salvarSugestao(id: string, preco: number) {
    const { data, error } = await supabase.from('processo_itens').update({ preco_proposto_unit: preco })
      .eq('id', id).eq('org_id', org!.id).is('preco_proposto_unit', null).select('id').maybeSingle()
    if (error) throw error
    return !!data
  }

  async function aplicarSugestao(id: string, preco: number) {
    try { return await salvarSugestao(id, preco) } catch (e) { toast.error(mensagemErro(e)); return false }
    finally { await recarregar() }
  }

  async function aplicarSugestoes() {
    let n = 0
    try {
      for (const i of lista) {
        const sugestao = sugerirPreenchimento(i, parametros)
        if (sugestao != null && await salvarSugestao(i.id, sugestao)) n++
      }
      toast.success(n ? `Proposta inicial preenchida em ${n} itens sem preço.` : 'Nenhum item sem preço tem sugestão apoiada no histórico e compatível com o piso informado.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { await recarregar() }
  }

  function baixar() {
    const p = proc.data!
    const emp = empresas.find((e) => e.id === p.empresa_id)
    const csv = planilhaProposta({ empresa: emp?.razao_social ?? '', cnpj: emp?.cnpj ?? '', processo: [p.numero, p.objeto.slice(0, 120)].filter(Boolean).join(' · '), orgao: p.orgao_nome },
      lista.map((i) => ({ numero_item: i.numero_item, lote: i.lote, descricao: i.descricao, unidade: i.unidade, quantidade: Number(i.quantidade), marca_modelo: i.marca_modelo, preco: i.preco_proposto_unit ?? null })))
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `proposta-${(p.numero ?? p.id.slice(0, 8)).replace(/[^\w-]+/g, '_')}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  if (proc.isLoading || itens.isLoading) return <Carregando />
  const p = proc.data
  if (!p) return <Vazio titulo="Processo não encontrado" acao={<Link to="/app/agentes/cotador"><Button variante="contorno">Voltar</Button></Link>} />


  return (
    <>
      <Link to="/app/agentes/cotador" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Cotador</Link>
      <Card className="mb-5 p-5 sm:p-6">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Calculator className="h-4 w-4" />Estudo de preços<EtiquetaDaTela /></p>
        <h1 className="mt-1 text-xl font-bold leading-tight">{p.numero ? `${p.numero} · ` : ''}{p.objeto}</h1>
        {p.orgao_nome && <p className="mt-1 text-sm text-muted-foreground">{p.orgao_nome}</p>}
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Itens com referência comparável</p><p className="mt-1 font-semibold">{lista.filter((i) => temComprasComparaveis(i.mercado)).length} de {lista.length}</p><p className="text-xs text-muted-foreground">{resumo.altaConfianca} com confiança alta</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Total estimado pelos comparáveis</p><p className="mt-1 font-semibold tabular-nums text-primary">{resumo.alvo ? formatarMoeda(resumo.alvo) : 'Aguardando pesquisa'}</p><p className="text-xs text-muted-foreground">Proposta inicial: {resumo.abertura ? formatarMoeda(resumo.abertura) : '—'}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Seu total mínimo</p><p className="mt-1 font-semibold tabular-nums">{resumo.comCusto ? formatarMoeda(resumo.piso) : 'Informe os custos'}</p><p className="text-xs text-muted-foreground">{resumo.comCusto} de {lista.length} itens com custo</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Lucro estimado no lance sugerido</p><p className={cn('mt-1 font-semibold tabular-nums', resumo.lucro < 0 ? 'text-red-600' : '')}>{resumo.comCusto ? formatarMoeda(resumo.lucro) : '—'}</p><p className="text-xs text-muted-foreground">{resumo.competitivos} competitivos · {resumo.problemas} acima do teto ou difíceis</p></div>
        </div>
        {podeEditar && <Composicao key={JSON.stringify(p.cotacao ?? {})} processo={p} itens={lista} aoSalvar={() => { qc.invalidateQueries({ queryKey: ['processos'] }); recarregar() }} />}
        {podeEditar && (
          <div className="mt-4 flex flex-wrap gap-2">
            {p.pncp_controle && <Button variante={lista.length ? 'contorno' : undefined} disabled={!!progresso} onClick={importar}><FileDown className="h-4 w-4" />Importar itens do edital</Button>}
            {lista.length > 0 && <Button disabled={!!progresso} onClick={() => pesquisar()}><Search className="h-4 w-4" />Gerar estudo de preços</Button>}
            {lista.length > 0 && <Button variante="contorno" disabled={!!progresso} onClick={aplicarSugestoes}><Sparkles className="h-4 w-4" />Preencher a proposta inicial</Button>}
            {lista.length > 0 && <Button variante="contorno" onClick={baixar}><Download className="h-4 w-4" />Baixar planilha da proposta</Button>}
            {lista.length > 0 && estado('/app/planilhas') !== 'oculto' && <Link to={`/app/planilhas?processo=${p.id}`}><Button variante="contorno"><BarChart3 className="h-4 w-4" />Curva ABC</Button></Link>}
            {fornecedoresIA === 'liberado' && <Link to={`/app/agentes/fornecedores?processo=${p.id}`}><Button variante="contorno"><Users className="h-4 w-4" />Encontrar fornecedores</Button></Link>}
            {fornecedoresIA === 'em_breve' && <Button variante="contorno" disabled><Users className="h-4 w-4" />Encontrar fornecedores · Em breve</Button>}
          </div>
        )}
        {progresso && (
          <div className="mt-4">
            <p className="text-sm text-muted-foreground">{progresso.texto}</p>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.round((progresso.feito / Math.max(progresso.total, 1)) * 100)}%` }} /></div>
          </div>
        )}
        {!p.pncp_controle && <div className="mt-4"><Aviso tipo="info">Este processo não tem o edital do PNCP vinculado: cadastre os itens na aba Itens do processo e depois pesquise os preços aqui.</Aviso></div>}
        <p className="mt-3 text-xs text-muted-foreground">O estudo usa compras homologadas do catálogo na mesma unidade e embalagem (12 meses, ampliado para 24 quando há poucas). Compras com medida diferente da do item (gramatura, volume, potência...) ficam de fora; as de descrição mais parecida, quantidade parecida, mesma UF do órgão e mais recentes pesam mais na referência. A estimativa do órgão/TR fica separada e não entra na sugestão. Embalagens precisam ter conteúdo confirmado nos dois lados. Se não estiver claro, confira em Itens e refaça o estudo. *Percentual histórico ponderado, com meio peso para empates. Não é previsão de vitória.</p>
      </Card>

      {!lista.length ? (
        <Vazio icone={Calculator} titulo="Nenhum item ainda" texto={p.pncp_controle ? 'Toque em "Importar itens do edital" para trazer os itens do PNCP.' : 'Cadastre os itens na aba Itens do processo.'}
          acao={<Link to={`/app/processos/${p.id}`}><Button variante="contorno">Abrir processo</Button></Link>} />
      ) : (
        <Card className="divide-y">{lista.map((i) => <LinhaItem key={`${i.id}-${i.preco_proposto_unit}-${i.custo_unit}-${i.margem_min_pct}`} i={i} parametros={parametros} salvarItem={salvarItem} aplicarSugestao={aplicarSugestao} aoTrocar={() => setTrocando(i)} />)}</Card>
      )}

      <Modal aberto={!!trocando} aoFechar={() => setTrocando(null)} titulo="Item do catálogo para o preço de mercado" largo>
        {trocando && <TrocarCatalogo item={trocando} org={org!.id} aoEscolher={async (c) => {
          const alvo = trocando
          setTrocando(null)
          const {error}=await supabase.from('processo_itens').update({ catalogo_tipo: c.tipo, catalogo_codigo: c.codigo, catalogo_nome: c.nome, mercado: null }).eq('id', alvo.id).eq('org_id',org!.id)
          if(error){toast.error(mensagemErro(error));return}
          await pesquisar([{ ...alvo, catalogo_tipo: c.tipo, catalogo_codigo: c.codigo, catalogo_nome: c.nome }], { manual: true })
        }} />}
      </Modal>
    </>
  )
}
