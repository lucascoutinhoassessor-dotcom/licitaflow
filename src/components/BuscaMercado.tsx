import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ExternalLink, Landmark, SlidersHorizontal } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { rotaOportunidade, type CompraPNCP } from '@/lib/pncp'
import { formatarData, formatarMoeda } from '@/lib/format'
import { ORDENS, provedor, TIPOS_IMOVEL, TIPOS_VENDA, type Anuncio, type Modulo } from '@/lib/mercados'
import { Aviso, Badge, Button, Card, Carregando, Input, Select } from '@/components/ui'

interface Filtros { busca: string; uf: string; cidade: string; tipo: string; venda: string; precoMax: string; financiamento: boolean; ordem: string }
const VAZIO: Filtros = { busca: '', uf: '', cidade: '', tipo: '', venda: '', precoMax: '', financiamento: false, ordem: 'recentes' }

/**
 * Pesquisa dentro de um mercado. Mercados contratados à parte mostram só os anúncios das plataformas de origem
 * (lista oficial da CAIXA, catálogos autorizados). Mercados de editais (Veículos) mostram os editais abertos da base de licitações.
 * O master usa a mesma tela como prévia (endpoint admin, sem organização).
 */
export function BuscaMercado({ org, modulo, admin, editalNoPncp }: { org?: string; modulo: Modulo | { id: string; editais?: boolean }; admin?: boolean; editalNoPncp?: boolean }) {
  const editais = !!modulo.editais
  const [form, setForm] = useState<Filtros>(VAZIO), [consulta, setConsulta] = useState<Filtros>(VAZIO), [pagina, setPagina] = useState(1)
  const [maisFiltros, setMaisFiltros] = useState(false)
  const r = useQuery({
    queryKey: ['mercados-resultados', admin ? 'master' : org, modulo.id, consulta, pagina],
    queryFn: async ({ signal }) => {
      const { data } = await supabase.auth.getSession()
      const res = await fetch(`/api/oportunidades?acao=${admin ? 'turso-mercado-admin' : 'turso-mercado'}`, {
        method: 'POST', signal,
        headers: { Authorization: `Bearer ${data.session?.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ org, modulo: modulo.id, origem: editais ? 'editais' : 'anuncios', ...consulta, precoMax: Number(consulta.precoMax) || null, pagina }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error ?? 'Falha na consulta')
      return j as { anuncios?: Anuncio[]; data?: CompraPNCP[]; total?: number; totalRegistros?: number }
    },
  })
  const total = r.data?.total ?? r.data?.totalRegistros ?? 0
  const paginas = Math.ceil(total / 20)
  const campo = <K extends keyof Filtros>(k: K, v: Filtros[K]) => setForm((f) => ({ ...f, [k]: v }))
  const aplicar = (f: Filtros) => { setConsulta(f); setPagina(1) }
  // Listas de escolha aplicam na hora; texto e preço esperam o botão Pesquisar.
  const trocar = (k: 'venda' | 'tipo' | 'ordem', v: string) => { const f = { ...form, [k]: v }; setForm(f); aplicar(f) }

  return (
    <section className="space-y-4">
      <Card className="space-y-3 p-4">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); aplicar(form) }}>
          <div className="grid gap-2 sm:grid-cols-[1fr_6rem_auto]">
            <Input aria-label="Palavra-chave" value={form.busca} maxLength={80} placeholder={editais ? 'Palavra-chave (ex.: caminhão, ônibus)' : 'Bairro, rua ou característica (ex.: piscina, 3 quartos)'} onChange={(e) => campo('busca', e.target.value)} />
            <Input aria-label="UF" maxLength={2} placeholder="UF" value={form.uf} onChange={(e) => campo('uf', e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
            <Button>Pesquisar</Button>
          </div>
          {!editais && <>
            <div className="grid gap-2 sm:grid-cols-3">
              <Select aria-label="Forma de venda" value={form.venda} onChange={(e) => trocar('venda', e.target.value)}>
                {TIPOS_VENDA.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
              </Select>
              <Select aria-label="Tipo de imóvel" value={form.tipo} onChange={(e) => trocar('tipo', e.target.value)}>
                <option value="">Todos os tipos</option>
                {TIPOS_IMOVEL.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
              <Select aria-label="Ordenar" value={form.ordem} onChange={(e) => trocar('ordem', e.target.value)}>
                {ORDENS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
              </Select>
            </div>
            <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary" onClick={() => setMaisFiltros((v) => !v)} aria-expanded={maisFiltros}>
              <SlidersHorizontal className="h-4 w-4" />{maisFiltros ? 'Menos filtros' : 'Mais filtros'}
            </button>
            {maisFiltros && (
              <div className="grid gap-2 sm:grid-cols-3">
                <Input aria-label="Cidade" maxLength={60} placeholder="Cidade" value={form.cidade} onChange={(e) => campo('cidade', e.target.value)} />
                <Input aria-label="Preço máximo (R$)" type="number" min="0" step="1000" placeholder="Preço máximo (R$)" value={form.precoMax} onChange={(e) => campo('precoMax', e.target.value)} />
                <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={form.financiamento} onChange={(e) => campo('financiamento', e.target.checked)} />Aceita financiamento</label>
              </div>
            )}
          </>}
        </form>
      </Card>

      {r.isLoading && <Carregando />}
      {r.isError && <Aviso>{r.error.message}</Aviso>}
      {r.isSuccess && <p className="text-sm text-muted-foreground">{total.toLocaleString('pt-BR')} {total === 1 ? 'oportunidade encontrada' : 'oportunidades encontradas'}</p>}
      {r.isSuccess && !total && <Card className="p-6 text-sm text-muted-foreground">{editais ? 'Nenhum edital aberto com esses filtros. Tente outra palavra ou outro estado.' : 'Nenhum anúncio com esses filtros. Tente outra cidade, outro tipo ou limpe os filtros.'}</Card>}

      <div className="grid gap-3 lg:grid-cols-2">
        {r.data?.anuncios?.map((a) => <CartaoAnuncio key={a.fonte + a.chave} a={a} />)}
        {r.data?.data?.map((c) => (
          <Card key={c.numeroControlePNCP} className="min-w-0 space-y-2 p-4">
            {editalNoPncp
              ? <a href={`https://pncp.gov.br/app/editais/${c.orgaoEntidade.cnpj}/${c.anoCompra}/${c.sequencialCompra}`} target="_blank" rel="noopener noreferrer" className="break-words font-semibold text-primary hover:underline">{c.objetoCompra}</a>
              : <Link to={rotaOportunidade(c)} state={{ compra: c }} className="break-words font-semibold text-primary hover:underline">{c.objetoCompra}</Link>}
            <p className="text-sm">{c.orgaoEntidade.razaoSocial} · {c.unidadeOrgao.municipioNome}/{c.unidadeOrgao.ufSigla}</p>
            <p className="text-sm">{c.valorTotalEstimado ? formatarMoeda(c.valorTotalEstimado) : 'Valor não divulgado'}</p>
          </Card>
        ))}
      </div>

      {paginas > 1 && (
        <div className="flex items-center justify-between gap-2">
          <Button variante="contorno" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>Anterior</Button>
          <span className="text-sm">{pagina} / {paginas.toLocaleString('pt-BR')}</span>
          <Button variante="contorno" disabled={pagina >= paginas} onClick={() => setPagina((p) => p + 1)}>Próxima</Button>
        </div>
      )}
    </section>
  )
}

function CartaoAnuncio({ a }: { a: Anuncio }) {
  const leilao = /leil/i.test(a.modalidade ?? '')
  return (
    <Card className="flex min-w-0 flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {a.modalidade && <Badge cor={leilao ? 'amarelo' : 'azul'}>{a.modalidade}</Badge>}
        {a.desconto != null && a.desconto > 0 && <Badge cor="verde">{Math.round(a.desconto)}% abaixo da avaliação</Badge>}
        {a.financiamento === 1 && <Badge>Aceita financiamento</Badge>}
      </div>
      <h3 className="break-words font-semibold">{a.titulo}</h3>
      <p className="text-sm text-muted-foreground">{[a.cidade, a.uf].filter(Boolean).join('/')}</p>
      <p className="line-clamp-3 break-words text-sm">{a.descricao}</p>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong className="text-lg">{a.valor != null ? formatarMoeda(a.valor) : 'Valor não divulgado'}</strong>
        {a.avaliacao != null && a.avaliacao !== a.valor && <span className="text-sm text-muted-foreground">avaliado em {formatarMoeda(a.avaliacao)}</span>}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Landmark className="h-3.5 w-3.5" />{provedor(a.fonte.startsWith('caixa') ? 'CAIXA' : a.fonte)}{a.data_fonte ? ` · lista de ${formatarData(a.data_fonte)}` : ''}</span>
        <a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Ver na plataforma<ExternalLink className="h-3.5 w-3.5" /></a>
      </div>
    </Card>
  )
}
