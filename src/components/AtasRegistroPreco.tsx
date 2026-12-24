import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Building2, CalendarClock, ExternalLink, FileSearch, Phone, ScrollText, Search } from 'lucide-react'
import { Badge, Button, Card, Input, Select, Vazio } from '@/components/ui'
import Paginacao from '@/components/Paginacao'
import SeletorEstados from '@/components/SeletorEstados'
import { useOrg } from '@/providers/OrgProvider'
import { consultarContatoFornecedor } from '@/lib/compraFederal'
import { diasAte, formatarCnpj, formatarData, formatarDataHora, formatarMoeda } from '@/lib/format'
import { FILTROS_ATAS, linkAta, pesquisarAtas, PRAZOS_ATAS, rotaEditalDaAta, vencedoresDaCompra, type AtaRegistroPreco, type FiltrosAtas, type VencedorCompra } from '@/lib/atasRegistroPreco'

const CHAVE = 'lf-atas-rp-busca'
function lerSalvo(): { f: FiltrosAtas; pagina: number } {
  try {
    const s = JSON.parse(sessionStorage.getItem(CHAVE) ?? 'null')
    if (s && typeof s.f === 'object' && s.f) return { f: { ...FILTROS_ATAS, ...s.f }, pagina: Number.isInteger(s.pagina) && s.pagina > 0 ? s.pagina : 1 }
  } catch { /* armazenamento indisponível */ }
  return { f: FILTROS_ATAS, pagina: 1 }
}
const chip = (ativo: boolean) => `h-9 rounded-full border px-4 text-sm font-semibold transition-colors ${ativo ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground hover:text-foreground'}`

/** Atas de registro de preço vigentes no PNCP, atualizadas pela coleta: quem já venceu e quais aceitam adesão (carona). */
export default function AtasRegistroPreco() {
  const { org } = useOrg()
  const [inicial] = useState(lerSalvo)
  const [f, setF] = useState(inicial.f), [consulta, setConsulta] = useState(inicial.f), [pagina, setPagina] = useState(inicial.pagina)
  useEffect(() => { try { sessionStorage.setItem(CHAVE, JSON.stringify({ f: consulta, pagina })) } catch { /* armazenamento indisponível */ } }, [consulta, pagina])
  const q = useQuery({
    queryKey: ['atas-registro-preco', org?.id, consulta, pagina], enabled: !!org, retry: 1, staleTime: 2 * 60_000,
    queryFn: ({ signal }) => pesquisarAtas(consulta, pagina, org!.id, signal),
  })
  const aplicar = (novo: FiltrosAtas) => { setF(novo); setPagina(1); setConsulta(novo) }
  function pesquisar(e?: FormEvent) {
    e?.preventDefault()
    if (JSON.stringify(f) === JSON.stringify(consulta) && pagina === 1) void q.refetch(); else aplicar({ ...f })
  }
  const d = q.data
  return <>
    <Card className="mb-5 p-4">
      <form onSubmit={pesquisar} className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" aria-label="Pesquisar atas" placeholder="Produto, serviço, órgão ou nº da ata" value={f.busca} maxLength={300} onChange={(e) => setF({ ...f, busca: e.target.value })} /></div>
          <Button type="submit" carregando={q.isFetching}>Buscar atas</Button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <SeletorEstados className="min-w-0 flex-1" valor={f.ufs} aoMudar={(ufs) => setF({ ...f, ufs })} aoAplicar={() => pesquisar()} carregando={q.isFetching} />
          <Select className="min-w-0 flex-1" aria-label="Ordem das atas" value={f.ordem} onChange={(e) => aplicar({ ...f, ordem: e.target.value as FiltrosAtas['ordem'] })}>
            <option value="recentes">Publicadas mais recentemente</option><option value="vencimento">Vencem primeiro</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Vencimento e adesão">
          {PRAZOS_ATAS.map(([dias, rotulo]) => <button key={rotulo} type="button" aria-pressed={f.venceEm === dias} onClick={() => aplicar({ ...f, venceEm: dias })} className={chip(f.venceEm === dias)}>{rotulo}</button>)}
          <button type="button" aria-pressed={f.adesao} onClick={() => aplicar({ ...f, adesao: !f.adesao })} title="O órgão informou que outros órgãos podem aderir (carona)" className={chip(f.adesao)}>Aceita adesão</button>
        </div>
      </form>
    </Card>
    <div role="status" aria-live="polite" className="mb-4 space-y-1">
      {q.isFetching ? <p className="text-sm text-muted-foreground">Pesquisando...</p>
        : q.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive"><p>{q.error.message}</p><Button tamanho="sm" variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button></div>
          : <p className="text-sm font-medium">{d?.totalLimitado ? `Mais de ${d.total.toLocaleString('pt-BR')} atas vigentes` : `${(d?.total ?? 0).toLocaleString('pt-BR')} ${d?.total === 1 ? 'ata vigente' : 'atas vigentes'}`}</p>}
      {d?.atualizadoEm && <p className="text-xs text-muted-foreground">Última leitura do PNCP em {formatarDataHora(d.atualizadoEm)}.</p>}
      {d && !d.cargaCompleta && <p className="text-sm text-muted-foreground">As atas mais antigas ainda estão sendo carregadas ({d.cargaPercentual}%). As novas e as alteradas já entram durante o dia.</p>}
      {!!consulta.ufs.length && <p className="text-xs text-muted-foreground">O PNCP não informa o estado na ata. As que não foi possível localizar ficam fora do filtro por estado.</p>}
    </div>
    {d && !q.isFetching && !d.atas.length ? <Vazio icone={ScrollText} titulo="Nenhuma ata encontrada" texto="Experimente outro termo ou tire os filtros de estado, vencimento e adesão." />
      : <div className="space-y-3">{d?.atas.map((a) => <CartaoAta key={a.controle} a={a} />)}</div>}
    <Paginacao pagina={pagina} totalPaginas={d?.totalPaginas ?? 1} aoMudar={setPagina} carregando={q.isFetching} />
  </>
}

function CartaoAta({ a }: { a: AtaRegistroPreco }) {
  const [aberto, setAberto] = useState(false)
  const dias = diasAte(a.fim), link = linkAta(a), rota = rotaEditalDaAta(a)
  return <Card className="p-4">
    <h2 className="break-words text-sm font-semibold sm:text-base">Ata {a.numero ? `Nº ${a.numero}` : 'sem número'} – {a.orgao}{a.uf && ` / ${a.uf}`}</h2>
    {a.unidade && a.unidade !== a.orgao && <p className="text-xs text-muted-foreground">{a.unidade}</p>}
    <p className="mt-1 line-clamp-3 break-words text-sm text-muted-foreground" title={a.objeto}>{a.objeto || 'Objeto não informado'}</p>
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      <Badge cor="azul">Registro de preço</Badge>
      {a.adesao === true && <Badge cor="verde">Aceita adesão</Badge>}
      {a.adesao === false && <Badge>Não aceita adesão</Badge>}
      {dias <= 30 && <Badge cor="amarelo">{dias <= 0 ? 'Vence hoje' : dias === 1 ? 'Vence amanhã' : `Vence em ${dias} dias`}</Badge>}
    </div>
    <p className="mt-2.5 flex items-center gap-1.5 text-sm font-semibold"><CalendarClock className="h-4 w-4 text-muted-foreground" />Vigência de {formatarData(a.inicio)} a {formatarData(a.fim)}</p>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button tamanho="sm" variante="contorno" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}><Building2 className="h-4 w-4" />{aberto ? 'Esconder fornecedores' : 'Ver fornecedores'}</Button>
      {rota && <Link to={rota} className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"><FileSearch className="h-4 w-4" />Edital de origem</Link>}
      {link && <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"><ExternalLink className="h-4 w-4" />Abrir ata no PNCP</a>}
    </div>
    {aberto && <Fornecedores compra={a.compra} />}
  </Card>
}

function Fornecedores({ compra }: { compra: string }) {
  const q = useQuery({ queryKey: ['ata-vencedores', compra], staleTime: 30 * 60_000, retry: 1, queryFn: ({ signal }) => vencedoresDaCompra(compra, signal) })
  if (q.isPending) return <p role="status" className="mt-3 text-sm text-muted-foreground">Buscando os vencedores no PNCP...</p>
  if (q.isError) return <p role="alert" className="mt-3 text-sm text-destructive">Não foi possível buscar os fornecedores. <button type="button" className="underline" onClick={() => q.refetch()}>Tentar novamente</button></p>
  const { vencedores, parcial } = q.data
  if (!vencedores.length) return <p className="mt-3 text-sm text-muted-foreground">O órgão ainda não publicou no PNCP os vencedores desta compra.</p>
  return <div className="mt-3 border-t pt-3">
    {vencedores.length > 1 && <p className="mb-2 text-xs text-muted-foreground">A compra teve {vencedores.length} vencedores e pode ter gerado uma ata para cada um. O PNCP não informa qual deles assinou esta; confira na ata.</p>}
    <ul className="divide-y rounded-lg border text-sm">{vencedores.map((v) => <Fornecedor key={v.cnpj} v={v} />)}</ul>
    {parcial && <p className="mt-2 text-xs text-muted-foreground">Mostrando os vencedores dos 60 primeiros itens. Veja os demais no edital de origem.</p>}
  </div>
}

function Fornecedor({ v }: { v: VencedorCompra }) {
  const [pedir, setPedir] = useState(false)
  const q = useQuery({ queryKey: ['contato-empresa', v.cnpj], enabled: pedir, staleTime: 60 * 60_000, retry: 1, queryFn: ({ signal }) => consultarContatoFornecedor(v.cnpj, signal) })
  return <li className="p-3">
    <p className="font-semibold">{v.nome}</p>
    <p className="text-xs text-muted-foreground">CNPJ {formatarCnpj(v.cnpj)} · {v.itens.length} {v.itens.length === 1 ? 'item' : 'itens'}{v.total > 0 && ` · ${formatarMoeda(v.total)}`}</p>
    <ul className="mt-1 text-xs text-muted-foreground">{v.itens.slice(0, 3).map((i) => <li key={i.numero} className="truncate">Item {i.numero}: {i.descricao || 'Sem descrição'}{i.valorUnitario !== null && ` · ${formatarMoeda(i.valorUnitario)}`}</li>)}{v.itens.length > 3 && <li>e mais {v.itens.length - 3}</li>}</ul>
    {!pedir ? <button type="button" onClick={() => setPedir(true)} className="mt-2 inline-flex items-center gap-1.5 text-sm text-primary hover:underline"><Phone className="h-4 w-4" />Ver contato</button>
      : q.isPending ? <p className="mt-2 text-xs text-muted-foreground">Consultando o cadastro público...</p>
        : q.isError ? <p role="alert" className="mt-2 text-xs text-destructive">{q.error.message} <button type="button" className="underline" onClick={() => q.refetch()}>Tentar novamente</button></p>
          : <p className="mt-2 break-words text-sm">{[...(q.data?.telefones ?? []).map((t) => `(${t.slice(0, 2)}) ${t.slice(2)}`), q.data?.email].filter(Boolean).join(' · ') || 'Sem telefone ou e-mail no cadastro público.'}</p>}
  </li>
}
