import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, BadgeCheck, Calculator, Check, CircleHelp, Copy, ExternalLink, Globe, Link2, Mail, MessageCircle, Phone, Star, Wallet } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useOrgOpcional } from '@/providers/OrgProvider'
import { formatarMoeda } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ROTULO_VERIFICACAO, NOME_TIPO, chaveCarteira, modeloCotacao, type FonteConsultada, type FornecedorExterno, type Idioma, type Interpretacao, type LinhaComparacao, type LinkExterno, type Verificacao } from '@/lib/fornecedoresIA'
import { INCLUI_FRETE, PADRAO, PRAZO_TRANSPORTE, estimarImportacao, type Incoterm, type ParametrosImportacao, type Regime, type Transporte } from '@/lib/importacao'
import { UFS } from '@/lib/fornecedoresIA'
import type { Processo } from '@/types/db'
import { Aviso, Badge, Button, Input, Modal, Select, Textarea } from '@/components/ui'

// --- Selos de verificação ---------------------------------------------------------------------------------
const COR_VERIF: Record<Verificacao, string> = {
  verificado: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  declarado: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  estimado: 'border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  nao_verificado: 'border-border bg-muted text-muted-foreground', nao_informado: 'border-border bg-muted text-muted-foreground', nao_avaliado: 'border-border bg-muted text-muted-foreground',
}
export function SeloVerificacao({ v, rotulo }: { v: Verificacao; rotulo: string }) {
  const Icone = v === 'verificado' ? BadgeCheck : v === 'estimado' ? CircleHelp : v === 'declarado' ? Globe : AlertTriangle
  return <span title={ROTULO_VERIFICACAO[v]} className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium', COR_VERIF[v])}><Icone className="h-3 w-3" />{rotulo}: {ROTULO_VERIFICACAO[v]}</span>
}
export function LegendaVerificacao() {
  return (
    <div className="flex flex-wrap gap-1.5 text-[11px]">
      <SeloVerificacao v="verificado" rotulo="Legenda" /><SeloVerificacao v="declarado" rotulo="Legenda" /><SeloVerificacao v="estimado" rotulo="Legenda" />
    </div>
  )
}

// --- Fontes consultadas -------------------------------------------------------------------------------------
const COR_FONTE: Record<FonteConsultada['status'], 'verde' | 'vermelho' | 'amarelo' | 'neutro'> = { consultada: 'verde', falhou: 'vermelho', nao_liberada: 'amarelo', sem_ia: 'amarelo', nao_aplicavel: 'neutro' }
const TEXTO_FONTE: Record<FonteConsultada['status'], string> = { consultada: 'Consultada', falhou: 'Falhou', nao_liberada: 'Não liberada', sem_ia: 'Indisponível', nao_aplicavel: 'Não se aplica' }
export function FontesConsultadas({ fontes, interpretacao }: { fontes: FonteConsultada[]; interpretacao?: Interpretacao | null }) {
  return (
    <div className="space-y-2">
      <ul className="grid gap-2 sm:grid-cols-2">
        {fontes.map((f) => (
          <li key={f.id} className="rounded-lg border p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2"><span className="font-medium">{f.nome}</span><Badge cor={COR_FONTE[f.status]}>{TEXTO_FONTE[f.status]}</Badge></div>
            {f.detalhe && <p className="mt-1 text-muted-foreground">{f.detalhe}</p>}
          </li>
        ))}
      </ul>
      {interpretacao && (
        <p className="text-xs text-muted-foreground">
          Entendido{interpretacao.com_ia ? ' pela IA' : ''}: <strong>{interpretacao.produto}</strong>
          {interpretacao.quantidade ? ` · ${interpretacao.quantidade.toLocaleString('pt-BR')} ${interpretacao.unidade ?? ''}` : ''}
          {interpretacao.especificacoes.length ? ` · ${interpretacao.especificacoes.join('; ')}` : ''}
          {interpretacao.termos_en.length ? ` · em inglês: ${interpretacao.termos_en.join(', ')}` : ''}
        </p>
      )}
    </div>
  )
}

export function LinksPesquisa({ links }: { links: LinkExterno[] }) {
  if (!links.length) return null
  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">Estas plataformas não têm integração autorizada com o LicitaForce: o botão abre a pesquisa já preenchida no site (nenhum dado é trazido de lá).</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {links.map((l) => (
          <a key={l.fonte} href={l.url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-start gap-2 rounded-lg border p-2.5 text-sm hover:bg-muted">
            <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span className="min-w-0"><span className="font-medium">{l.nome}</span><span className="block text-[11px] text-muted-foreground">{l.motivo}{!l.traduzido ? ' · termo em português (sem tradução)' : ''}</span></span>
          </a>
        ))}
      </div>
    </div>
  )
}

// --- Carteira e vínculo com processo ---------------------------------------------------------------------
export interface ItemCarteira { id: string; chave: string; nome: string; pais: string | null; tipo: string | null; dados: Record<string, unknown>; favorito: boolean; na_carteira: boolean; notas: string; updated_at: string }
export function useCarteira() {
  const org = useOrgOpcional()?.org ?? null
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['fornecedores-carteira', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.from('fornecedores_carteira').select('*').eq('org_id', org!.id).order('updated_at', { ascending: false }).limit(500)
    if (error) throw error
    return (data ?? []) as ItemCarteira[]
  } })
  const porChave = useMemo(() => new Map((q.data ?? []).map((c) => [c.chave, c])), [q.data])
  /** Grava (ou atualiza) e devolve o id. */
  async function salvar(dados: { chave: string; nome: string; pais?: string | null; tipo?: string | null; dados: Record<string, unknown> }, mudar: Partial<Pick<ItemCarteira, 'favorito' | 'na_carteira'>>) {
    const atual = porChave.get(dados.chave)
    const linha = { org_id: org!.id, chave: dados.chave, nome: dados.nome.slice(0, 240), pais: dados.pais ?? null, tipo: dados.tipo ?? null, dados: dados.dados, favorito: atual?.favorito ?? false, na_carteira: atual?.na_carteira ?? false, ...mudar, updated_at: new Date().toISOString() }
    const { data, error } = await supabase.from('fornecedores_carteira').upsert(linha, { onConflict: 'org_id,chave' }).select('id').single()
    if (error) throw error
    await qc.invalidateQueries({ queryKey: ['fornecedores-carteira'] })
    return data.id as string
  }
  async function remover(id: string) {
    const { error } = await supabase.from('fornecedores_carteira').delete().eq('id', id).eq('org_id', org!.id)
    if (error) throw error
    await qc.invalidateQueries({ queryKey: ['fornecedores-carteira'] })
  }
  return { ...q, porChave, salvar, remover }
}

/** Resumo do fornecedor para guardar na carteira (sem dados pesados). */
export function resumoParaCarteira(f: FornecedorExterno) {
  return { chave: chaveCarteira(f), nome: f.nome, pais: f.pais, tipo: f.tipo, dados: { site: f.site, email: f.email, telefone: f.telefone, whatsapp: f.whatsapp, cnpj: f.cnpj, cidade: f.cidade, uf: f.uf, produtos: f.produtos, preco: f.preco, moeda: f.moeda, moq: f.moq, fonte_url: f.fonte_url, verificado_em: f.link?.em ?? null } }
}

export function VincularProcesso({ aberto, aoFechar, fornecedor, processoInicial }: { aberto: boolean; aoFechar: () => void; fornecedor: { chave: string; nome: string; pais?: string | null; tipo?: string | null; dados: Record<string, unknown> } | null; processoInicial?: string | null }) {
  const org = useOrgOpcional()?.org ?? null
  const qc = useQueryClient()
  const carteira = useCarteira()
  const processos = useQuery({ queryKey: ['processos-vincular', org?.id], enabled: aberto && !!org, queryFn: async () => {
    const { data, error } = await supabase.from('processos').select('id,numero,objeto,arquivado_em').eq('org_id', org!.id).order('data_abertura', { ascending: false, nullsFirst: false }).limit(500)
    if (error) throw error
    return (data ?? []) as Pick<Processo, 'id' | 'numero' | 'objeto' | 'arquivado_em'>[]
  } })
  const [processo, setProcesso] = useState(processoInicial ?? '')
  const [item, setItem] = useState('')
  const [salvando, setSalvando] = useState(false)
  useEffect(() => { if (aberto) { setProcesso(processoInicial ?? ''); setItem('') } }, [aberto, processoInicial])
  async function vincular() {
    if (!fornecedor || !processo) return
    setSalvando(true)
    try {
      const id = await carteira.salvar(fornecedor, { na_carteira: true })
      const { error } = await supabase.from('fornecedores_vinculos').insert({ org_id: org!.id, carteira_id: id, processo_id: processo, item: item.trim().slice(0, 300) })
      if (error && error.code !== '23505') throw error
      toast.success(error ? 'Este fornecedor já estava vinculado a este processo.' : 'Fornecedor vinculado ao processo.')
      void qc.invalidateQueries({ queryKey: ['fornecedores-vinculos', processo] })
      aoFechar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  return (
    <Modal aberto={aberto} aoFechar={aoFechar} titulo={`Vincular ${fornecedor?.nome ?? ''} a um processo`}>
      <div className="space-y-3">
        <label className="block text-sm"><span className="font-medium">Processo</span>
          <Select value={processo} onChange={(e) => setProcesso(e.target.value)}>
            <option value="">Escolha…</option>
            {(processos.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.numero ? `${p.numero} · ` : ''}{p.objeto.slice(0, 80)}{p.arquivado_em ? ' (arquivado)' : ''}</option>)}
          </Select></label>
        <label className="block text-sm"><span className="font-medium">Item (opcional)</span>
          <Input value={item} maxLength={300} onChange={(e) => setItem(e.target.value)} placeholder="Ex.: Item 3 — ventilador de coluna 60 cm" /></label>
        <p className="text-xs text-muted-foreground">O fornecedor também entra na carteira. Excluir o processo não apaga o fornecedor; restaurar o processo devolve o vínculo.</p>
        <Button onClick={vincular} carregando={salvando} disabled={!processo}><Link2 className="h-4 w-4" />Vincular</Button>
      </div>
    </Modal>
  )
}

// --- Cartão do fornecedor encontrado fora do governo -------------------------------------------------------
const soDigitos = (t: string | null) => String(t ?? '').replace(/\D/g, '')
function linkZap(t: string | null, nacional: boolean, msg: string) {
  const d = soDigitos(t)
  if (!d) return null
  const n = nacional && d.length <= 11 ? `55${d}` : d
  return n.length >= 10 ? `https://wa.me/${n}?text=${encodeURIComponent(msg.slice(0, 1500))}` : null
}

export function CartaoExterno({ f, pos, mensagem, selecionado, aoSelecionar, aoVincular, aoImportar, podeImportar }: {
  f: FornecedorExterno; pos: number; mensagem: string; selecionado: boolean; aoSelecionar: () => void; aoVincular: () => void; aoImportar?: () => void; podeImportar: boolean
}) {
  const podeEditar = useOrgOpcional()?.podeEditar ?? false
  const carteira = useCarteira()
  const salvo = carteira.porChave.get(chaveCarteira(f))
  const [abrirMotivo, setAbrirMotivo] = useState(false)
  const nota = f.classificacao?.nota ?? 0
  const cor = nota >= 75 ? 'bg-emerald-500' : nota >= 50 ? 'bg-sky-500' : 'bg-amber-500'
  const zap = linkZap(f.whatsapp ?? f.telefone, f.nacional, mensagem)
  async function marcar(mudar: { favorito?: boolean; na_carteira?: boolean }, texto: string) {
    try { await carteira.salvar(resumoParaCarteira(f), mudar); toast.success(texto) } catch (e) { toast.error(mensagemErro(e)) }
  }
  async function copiarContatos() {
    const t = [f.nome, f.razao_social, f.cnpj ? `CNPJ ${f.cnpj}` : null, f.site, f.email, f.telefone, f.whatsapp ? `WhatsApp ${f.whatsapp}` : null].filter(Boolean).join('\n')
    try { await navigator.clipboard.writeText(t); toast.success('Contatos copiados.') } catch { toast.error('Não foi possível copiar.') }
  }
  return (
    <div className={cn('lf-cartao space-y-3 rounded-2xl border bg-card p-4 shadow-sm', selecionado && 'ring-2 ring-primary')}>
      <div className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={selecionado} onChange={aoSelecionar} aria-label={`Comparar ${f.nome}`} />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">#{pos} · {f.origem === 'receita' ? 'Receita Federal' : 'Internet'}{f.cnpj ? ` · CNPJ ${f.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}` : f.id_estrangeiro ? ` · ${f.id_estrangeiro}` : ''}</p>
          <h3 className="break-words font-semibold">{f.nome}</h3>
          {f.razao_social && f.razao_social !== f.nome && <p className="text-xs text-muted-foreground">{f.razao_social}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge cor={f.nacional ? 'azul' : 'amarelo'}>{f.nacional ? 'Nacional' : f.pais ?? 'Exterior'}</Badge>
          <Badge cor={['fabricante', 'industria', 'oem_odm'].includes(f.tipo) ? 'verde' : 'neutro'}>{NOME_TIPO[f.tipo] ?? f.tipo}</Badge>
        </div>
      </div>
      <div>
        <button type="button" className="flex w-full items-center justify-between text-xs" onClick={() => setAbrirMotivo((v) => !v)} aria-expanded={abrirMotivo}>
          <span className="font-medium">Classificação <span className="text-muted-foreground">(ver o porquê)</span></span><span className="font-semibold tabular-nums">{nota}/100</span>
        </button>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', cor)} style={{ width: `${nota}%` }} /></div>
        {abrirMotivo && (
          <ul className="mt-2 space-y-1 rounded-lg bg-muted/40 p-2 text-xs">
            {f.classificacao.criterios.map((c) => <li key={c.criterio} className="flex justify-between gap-2"><span><strong>{c.criterio}:</strong> {c.motivo}</span><span className="shrink-0 tabular-nums text-muted-foreground">{c.pontos}/{c.max}</span></li>)}
          </ul>
        )}
      </div>
      {f.justificativa && <p className="text-sm">{f.justificativa}</p>}
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div><dt className="text-muted-foreground">Local</dt><dd className="font-medium">{[f.cidade, f.uf, f.pais].filter(Boolean).join(' / ') || 'Não informado'}</dd></div>
        <div><dt className="text-muted-foreground">Preço anunciado</dt><dd className="font-medium">{f.preco ? `${f.moeda ?? ''} ${f.preco.toLocaleString('pt-BR')}` : 'Não informado'}{f.preco_brl && f.moeda !== 'BRL' ? <span className="block text-[11px] text-muted-foreground">≈ {formatarMoeda(f.preco_brl)} (PTAX {f.cambio_usado?.data?.split('-').reverse().join('/')})</span> : null}</dd></div>
        <div><dt className="text-muted-foreground">MOQ</dt><dd className="font-medium">{f.moq ? f.moq.toLocaleString('pt-BR') : 'Não informado'}</dd></div>
        <div><dt className="text-muted-foreground">Prazo</dt><dd className="font-medium">{f.prazo ?? 'Não informado'}</dd></div>
        <div><dt className="text-muted-foreground">Capacidade</dt><dd className="font-medium">{f.capacidade ?? 'Não informado'}</dd></div>
        <div><dt className="text-muted-foreground">Exporta ao Brasil</dt><dd className="font-medium">{f.nacional ? '—' : f.exporta_brasil == null ? 'Não informado' : f.exporta_brasil ? 'Sim' : 'Não'}</dd></div>
        <div><dt className="text-muted-foreground">Licitações</dt><dd className="font-medium">{f.historico_governo ? 'Já vendeu ao governo' : 'Não identificado'}</dd></div>
        <div><dt className="text-muted-foreground">Certificações</dt><dd className="font-medium">{f.certificacoes.length ? f.certificacoes.join(', ') : 'Não informado'}</dd></div>
      </dl>
      {(f.produtos || f.marca_modelo) && <p className="text-xs text-muted-foreground">{f.produtos}{f.marca_modelo ? ` · Marca/modelo: ${f.marca_modelo}` : ''}</p>}
      <div className="flex flex-wrap gap-1.5">
        <SeloVerificacao v={f.verificacao.cadastro} rotulo="Cadastro" />
        <SeloVerificacao v={f.verificacao.contatos} rotulo="Contatos" />
        {f.preco ? <SeloVerificacao v={f.verificacao.preco} rotulo="Preço" /> : null}
        {f.compatibilidade != null && <SeloVerificacao v="estimado" rotulo={`Compatível ${f.compatibilidade}%`} />}
        <SeloVerificacao v={f.verificacao.link} rotulo={f.link?.status === 'protegido' ? 'Site (protegido contra robôs)' : f.link?.status === 'falhou' ? 'Site não respondeu' : 'Site'} />
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {f.site && <a href={f.site} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Globe className="h-3.5 w-3.5" />Site</a>}
        {f.fonte_url && f.fonte_url !== f.site && <a href={f.fonte_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><ExternalLink className="h-3.5 w-3.5" />Fonte original</a>}
        {f.telefone && <a href={`tel:${f.nacional ? '+55' : '+'}${soDigitos(f.telefone)}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Phone className="h-3.5 w-3.5" />{f.telefone}</a>}
        {zap && <a href={zap} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>}
        {f.email && <a href={`mailto:${f.email}?subject=${encodeURIComponent(f.nacional ? 'Pedido de cotação' : 'Request for quotation')}&body=${encodeURIComponent(mensagem.slice(0, 1500))}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Mail className="h-3.5 w-3.5" />E-mail</a>}
        <button type="button" onClick={copiarContatos} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Copy className="h-3.5 w-3.5" />Copiar contatos</button>
        {podeEditar && <>
          <button type="button" onClick={() => marcar({ favorito: !salvo?.favorito }, salvo?.favorito ? 'Removido dos favoritos.' : 'Salvo nos favoritos.')} className={cn('inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted', salvo?.favorito && 'border-amber-400 text-amber-600')}><Star className={cn('h-3.5 w-3.5', salvo?.favorito && 'fill-current')} />{salvo?.favorito ? 'Favorito' : 'Favoritar'}</button>
          <button type="button" onClick={() => marcar({ na_carteira: !salvo?.na_carteira }, salvo?.na_carteira ? 'Removido da carteira.' : 'Adicionado à carteira.')} className={cn('inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted', salvo?.na_carteira && 'border-primary text-primary')}><Wallet className="h-3.5 w-3.5" />{salvo?.na_carteira ? 'Na carteira' : 'Carteira'}</button>
          <button type="button" onClick={aoVincular} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Link2 className="h-3.5 w-3.5" />Vincular a processo</button>
        </>}
        {podeImportar && aoImportar && !f.nacional && <button type="button" onClick={aoImportar} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Calculator className="h-3.5 w-3.5" />Estimar importação</button>}
      </div>
    </div>
  )
}

// --- Comparação -------------------------------------------------------------------------------------------
export function Comparacao({ linhas, aberto, aoFechar }: { linhas: LinhaComparacao[]; aberto: boolean; aoFechar: () => void }) {
  const campos: [keyof LinhaComparacao, string][] = [['origem', 'Origem'], ['local', 'Local'], ['tipo', 'Tipo'], ['preco', 'Preço anunciado'], ['precoBRL', 'Preço em R$ (estimado)'], ['moq', 'MOQ'], ['prazo', 'Prazo'], ['historico', 'Licitações'], ['nota', 'Nota'], ['certificacoes', 'Certificações'], ['contato', 'Contato']]
  const menorPreco = Math.min(...linhas.map((l) => l.precoBRL ?? Infinity))
  return (
    <Modal aberto={aberto} aoFechar={aoFechar} titulo={`Comparar ${linhas.length} fornecedores`} largo>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[36rem] text-xs">
          <thead><tr><th className="sticky left-0 bg-card p-2 text-left" />{linhas.map((l) => <th key={l.chave} className="p-2 text-left font-semibold">{l.nome}</th>)}</tr></thead>
          <tbody>
            {campos.map(([k, r]) => (
              <tr key={k} className="border-t">
                <th className="sticky left-0 bg-card p-2 text-left font-medium text-muted-foreground">{r}</th>
                {linhas.map((l) => <td key={l.chave} className={cn('p-2 align-top', k === 'precoBRL' && l.precoBRL === menorPreco && 'font-semibold text-emerald-600')}>{k === 'precoBRL' ? (l.precoBRL ? formatarMoeda(l.precoBRL) : 'Não informado') : String(l[k] ?? '—')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Preços em R$ de fornecedores estrangeiros são só a conversão pela PTAX: o custo final depende de frete, seguro e tributos. Use "Estimar importação" para comparar o custo nacionalizado.</p>
    </Modal>
  )
}

// --- Estimativa de importação -------------------------------------------------------------------------------
const NUM = (s: string) => { const n = Number(String(s).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
export function EstimativaImportacao({ aberto, aoFechar, fornecedor, quantidade, ufDestino, precoVenda, prazoEditalDias }: { aberto: boolean; aoFechar: () => void; fornecedor: FornecedorExterno | null; quantidade?: number | null; ufDestino?: string | null; precoVenda?: number | null; prazoEditalDias?: number | null }) {
  const org = useOrgOpcional()?.org ?? null
  const cambio = useQuery({ queryKey: ['ptax', org?.id], enabled: aberto && !!org, staleTime: 3600_000, retry: 1, queryFn: async () => {
    const { data } = await supabase.auth.getSession()
    const r = await fetch(`/api/agentes?agente=fornecedores&acao=cambio&org=${org!.id}`, { headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` } })
    const j = await r.json().catch(() => null)
    if (!r.ok) throw new Error(j?.error ?? 'Câmbio indisponível agora.')
    return j as { fonte: string; cotacoes: Record<string, { venda: number; data: string }> }
  } })
  const [txt, setTxt] = useState<Record<string, string>>({})
  const [sel, setSel] = useState<{ incoterm: Incoterm; transporte: Transporte; regime: Regime; uf: string }>({ incoterm: 'FOB', transporte: 'maritimo', regime: '2026', uf: '' })
  useEffect(() => {
    if (!aberto || !fornecedor) return
    setSel({ incoterm: 'FOB', transporte: 'maritimo', regime: '2026', uf: ufDestino ?? '' })
    setTxt({ preco: fornecedor.preco ? String(fornecedor.preco).replace('.', ',') : '', moeda: fornecedor.moeda ?? 'USD', quantidade: String(quantidade ?? fornecedor.moq ?? ''), cambio: '', frete: '0', seguro: '0,5', origem: '0', ncm: '', ii: '', ipi: '', pis: '2,1', cofins: '9,65', cbs: '8,8', icms: '18', siscomex: '154,23', aduana: '0', freteNac: '0', producao: '30', transporte: String(PRAZO_TRANSPORTE.maritimo), desembaraco: '10', edital: prazoEditalDias ? String(prazoEditalDias) : '', venda: precoVenda ? String(precoVenda).replace('.', ',') : '' })
  }, [aberto, fornecedor, quantidade, ufDestino, precoVenda, prazoEditalDias])
  const moeda = (txt.moeda || 'USD').toUpperCase()
  const ptax = cambio.data?.cotacoes?.[moeda]
  useEffect(() => { if (ptax && !txt.cambio) setTxt((t) => ({ ...t, cambio: String(ptax.venda).replace('.', ',') })) }, [ptax, txt.cambio])
  const p: ParametrosImportacao = {
    ...PADRAO, precoUnitario: NUM(txt.preco ?? ''), moeda, quantidade: NUM(txt.quantidade ?? ''), cambio: moeda === 'BRL' ? 1 : NUM(txt.cambio ?? ''),
    incoterm: sel.incoterm, transporte: sel.transporte, regime: sel.regime, ufDestino: sel.uf,
    freteInternacional: NUM(txt.frete ?? ''), seguroPct: NUM(txt.seguro ?? ''), despesasOrigem: NUM(txt.origem ?? ''), ncm: (txt.ncm ?? '').replace(/\D/g, '').slice(0, 8),
    iiPct: NUM(txt.ii ?? ''), ipiPct: NUM(txt.ipi ?? ''), pisPct: NUM(txt.pis ?? ''), cofinsPct: NUM(txt.cofins ?? ''), cbsPct: NUM(txt.cbs ?? ''), icmsPct: NUM(txt.icms ?? ''),
    taxaSiscomex: NUM(txt.siscomex ?? ''), despesasAduaneiras: NUM(txt.aduana ?? ''), freteNacional: NUM(txt.freteNac ?? ''),
    prazoProducaoDias: NUM(txt.producao ?? ''), prazoTransporteDias: NUM(txt.transporte ?? ''), prazoDesembaracoDias: NUM(txt.desembaraco ?? ''),
    prazoEditalDias: NUM(txt.edital ?? '') || null, precoVendaUnitario: NUM(txt.venda ?? '') || null,
  }
  const r = estimarImportacao(p)
  const campo = (k: string, rotulo: string, ajuda?: string) => (
    <label className="block text-xs"><span className="font-medium">{rotulo}</span><Input inputMode="decimal" className="h-9" value={txt[k] ?? ''} onChange={(e) => setTxt((t) => ({ ...t, [k]: e.target.value }))} />{ajuda && <span className="text-[11px] text-muted-foreground">{ajuda}</span>}</label>
  )
  const linha = (rotulo: string, v: number, forte = false) => <div className={cn('flex justify-between gap-2', forte && 'border-t pt-1 font-semibold')}><span>{rotulo}</span><span className="tabular-nums">{formatarMoeda(v)}</span></div>
  return (
    <Modal aberto={aberto} aoFechar={aoFechar} titulo={`Estimativa de importação${fornecedor ? ` · ${fornecedor.nome}` : ''}`} largo>
      <Aviso tipo="info">Estimativa, não cotação de despachante. Confira NCM, alíquotas, licenças e benefícios do estado antes de formar preço.</Aviso>
      <div className="mt-3 grid gap-4 lg:grid-cols-[1fr_18rem]">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {campo('preco', 'Preço unitário na origem')}
            {campo('moeda', 'Moeda')}
            {campo('quantidade', 'Quantidade')}
            {campo('cambio', `Câmbio R$/${moeda}`, ptax ? `PTAX ${ptax.data.split('-').reverse().join('/')}` : cambio.isError ? 'PTAX indisponível: digite' : cambio.isLoading ? 'Buscando PTAX…' : undefined)}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="block text-xs"><span className="font-medium">Incoterm</span><Select className="h-9" value={sel.incoterm} onChange={(e) => setSel((s) => ({ ...s, incoterm: e.target.value as Incoterm }))}>{(['EXW', 'FOB', 'FCA', 'CFR', 'CIF', 'DAP', 'DDP'] as Incoterm[]).map((i) => <option key={i}>{i}</option>)}</Select></label>
            <label className="block text-xs"><span className="font-medium">Transporte</span><Select className="h-9" value={sel.transporte} onChange={(e) => { const t = e.target.value as Transporte; setSel((s) => ({ ...s, transporte: t })); setTxt((x) => ({ ...x, transporte: String(PRAZO_TRANSPORTE[t]) })) }}><option value="maritimo">Marítimo</option><option value="aereo">Aéreo</option><option value="rodoviario">Rodoviário</option></Select></label>
            <label className="block text-xs"><span className="font-medium">Regime</span><Select className="h-9" value={sel.regime} onChange={(e) => setSel((s) => ({ ...s, regime: e.target.value as Regime }))}><option value="2026">Atual (PIS/COFINS)</option><option value="2027">2027+ (CBS)</option></Select></label>
            <label className="block text-xs"><span className="font-medium">UF de destino</span><Select className="h-9" value={sel.uf} onChange={(e) => setSel((s) => ({ ...s, uf: e.target.value }))}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select></label>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {INCLUI_FRETE.includes(sel.incoterm) ? <p className="col-span-2 self-end text-[11px] text-muted-foreground">{sel.incoterm}: frete internacional já está no preço.</p> : campo('frete', `Frete internacional (${moeda}, total)`)}
            {campo('seguro', 'Seguro (%)')}
            {sel.incoterm === 'EXW' && campo('origem', `Despesas na origem (${moeda})`)}
            {campo('ncm', 'NCM', 'Define II, IPI e licenças')}
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {campo('ii', 'II %')}{campo('ipi', 'IPI %')}
            {sel.regime === '2026' ? <>{campo('pis', 'PIS-Imp. %')}{campo('cofins', 'COFINS-Imp. %')}</> : campo('cbs', 'CBS %')}
            {campo('icms', 'ICMS %')}{campo('siscomex', 'Siscomex R$')}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {campo('aduana', 'Despachante/armazenagem R$')}{campo('freteNac', 'Frete até a entrega R$')}{campo('venda', 'Preço de venda unit. R$', 'Ex.: valor estimado do item')}{campo('edital', 'Prazo do edital (dias)')}
          </div>
          <div className="grid grid-cols-3 gap-2">{campo('producao', 'Produção (dias)')}{campo('transporte', 'Transporte (dias)')}{campo('desembaraco', 'Desembaraço (dias)')}</div>
        </div>
        <div className="space-y-2 rounded-xl border p-3 text-xs">
          {linha('Mercadoria', r.mercadoriaBRL)}{linha('Frete internacional', r.freteBRL)}{linha('Seguro', r.seguroBRL)}{linha('Valor aduaneiro', r.valorAduaneiro, true)}
          {linha('II', r.ii)}{linha('IPI', r.ipi)}{sel.regime === '2026' ? <>{linha('PIS-Importação', r.pis)}{linha('COFINS-Importação', r.cofins)}</> : linha('CBS', r.cbs)}
          {linha('AFRMM', r.afrmm)}{linha('Taxa Siscomex', r.siscomex)}{linha('ICMS', r.icms)}{linha('Tributos', r.tributos, true)}
          {linha('Despesas no Brasil', r.despesas)}{linha('Custo nacionalizado', r.custoTotal, true)}
          <div className="flex justify-between gap-2 text-sm font-semibold text-primary"><span>Custo unitário</span><span className="tabular-nums">{formatarMoeda(r.custoUnitario)}</span></div>
          <p>Prazo estimado: <strong>{r.prazoTotalDias} dias</strong>{r.prazoCompativel == null ? '' : r.prazoCompativel ? ' · dentro do prazo do edital' : ' · acima do prazo do edital'}</p>
          {r.margemPct != null && <p>Margem bruta antes dos tributos da venda: <strong className={r.viavel === 'sim' ? 'text-emerald-600' : r.viavel === 'atencao' ? 'text-amber-600' : 'text-red-600'}>{r.margemPct}%</strong> ({r.viavel === 'sim' ? 'viável' : r.viavel === 'atencao' ? 'margem apertada' : 'inviável'})</p>}
        </div>
      </div>
      {r.avisos.map((a) => <p key={a} className="mt-2 text-xs text-amber-700 dark:text-amber-300">{a}</p>)}
      <details className="mt-2 text-xs"><summary className="cursor-pointer font-medium">Premissas usadas</summary><ul className="mt-1 list-disc space-y-0.5 pl-5">{r.premissas.map((x) => <li key={x}>{x}</li>)}{cambio.data && <li>{cambio.data.fonte}</li>}</ul></details>
    </Modal>
  )
}

// --- Pedido de cotação em vários idiomas -----------------------------------------------------------------
export function PedidoCotacao({ ptIA, enIA, interpretacao, destino }: { ptIA: string; enIA: string; interpretacao?: Interpretacao | null; destino?: string | null }) {
  const [idioma, setIdioma] = useState<Idioma>('pt')
  const base = { produto: interpretacao?.produto ?? '[PRODUTO]', especificacoes: interpretacao?.especificacoes ?? [], quantidade: interpretacao?.quantidade ?? null, unidade: interpretacao?.unidade ?? null, destino }
  const inicial = idioma === 'pt' && ptIA ? ptIA : idioma === 'en' && enIA ? enIA : modeloCotacao(idioma, base)
  const [texto, setTexto] = useState(inicial)
  useEffect(() => { setTexto(inicial) }, [inicial])
  const daIA = (idioma === 'pt' && !!ptIA) || (idioma === 'en' && !!enIA)
  async function copiar() { try { await navigator.clipboard.writeText(texto); toast.success('Pedido copiado.') } catch { toast.error('Não foi possível copiar.') } }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {([['pt', 'Português'], ['en', 'English'], ['es', 'Español'], ['zh', '中文']] as [Idioma, string][]).map(([id, r]) => (
          <button key={id} type="button" onClick={() => setIdioma(id)} className={cn('min-h-9 rounded-full border px-3 text-xs', idioma === id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{r}</button>
        ))}
        <span className="text-[11px] text-muted-foreground">{daIA ? 'Escrito pela IA' : 'Modelo para preencher'}</span>
        <Button className="ml-auto" variante="contorno" tamanho="sm" onClick={copiar}><Check className="h-4 w-4" />Copiar</Button>
      </div>
      <Textarea rows={9} value={texto} onChange={(e) => setTexto(e.target.value)} />
      <p className="text-xs text-muted-foreground">Nada é enviado automaticamente: copie ou use os botões de e-mail e WhatsApp de cada fornecedor.</p>
    </div>
  )
}
