import { resultadoFornecedoresPublico } from '@/lib/fornecedoresPublico.js'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { ArrowUpDown, Building2, Check, Columns3, Copy, Download, Globe, Link2, Mail, MessageCircle, Phone, Plus, Search, Share2, Sparkles, Star, Users, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { mensagemErro } from '@/lib/supabase'
import { formatarCnpj, formatarData, formatarMoeda } from '@/lib/format'
import { buscarCatalogo, type ItemCatalogo } from '@/lib/precos'
import { MAX_ITENS_BUSCA, NOME_PAPEL, chaveItem, csvFornecedores, formatarTelefone, linhaDoExterno, linhaDoGoverno, linkWhatsapp, type BuscaFornecedores, type FornecedorEncontrado, type FornecedorExterno, type ItemBusca } from '@/lib/fornecedoresIA'
import { CartaoExterno, Comparacao, EstimativaImportacao, FontesConsultadas, LegendaVerificacao, LinksPesquisa, PedidoCotacao, VincularProcesso, useCarteira } from '@/components/FornecedoresExternos'
import { useOrgOpcional } from '@/providers/OrgProvider'
import { Badge, Button, Card, Input, Select, Vazio } from '@/components/ui'

function Contatos({ f, mensagem, linkAnalise }: { f: FornecedorEncontrado; mensagem: string; linkAnalise: boolean }) {
  const r = f.receita
  if (!r) return <p className="text-xs text-muted-foreground">Dados da Receita indisponíveis agora.</p>
  const tel = formatarTelefone(r.telefone), zap = linkWhatsapp(r.telefone, mensagem)
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      {tel && <a href={`tel:+55${r.telefone}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Phone className="h-3.5 w-3.5" />{tel}</a>}
      {zap && <a href={zap} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>}
      {r.email && <a href={`mailto:${r.email}?subject=${encodeURIComponent('Pedido de cotação')}&body=${encodeURIComponent(mensagem.slice(0, 1500))}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Mail className="h-3.5 w-3.5" />{r.email}</a>}
      {linkAnalise && <Link to={`/app/analise-empresas/${f.cnpj}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Building2 className="h-3.5 w-3.5" />Análise da empresa</Link>}
      {!tel && !r.email && <span className="self-center text-muted-foreground">Sem telefone ou e-mail na Receita: procure pelo nome.</span>}
    </div>
  )
}

function CartaoFornecedor({ f, pos, itens, mensagem, linkAnalise, selecionado, aoSelecionar, aoVincular }: { f: FornecedorEncontrado; pos: number; itens: ItemBusca[]; mensagem: string; linkAnalise: boolean; selecionado?: boolean; aoSelecionar?: () => void; aoVincular?: () => void }) {
  const podeEditar = useOrgOpcional()?.podeEditar ?? false
  const carteira = useCarteira()
  const salvo = carteira.porChave.get(`cnpj:${f.cnpj}`)
  async function favoritar() {
    try { await carteira.salvar({ chave: `cnpj:${f.cnpj}`, nome: f.receita?.nome_fantasia || f.nome, pais: 'Brasil', tipo: f.papel, dados: { cnpj: f.cnpj, email: f.receita?.email ?? null, telefone: f.receita?.telefone ?? null, uf: f.receita?.uf ?? null, cidade: f.receita?.municipio ?? null, vendas_governo: f.vendas } }, { favorito: !salvo?.favorito }); toast.success(salvo?.favorito ? 'Removido dos favoritos.' : 'Salvo nos favoritos.') } catch (e) { toast.error(mensagemErro(e)) }
  }
  const cor = f.aderencia >= 75 ? 'bg-emerald-500' : f.aderencia >= 50 ? 'bg-sky-500' : 'bg-amber-500'
  return (
    <Card className={cn('space-y-3 p-4', selecionado && 'ring-2 ring-primary')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        {aoSelecionar && <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={!!selecionado} onChange={aoSelecionar} aria-label={`Comparar ${f.nome}`} />}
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
      <Contatos f={f} mensagem={mensagem} linkAnalise={linkAnalise} />
      {podeEditar && aoVincular && (
        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={favoritar} className={cn('inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted', salvo?.favorito && 'border-amber-400 text-amber-600')}><Star className={cn('h-3.5 w-3.5', salvo?.favorito && 'fill-current')} />{salvo?.favorito ? 'Favorito' : 'Favoritar'}</button>
          <button type="button" onClick={aoVincular} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 hover:bg-muted"><Link2 className="h-3.5 w-3.5" />Vincular a processo / carteira</button>
        </div>
      )}
    </Card>
  )
}

type Ordem = 'relevancia' | 'preco' | 'local' | 'prazo' | 'compat'
function ordenar(lista: FornecedorExterno[], ordem: Ordem, uf: string | null) {
  const v = [...lista]
  if (ordem === 'preco') return v.sort((a, b) => (a.preco_brl ?? Infinity) - (b.preco_brl ?? Infinity))
  if (ordem === 'local') return v.sort((a, b) => Number(!!uf && b.uf === uf) - Number(!!uf && a.uf === uf) || Number(b.nacional) - Number(a.nacional))
  if (ordem === 'prazo') return v.sort((a, b) => Number(!!b.prazo) - Number(!!a.prazo))
  if (ordem === 'compat') return v.sort((a, b) => (b.compatibilidade ?? -1) - (a.compatibilidade ?? -1))
  return v.sort((a, b) => b.classificacao.nota - a.classificacao.nota)
}

/** Resultado de uma busca de fornecedores (cliente e master). linkAnalise = false esconde o atalho para a Análise da empresa. */
export function Resultado({ busca, linkAnalise = true, podeImportar = true, podeExportar = true, precoVenda = null, prazoEditalDias = null }: { busca: BuscaFornecedores; linkAnalise?: boolean; podeImportar?: boolean; podeExportar?: boolean; precoVenda?: number | null; prazoEditalDias?: number | null }) {
  const r: typeof busca.resultado = useMemo(() => resultadoFornecedoresPublico(busca.resultado), [busca.resultado])
  const externos = useMemo(() => r.externos ?? [], [r.externos])
  const [copiado, setCopiado] = useState(false)
  const [ordem, setOrdem] = useState<Ordem>('relevancia')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [comparar, setComparar] = useState(false)
  const [vincular, setVincular] = useState<{ chave: string; nome: string; pais?: string | null; tipo?: string | null; dados: Record<string, unknown> } | null>(null)
  const [importar, setImportar] = useState<FornecedorExterno | null>(null)
  const linhas = useMemo(() => [...r.fornecedores.map(linhaDoGoverno), ...externos.map(linhaDoExterno)], [r.fornecedores, externos])
  const ordenados = useMemo(() => ordenar(externos, ordem, busca.uf), [externos, ordem, busca.uf])
  const alternar = (chave: string) => setSel((s) => { const n = new Set(s); if (n.has(chave)) n.delete(chave); else if (n.size < 6) n.add(chave); else toast.info('Compare até 6 fornecedores por vez.'); return n })
  const quantidade = r.interpretacao?.quantidade ?? r.itens.find((i) => i.quantidade)?.quantidade ?? null
  const mensagemPadrao = r.mensagem_cotacao || ''
  async function copiar() { try { await navigator.clipboard.writeText(r.mensagem_cotacao); setCopiado(true); setTimeout(() => setCopiado(false), 2000) } catch { toast.error('Não foi possível copiar.') } }
  function exportar() {
    const blob = new Blob([csvFornecedores(linhas)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `fornecedores-${busca.created_at.slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  async function compartilhar() {
    const texto = [`Fornecedores: ${busca.titulo}`, ...linhas.slice(0, 15).map((l, k) => `${k + 1}. ${l.nome} — ${l.local} — ${l.tipo}${l.fonte.startsWith('http') ? ` — ${l.fonte}` : ''}`)].join('\n')
    try { if (navigator.share) await navigator.share({ title: 'Fornecedores', text: texto }); else { await navigator.clipboard.writeText(texto); toast.success('Resumo copiado para compartilhar.') } } catch { /* cancelado */ }
  }
  const governoVazio = !r.fornecedores.length && (r.versao < 2 || r.fontes?.some((f) => f.id === 'governo' && f.status === 'consultada'))
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4 sm:p-5">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary"><Sparkles className="h-4 w-4" />{r.com_ia ? 'Análise da IA' : 'Resultado'} · {formatarData(busca.created_at)}</p>
        <h2 className="font-semibold">{busca.titulo}</h2>
        <p className="text-sm">{r.resumo}</p>
        {r.periodo?.de && <p className="text-xs text-muted-foreground">Vendas ao governo: homologadas de {formatarData(r.periodo.de)} a {formatarData(r.periodo.ate)} (Painel de Preços do Compras.gov.br) e dados públicos do CNPJ (Receita Federal).{busca.uf ? ` UF de entrega: ${busca.uf}.` : ''}</p>}
        {r.fontes && r.fontes.length > 0 && <details className="text-xs" open={r.fontes.some((f) => f.status !== 'consultada' && f.status !== 'nao_aplicavel')}><summary className="cursor-pointer font-medium">Fontes consultadas ({r.fontes.filter((f) => f.status === 'consultada').length} de {r.fontes.length})</summary><div className="mt-2"><FontesConsultadas fontes={r.fontes} interpretacao={r.interpretacao} /></div></details>}
        {r.avisos.map((a) => <p key={a} className="text-xs text-amber-700 dark:text-amber-300">{a}</p>)}
        {r.itens.length > 0 && <details className="text-xs"><summary className="cursor-pointer font-medium">Itens pesquisados ({r.itens.length})</summary>
          <ul className="mt-2 space-y-1">{r.itens.map((i) => <li key={chaveItem(i)}>{i.numero != null ? `Item ${i.numero}: ` : ''}{i.descricao} · {i.tipo === 'S' ? 'CATSER' : i.exato ? 'CATMAT' : 'Família'} {i.codigo} · <strong>{i.vendas} vendas, {i.fornecedores} empresas</strong></li>)}</ul>
        </details>}
        {linhas.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button tamanho="sm" variante="contorno" disabled={sel.size < 2} onClick={() => setComparar(true)}><Columns3 className="h-4 w-4" />Comparar ({sel.size})</Button>
            {sel.size > 0 && <Button tamanho="sm" variante="fantasma" onClick={() => setSel(new Set())}>Limpar seleção</Button>}
            {podeExportar && <Button tamanho="sm" variante="contorno" onClick={exportar}><Download className="h-4 w-4" />Exportar CSV</Button>}
            <Button tamanho="sm" variante="contorno" onClick={compartilhar}><Share2 className="h-4 w-4" />Compartilhar</Button>
          </div>
        )}
      </Card>
      {(r.estrategia.length > 0 || r.marcas_sugeridas.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {r.estrategia.length > 0 && <Card className="p-4"><h3 className="mb-2 text-sm font-semibold">Como cotar e negociar</h3><ul className="list-disc space-y-1 pl-5 text-sm">{r.estrategia.map((e) => <li key={e}>{e}</li>)}</ul></Card>}
          {r.marcas_sugeridas.length > 0 && <Card className="p-4"><h3 className="mb-2 text-sm font-semibold">Marcas para pedir cotação</h3><ul className="space-y-1 text-sm">{r.marcas_sugeridas.map((m) => <li key={m.marca}><strong>{m.marca}</strong>: {m.motivo}</li>)}</ul></Card>}
        </div>
      )}
      {r.versao >= 2 ? (
        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold">Pedido de cotação</h3>
          <PedidoCotacao ptIA={r.mensagem_cotacao} enIA={r.mensagem_cotacao_en ?? ''} interpretacao={r.interpretacao} destino={busca.uf} />
        </Card>
      ) : r.mensagem_cotacao && (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Pedido de cotação pronto</h3><Button variante="contorno" tamanho="sm" onClick={copiar}>{copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copiado ? 'Copiado' : 'Copiar'}</Button></div>
          <p className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm">{r.mensagem_cotacao}</p>
          <p className="mt-1 text-xs text-muted-foreground">Troque os marcadores entre colchetes. O botão de e-mail e o de WhatsApp de cada fornecedor já abrem com esta mensagem.</p>
        </Card>
      )}
      {r.fornecedores.length > 0 && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-base font-semibold"><Building2 className="h-5 w-5 text-primary" />Já venderam ao governo <Badge>{r.fornecedores.length}</Badge></h3>
          <div className="grid gap-3 xl:grid-cols-2">{r.fornecedores.map((f, k) => <CartaoFornecedor key={f.cnpj} f={f} pos={k + 1} itens={r.itens} mensagem={mensagemPadrao} linkAnalise={linkAnalise} selecionado={sel.has(`cnpj:${f.cnpj}`)} aoSelecionar={() => alternar(`cnpj:${f.cnpj}`)} aoVincular={() => setVincular({ chave: `cnpj:${f.cnpj}`, nome: f.receita?.nome_fantasia || f.nome, pais: 'Brasil', tipo: f.papel, dados: { cnpj: f.cnpj, email: f.receita?.email ?? null, telefone: f.receita?.telefone ?? null } })} />)}</div>
        </section>
      )}
      {governoVazio && !externos.length && <Vazio icone={Users} titulo="Nenhum fornecedor do governo" texto="Nenhuma empresa vendeu estes itens ao governo nos últimos 24 meses pelo código do catálogo. Tente a pesquisa inteligente ou a família do item." />}
      {externos.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-semibold"><Globe className="h-5 w-5 text-primary" />Encontrados fora do histórico do governo <Badge>{externos.length}</Badge></h3>
            <label className="flex items-center gap-2 text-xs"><ArrowUpDown className="h-4 w-4" /><span className="sr-only">Ordenar por</span>
              <Select className="h-9" value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)}>
                <option value="relevancia">Relevância (classificação)</option><option value="preco">Menor preço em R$</option><option value="local">Localização</option><option value="prazo">Prazo informado</option><option value="compat">Compatibilidade técnica</option>
              </Select></label>
          </div>
          <LegendaVerificacao />
          <div className="grid gap-3 xl:grid-cols-2">{ordenados.map((f, k) => {
            const l = linhaDoExterno(f)
            return <CartaoExterno key={l.chave} f={f} pos={k + 1} mensagem={f.nacional ? mensagemPadrao : (r.mensagem_cotacao_en || mensagemPadrao)} selecionado={sel.has(l.chave)} aoSelecionar={() => alternar(l.chave)} aoVincular={() => setVincular({ chave: l.chave, nome: f.nome, pais: f.pais, tipo: f.tipo, dados: { site: f.site, email: f.email, telefone: f.telefone, cnpj: f.cnpj, fonte_url: f.fonte_url } })} aoImportar={() => setImportar(f)} podeImportar={podeImportar} />
          })}</div>
        </section>
      )}
      {(r.links?.length ?? 0) > 0 && (
        <Card className="p-4">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Search className="h-4 w-4" />Pesquisar também em</h3>
          <LinksPesquisa links={r.links!} />
        </Card>
      )}
      <Comparacao linhas={linhas.filter((l) => sel.has(l.chave))} aberto={comparar} aoFechar={() => setComparar(false)} />
      <VincularProcesso aberto={!!vincular} aoFechar={() => setVincular(null)} fornecedor={vincular} processoInicial={busca.processo_id ?? null} />
      <EstimativaImportacao aberto={!!importar} aoFechar={() => setImportar(null)} fornecedor={importar} quantidade={quantidade} ufDestino={busca.uf} precoVenda={precoVenda} prazoEditalDias={prazoEditalDias} />
    </div>
  )
}

/** Busca livre: escolher itens do catálogo (família do material ou código do serviço). */
export function EscolherCatalogo({ aoEscolher }: { aoEscolher: (i: ItemBusca) => void }) {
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

/** Lista de itens da busca com caixas de seleção (até MAX_ITENS_BUSCA). */
export function SeletorItens({ itens, marcados, selecionados, alternar }: { itens: ItemBusca[]; marcados: Set<string>; selecionados: number; alternar: (i: ItemBusca) => void }) {
  return (
    <div>
      <p className="mb-1 text-sm font-medium">Itens da busca ({selecionados} de no máximo {MAX_ITENS_BUSCA})</p>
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
  )
}
