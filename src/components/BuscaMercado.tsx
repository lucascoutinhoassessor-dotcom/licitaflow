import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ArrowDownRight, Building2, Car, ExternalLink, Gavel, Home, LayoutGrid, List, MapPin, Package, Search, SlidersHorizontal, X } from 'lucide-react'
import { fetchComSessao, mensagemErro } from '@/lib/supabase'
import { consultarComLimite } from '@/lib/conexao'
import { formatarData, formatarMoeda } from '@/lib/format'
import { FAIXAS_PRECO, ORDENS, provedor, seloDesconto, TIPOS_VENDA, type Anuncio, type Modulo } from '@/lib/mercados'
import { Aviso, Button, Card, Input, Modal, Select } from '@/components/ui'
import { cn } from '@/lib/utils'

interface Filtros { busca: string; uf: string; cidade: string; tipo: string; fonte: string; venda: string; precoMin: string; precoMax: string; descontoMin: string; financiamento: boolean; ordem: string }
const VAZIO: Filtros = { busca: '', uf: '', cidade: '', tipo: '', fonte: '', venda: '', precoMin: '', precoMax: '', descontoMin: '', financiamento: false, ordem: 'recentes' }
interface Faceta { valor: string; total: number }
interface Resposta { anuncios?: Anuncio[]; total?: number; totalRegistros?: number; facetas?: { ufs: Faceta[]; tipos: Faceta[]; fontes?: Faceta[] } }
const DESCONTOS = [['', 'Qualquer'], ['20', '20%+'], ['40', '40%+'], ['60', '60%+']] as const
const POR_PAGINA = 20

function lerVisao(): 'grade' | 'lista' {
  try { return localStorage.getItem('mercados-visao') === 'lista' ? 'lista' : 'grade' } catch { return 'grade' }
}

/**
 * Pesquisa dentro de um mercado, no estilo das vitrines de leilão: filtros ao lado (estado, preço, desconto, forma de
 * venda e tipo, com contagens), resultados em grade ou lista. Só anúncios das plataformas de origem (CAIXA, Receita
 * Federal e catálogos autorizados). O master usa a mesma tela como prévia (endpoint admin, sem organização).
 */
export function BuscaMercado({ org, modulo, admin }: { org?: string; modulo: Modulo | { id: string; editais?: boolean }; admin?: boolean }) {
  const imoveis = ['imoveis', 'leiloes-extrajudiciais'].includes(modulo.id)
  const [f, setF] = useState<Filtros>(VAZIO), [texto, setTexto] = useState({ busca: '', cidade: '', precoMin: '', precoMax: '' })
  const [pagina, setPagina] = useState(1), [visao, setVisao] = useState(lerVisao), [filtrosAbertos, setFiltrosAbertos] = useState(false)
  const [detalhe, setDetalhe] = useState<Anuncio | null>(null)
  const [erroFiltro, setErroFiltro] = useState('')
  const [facetas, setFacetas] = useState<Resposta['facetas']>()

  const r = useQuery({
    queryKey: ['mercados-resultados', admin ? 'master' : org, modulo.id, f, pagina],
    placeholderData: keepPreviousData, enabled: !!admin || !!org, retry: 1,
    queryFn: ({ signal }) => consultarComLimite(async (limite) => {
      const res = await fetchComSessao(`/api/oportunidades?acao=${admin ? 'turso-mercado-admin' : 'turso-mercado'}`, {
        method: 'POST', signal: limite,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ org, modulo: modulo.id, origem: 'anuncios', ...f, precoMin: Number(f.precoMin) || null, precoMax: Number(f.precoMax) || null, descontoMin: Number(f.descontoMin) || null, pagina, facetas: true }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error ?? 'Falha na consulta')
      return j as Resposta
    }, signal),
  })
  // As contagens só vêm na primeira página: guardam-se para as páginas seguintes.
  useEffect(() => { if (r.data?.facetas) setFacetas(r.data.facetas) }, [r.data?.facetas])
  useEffect(() => { try { localStorage.setItem('mercados-visao', visao) } catch { /* sem armazenamento */ } }, [visao])

  const total = r.data?.total ?? r.data?.totalRegistros ?? 0
  const paginas = Math.ceil(total / POR_PAGINA)
  const aplicar = (p: Partial<Filtros>) => { const novo = { ...f, ...p }; if (novo.precoMax && Number(novo.precoMin) > Number(novo.precoMax)) { setErroFiltro('O preço mínimo não pode ser maior que o máximo.'); return } setErroFiltro(''); setF(novo); setPagina(1) }
  const alternar = (k: 'uf' | 'tipo' | 'fonte' | 'venda' | 'descontoMin', v: string) => aplicar({ [k]: f[k] === v ? '' : v })
  const aplicarTexto = (e?: FormEvent) => { e?.preventDefault(); aplicar({ ...texto }) }
  const limpar = () => { setErroFiltro(''); setTexto({ busca: '', cidade: '', precoMin: '', precoMax: '' }); setF((x) => ({ ...VAZIO, ordem: x.ordem })); setPagina(1) }

  const ativos: { rotulo: string; tirar: Partial<Filtros> }[] = [
    f.busca && { rotulo: `"${f.busca}"`, tirar: { busca: '' } },
    f.uf && { rotulo: f.uf, tirar: { uf: '' } },
    f.cidade && { rotulo: f.cidade, tirar: { cidade: '' } },
    f.tipo && { rotulo: f.tipo, tirar: { tipo: '' } },
    f.fonte && { rotulo: provedor(f.fonte), tirar: { fonte: '' } },
    f.venda && { rotulo: TIPOS_VENDA.find(([v]) => v === f.venda)?.[1] ?? f.venda, tirar: { venda: '' } },
    (f.precoMin || f.precoMax) && { rotulo: rotuloPreco(f.precoMin, f.precoMax), tirar: { precoMin: '', precoMax: '' } },
    f.descontoMin && { rotulo: `${f.descontoMin}%+ de desconto`, tirar: { descontoMin: '' } },
    f.financiamento && { rotulo: 'Aceita financiamento', tirar: { financiamento: false } },
  ].filter(Boolean) as { rotulo: string; tirar: Partial<Filtros> }[]

  const painel = <div className="space-y-5">
    <div className="flex items-center justify-between">
      <p className="font-semibold">Filtros{ativos.length ? <span className="ml-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[11px] text-primary-foreground">{ativos.length}</span> : null}</p>
      {ativos.length > 0 && <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={limpar}>Limpar tudo</button>}
    </div>

    <Bloco titulo="Estado">
      <Fichas itens={(facetas?.ufs ?? []).map((u) => ({ valor: u.valor, rotulo: u.valor, total: u.total }))} atual={f.uf} aoEscolher={(v) => alternar('uf', v)} limite={12} vazio="Sem estados informados" />
      <form onSubmit={aplicarTexto} className="mt-2"><Input aria-label="Cidade" placeholder="Cidade (Enter para aplicar)" maxLength={60} value={texto.cidade} onChange={(e) => setTexto({ ...texto, cidade: e.target.value })} onBlur={() => texto.cidade !== f.cidade && aplicar({ cidade: texto.cidade })} /></form>
    </Bloco>

    <Bloco titulo="Faixa de preço">
      <form onSubmit={aplicarTexto} className="grid grid-cols-2 gap-2">
        <Input aria-label="Preço mínimo" type="number" min="0" step="1000" placeholder="De R$" value={texto.precoMin} onChange={(e) => setTexto({ ...texto, precoMin: e.target.value })} />
        <Input aria-label="Preço máximo" type="number" min="0" step="1000" placeholder="Até R$" value={texto.precoMax} onChange={(e) => setTexto({ ...texto, precoMax: e.target.value })} />
        <Button type="submit" variante="contorno" tamanho="sm" className="col-span-2">Aplicar preço</Button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">{FAIXAS_PRECO.map(([min, max, rotulo]) => {
        const ativo = f.precoMin === min && f.precoMax === max
        return <Ficha key={rotulo} ativo={ativo} onClick={() => { const p = ativo ? { precoMin: '', precoMax: '' } : { precoMin: min, precoMax: max }; setTexto({ ...texto, ...p }); aplicar(p) }}>{rotulo}</Ficha>
      })}</div>
    </Bloco>

    <Bloco titulo="Desconto sobre a avaliação">
      <div className="flex flex-wrap gap-1.5">{DESCONTOS.map(([v, rotulo]) => <Ficha key={rotulo} ativo={f.descontoMin === v} onClick={() => aplicar({ descontoMin: v })}>{rotulo}</Ficha>)}</div>
    </Bloco>

    {(facetas?.fontes?.length ?? 0) > 0 && <Bloco titulo="Fonte"><Fichas itens={facetas!.fontes!.map((x) => ({ valor: x.valor, rotulo: provedor(x.valor), total: x.total }))} atual={f.fonte} aoEscolher={(v) => alternar('fonte', v)} limite={6} /></Bloco>}

    <Bloco titulo="Forma de venda">
      <div className="flex flex-wrap gap-1.5">{TIPOS_VENDA.map(([v, rotulo]) => <Ficha key={rotulo} ativo={f.venda === v} onClick={() => aplicar({ venda: v })}>{v ? rotulo : 'Todas'}</Ficha>)}</div>
    </Bloco>

    {(facetas?.tipos?.length ?? 0) > 0 && <Bloco titulo={imoveis ? 'Tipo de imóvel' : 'Tipo de bem'}>
      <Fichas itens={facetas!.tipos.map((t) => ({ valor: t.valor, rotulo: t.valor, total: t.total }))} atual={f.tipo} aoEscolher={(v) => alternar('tipo', v)} limite={10} />
    </Bloco>}

    {imoveis && <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-3 text-sm">
      Aceita financiamento
      <input type="checkbox" className="h-4 w-4" checked={f.financiamento} onChange={(e) => aplicar({ financiamento: e.target.checked })} />
    </label>}
  </div>

  return (
    <section className="grid gap-5 lg:grid-cols-[17rem_1fr]">
      <aside className={cn('lg:block', filtrosAbertos ? 'block' : 'hidden')}>
        <Card className="p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">{painel}</Card>
      </aside>

      <div className="min-w-0 space-y-4">
        <form onSubmit={aplicarTexto} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Palavra-chave" className="pl-9" maxLength={80} value={texto.busca} onChange={(e) => setTexto({ ...texto, busca: e.target.value })}
              placeholder={imoveis ? 'Bairro, rua ou característica (ex.: 3 quartos, piscina)' : 'O que você procura? (ex.: notebook, caminhonete, celular)'} />
          </div>
          <Button type="submit" carregando={r.isFetching && !r.isLoading}>Buscar</Button>
          <Button type="button" variante="contorno" className="lg:hidden" onClick={() => setFiltrosAbertos((v) => !v)} aria-label={filtrosAbertos ? 'Fechar filtros' : 'Abrir filtros'} aria-expanded={filtrosAbertos}>
            <SlidersHorizontal className="h-4 w-4" />{ativos.length || ''}
          </Button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm">
            {r.isLoading ? 'Buscando…' : <><strong className="tabular-nums">{total.toLocaleString('pt-BR')}</strong> {total === 1 ? 'oportunidade' : 'oportunidades'}</>}
          </p>
          <Select aria-label="Ordenar" className="h-9 w-auto" value={f.ordem} onChange={(e) => aplicar({ ordem: e.target.value })}>
            {ORDENS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </Select>
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Visualização">
            {([['grade', LayoutGrid, 'Grade'], ['lista', List, 'Lista']] as const).map(([v, Icone, rotulo]) => (
              <button key={v} type="button" aria-pressed={visao === v} aria-label={rotulo} onClick={() => setVisao(v)}
                className={cn('rounded-md p-1.5', visao === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}><Icone className="h-4 w-4" /></button>
            ))}
          </div>
        </div>

        {ativos.length > 0 && <div className="flex flex-wrap gap-1.5">
          {ativos.map((a) => <button key={a.rotulo} type="button" onClick={() => { setTexto((t) => ({ ...t, ...Object.fromEntries(Object.keys(a.tirar).filter((k) => k in t).map((k) => [k, ''])) })); aplicar(a.tirar) }}
            className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10">
            {a.rotulo}<X className="h-3 w-3" /></button>)}
        </div>}

        {erroFiltro && <Aviso>{erroFiltro}</Aviso>}
        {r.isError && <div className="space-y-2"><Aviso>{mensagemErro(r.error)}</Aviso><Button variante="contorno" onClick={() => r.refetch()}>Tentar novamente</Button></div>}
        {r.isLoading && <div className={visao === 'grade' ? 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'space-y-2'}>{Array.from({ length: 6 }, (_, i) => <div key={i} className={cn('animate-pulse rounded-xl bg-muted', visao === 'grade' ? 'h-72' : 'h-24')} />)}</div>}
        {r.isSuccess && !total && <Card className="space-y-2 p-8 text-center">
          <p className="font-semibold">Nenhum anúncio com esses filtros</p>
          <p className="text-sm text-muted-foreground">Tente outro estado, uma faixa de preço maior ou tire algum filtro.</p>
          {ativos.length > 0 && <Button variante="contorno" tamanho="sm" onClick={limpar}>Limpar filtros</Button>}
        </Card>}

        <div className={cn(visao === 'grade' ? 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'space-y-2', r.isPlaceholderData && 'opacity-60 transition-opacity')}>
          {r.data?.anuncios?.map((a) => visao === 'grade' ? <CartaoAnuncio key={a.fonte + a.chave} a={a} abrir={() => setDetalhe(a)} /> : <LinhaAnuncio key={a.fonte + a.chave} a={a} abrir={() => setDetalhe(a)} />)}
        </div>

        {paginas > 1 && <Paginacao pagina={pagina} paginas={paginas} ir={(p) => { setPagina(p); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />}
      </div>
      <Modal aberto={!!detalhe} aoFechar={() => setDetalhe(null)} titulo={detalhe?.titulo ?? 'Ficha do anúncio'} largo>{detalhe && <div className="space-y-4"><CartaoAnuncio a={detalhe} /><div className="whitespace-pre-wrap break-words text-sm">{detalhe.descricao || 'Descrição não informada pela fonte.'}</div><p className="text-xs text-muted-foreground">Confira disponibilidade, prazos e documentos na plataforma de origem. O lance é feito no site responsável pelo anúncio.</p></div>}</Modal>
    </section>
  )
}

function rotuloPreco(min: string, max: string) {
  const v = (x: string) => formatarMoeda(Number(x)).replace(/,00$/, '')
  return min && max ? `${v(min)} a ${v(max)}` : min ? `A partir de ${v(min)}` : `Até ${v(max)}`
}

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <div><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{titulo}</p>{children}</div>
}

function Ficha({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={ativo} onClick={onClick}
    className={cn('rounded-full border px-2.5 py-1 text-xs transition-colors', ativo ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary/50 hover:bg-muted')}>{children}</button>
}

function Fichas({ itens, atual, aoEscolher, limite, vazio }: { itens: { valor: string; rotulo: string; total: number }[]; atual: string; aoEscolher: (v: string) => void; limite: number; vazio?: string }) {
  const [todos, setTodos] = useState(false)
  if (!itens.length) return vazio ? <p className="text-xs text-muted-foreground">{vazio}</p> : null
  // O escolhido aparece mesmo fora dos primeiros.
  const visiveis = todos ? itens : [...itens.slice(0, limite), ...itens.slice(limite).filter((i) => i.valor === atual)]
  return <div className="flex flex-wrap gap-1.5">
    {visiveis.map((i) => <Ficha key={i.valor} ativo={atual === i.valor} onClick={() => aoEscolher(i.valor)}>{i.rotulo} <span className="opacity-60">{i.total.toLocaleString('pt-BR')}</span></Ficha>)}
    {itens.length > limite && <button type="button" className="px-1 text-xs font-medium text-primary hover:underline" onClick={() => setTodos((v) => !v)}>{todos ? 'Menos' : `Ver todos (${itens.length})`}</button>}
  </div>
}

function iconeDo(a: Anuncio) {
  const t = `${a.tipo ?? ''} ${a.titulo}`.toLowerCase()
  if (/ve[ií]culo|autom[oó]vel|carro|moto|caminh/.test(t)) return Car
  if (/apartamento|casa|sobrado|resid/.test(t)) return Home
  if (/terreno|gleba|lote|comercial|loja|sala|pr[eé]dio|galp/.test(t)) return Building2
  if (/leil/.test(a.modalidade ?? '')) return Gavel
  return Package
}

function Origem({ a }: { a: Anuncio }) {
  return <span className="truncate text-xs text-muted-foreground">{provedor(a.fonte.startsWith('caixa') ? 'CAIXA' : a.fonte)}{a.data_fonte ? ` · ${formatarData(a.data_fonte)}` : ''}</span>
}

function CartaoAnuncio({ a, abrir }: { a: Anuncio; abrir?: () => void }) {
  const Icone = iconeDo(a), selo = seloDesconto(a.desconto), leilao = /leil/i.test(a.modalidade ?? '')
  const economia = a.avaliacao != null && a.valor != null && a.avaliacao > a.valor ? a.avaliacao - a.valor : null
  return (
    <Card className="group flex min-w-0 flex-col overflow-hidden p-0 transition-shadow hover:shadow-md">
      <div className={cn('relative flex h-24 items-center justify-center', leilao ? 'bg-amber-500/10 text-amber-600 dark:text-amber-300' : 'bg-primary/10 text-primary')}>
        <Icone className="h-10 w-10 opacity-70" />
        {a.modalidade && <span className="absolute left-2 top-2 max-w-[70%] truncate rounded-md bg-background/90 px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm">{a.modalidade}</span>}
        {a.desconto != null && a.desconto > 0 && <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-md bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white shadow-sm"><ArrowDownRight className="h-3 w-3" />{Math.round(a.desconto)}%</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        {(a.cidade || a.uf) && <p className="inline-flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5 shrink-0" />{[a.cidade, a.uf].filter(Boolean).join(' / ')}</p>}
        <h3 className="line-clamp-2 break-words text-sm font-semibold leading-snug">{a.titulo}</h3>
        <p className="line-clamp-2 break-words text-xs text-muted-foreground">{a.descricao}</p>
        <div className="mt-auto pt-2">
          {a.avaliacao != null && a.avaliacao !== a.valor && <p className="text-xs text-muted-foreground line-through">{formatarMoeda(a.avaliacao)}</p>}
          <p className="text-lg font-bold tabular-nums">{a.valor != null ? formatarMoeda(a.valor) : 'Valor no edital'}</p>
          {economia != null && <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Economia de {formatarMoeda(economia)}</p>}
          <div className="mt-1.5 flex flex-wrap gap-1">
            {selo && <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', selo.cor)}>{selo.rotulo}</span>}
            {a.financiamento === 1 && <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">Financiável</span>}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t px-3.5 py-2.5">
        <Origem a={a} />
        {abrir && <button type="button" className="shrink-0 text-xs font-semibold text-primary hover:underline" onClick={abrir}>Ver ficha</button>}<a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary hover:underline">Ver na plataforma<ExternalLink className="h-3 w-3" /></a>
      </div>
    </Card>
  )
}

function LinhaAnuncio({ a, abrir }: { a: Anuncio; abrir?: () => void }) {
  const Icone = iconeDo(a), selo = seloDesconto(a.desconto)
  return (
    <Card className="flex min-w-0 items-center gap-3 p-3 transition-shadow hover:shadow-md">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icone className="h-6 w-6" /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{a.titulo}</p>
        <p className="truncate text-xs text-muted-foreground">{[a.modalidade, [a.cidade, a.uf].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')}</p>
        <div className="mt-0.5 flex items-center gap-2"><Origem a={a} />{selo && <span className={cn('rounded px-1.5 text-[11px] font-medium', selo.cor)}>{selo.rotulo}</span>}</div>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-bold tabular-nums">{a.valor != null ? formatarMoeda(a.valor) : '—'}</p>
        {a.desconto != null && a.desconto > 0 && <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">−{Math.round(a.desconto)}%</p>}
        {abrir && <button type="button" className="shrink-0 text-xs font-semibold text-primary hover:underline" onClick={abrir}>Ver ficha</button>}<a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">Abrir<ExternalLink className="h-3 w-3" /></a>
      </div>
    </Card>
  )
}

function Paginacao({ pagina, paginas, ir }: { pagina: number; paginas: number; ir: (p: number) => void }) {
  const numeros = [...new Set([1, pagina - 1, pagina, pagina + 1, paginas])].filter((p) => p >= 1 && p <= paginas).sort((a, b) => a - b)
  return <nav className="flex flex-wrap items-center justify-center gap-1" aria-label="Páginas">
    <Button variante="contorno" tamanho="sm" disabled={pagina <= 1} onClick={() => ir(pagina - 1)}>Anterior</Button>
    {numeros.map((p, i) => <span key={p} className="flex items-center">
      {i > 0 && p - numeros[i - 1] > 1 && <span className="px-1 text-muted-foreground">…</span>}
      <button type="button" aria-current={p === pagina ? 'page' : undefined} onClick={() => ir(p)}
        className={cn('h-8 min-w-8 rounded-md px-2 text-sm tabular-nums', p === pagina ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{p.toLocaleString('pt-BR')}</button>
    </span>)}
    <Button variante="contorno" tamanho="sm" disabled={pagina >= paginas} onClick={() => ir(pagina + 1)}>Próxima</Button>
  </nav>
}
